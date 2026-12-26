import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FC,
  type FormEvent,
} from 'react';
import {
  FOLDER_VISIBILITIES,
  generateRandomFolderSlug,
  MAX_DESCRIPTION_LENGTH,
  MAX_FOLDER_TITLE_LENGTH,
  MAX_TAGS_PER_FOLDER,
  type FolderListItem,
  type FolderResponse,
  type FolderVisibility,
} from '@patto-md/shared';
import { ApiError, fetchFolder } from '../../../lib/api/client';
import {
  deleteFolder,
  fetchOwnedFolders,
  updateFolder,
} from '../../../lib/api/folderAdmin';
import { describeEffectiveVisibility } from '../../../lib/folders/folderManage';
import {
  buildFolderUpdate,
  toSettingsValues,
  type FolderSettingsErrors,
  type FolderSettingsOriginal,
  type FolderSettingsValues,
} from '../../../lib/folders/folderSettingsForm';
import {
  buildFolderPath,
  FOLDER_VISIBILITY_HINTS,
  FOLDER_VISIBILITY_LABELS,
} from '../../../lib/folders/folderView';
import { useFocusRequest } from '../../../lib/ui/useFocusRequest';
import { useSubmitAction } from '../../../lib/ui/useSubmitAction';
import { folderViewTabId } from '../list/FolderViewTabs';
import { AliasManager } from './AliasManager';
import { DeleteFolderSection } from './DeleteFolderSection';
import { FolderFieldError } from './FolderFieldError';
import { FolderTagManager } from './FolderTagManager';
import {
  FOLDER_FORM_INPUT_CLASS,
  FOLDER_FORM_PRIMARY_BUTTON_CLASS,
  FOLDER_FORM_SECONDARY_BUTTON_CLASS,
  TOUCH_TARGET_CLASS,
} from '../../ui/classes';
import { TextInput } from '../../ui/TextInput';

/** 誤りの出る項目と、その入力欄の ID。画面に並ぶ順。 */
const ERROR_FIELDS: readonly [keyof FolderSettingsErrors, string][] = [
  ['title', 'folder-settings-title'],
  ['description', 'folder-settings-description'],
  ['slug', 'folder-settings-slug'],
  ['passcode', 'folder-settings-passcode'],
  ['tagLimit', 'folder-settings-tag-limit'],
];

/**
 * 最初の誤りの欄へフォーカスを移し、画面の中央に見せる。
 *
 * 保存のボタンは画面の下端に固定しているため、誤りの欄が画面の外にあることが多い。
 *
 * @param errors - 項目ごとの誤り。
 */
function focusFirstError(errors: FolderSettingsErrors): void {
  const id = ERROR_FIELDS.find(([key]) => errors[key] !== undefined)?.[1];
  const field = id ? document.getElementById(id) : null;
  field?.focus();
  field?.scrollIntoView?.({ block: 'center' });
}

/** フォルダの設定の画面の `props` 定義。 */
export interface FolderSettingsPanelProps {
  /** 設定するフォルダの slug。 */
  slug: string;
  /** 接続先 API のベース URL。 */
  apiBaseUrl: string;
  /** 保存に成功したときに呼ぶ。引数は更新後のフォルダ。 */
  onSaved: (updated: FolderResponse) => void;
  /** 削除に成功したときに呼ぶ。引数は、削除したフォルダの親の slug (最上位だったときは `null`)。 */
  onDeleted: (parentSlug: string | null) => void;
  /** タグの管理でタグを削除したときに呼ぶ。引数は、削除したタグと、外した文書の件数。 */
  onTagRemoved?: (tag: string, removedCount: number) => void;
  /** 「場所」の節の「別のフォルダへ移す」を押したときに呼ぶ。省くとボタンを出さない。 */
  onMove?: () => void;
  /**
   * 入力を変えるたびに、保存していない変更の有無を渡して呼ぶ。取り外されるときは `false` で呼ぶ。
   * 離れる操作の前の確認に使う。取り外しの通知が余分に起きないよう、安定した関数を渡すこと。
   */
  onDirtyChange?: (isDirty: boolean) => void;
}

/** 読み込んだフォルダと、親の情報。 */
interface LoadedSettings {
  /** 今のフォルダの値。 */
  original: FolderSettingsOriginal;
  /** 親のフォルダがあるか。親が自分のフォルダでなく `parent` を引けないときも真になる。 */
  hasParent: boolean;
  /** 親の名前と実効の公開範囲。最上位と、親が自分のフォルダでないときは `null`。 */
  parent: {
    slug: string;
    title: string;
    effectiveVisibility: FolderVisibility;
  } | null;
}

/**
 * 更新後のフォルダから、設定の画面が編集の起点にする値を取り出す。
 *
 * @param folder - フォルダの応答。
 * @returns 今のフォルダの値。
 */
function toOriginal(folder: FolderResponse): FolderSettingsOriginal {
  return {
    title: folder.title,
    slug: folder.slug,
    description: folder.description,
    visibility: folder.visibility,
    acceptSubmissions: folder.acceptSubmissions,
    tagLimit: folder.tagLimit,
  };
}

/**
 * フォルダの設定の画面。名前と説明、公開範囲、投稿の受け付け、タグの上限を編集する。
 *
 * 変えた項目だけを保存し、保存の前に項目ごとの誤りを示す。変更の有無は、保存バーに出す。
 * 親の公開範囲が厳しいときは、実効の公開範囲がこれより緩くならない旨を添える。
 * 入力中の値はこの部品が持つため、呼び出し側は `key` に `slug` を渡し、別のフォルダへ切り替わるときに作り直す。
 */
export const FolderSettingsPanel: FC<FolderSettingsPanelProps> = ({
  slug,
  apiBaseUrl,
  onSaved,
  onDeleted,
  onTagRemoved,
  onMove,
  onDirtyChange,
}) => {
  const [loaded, setLoaded] = useState<LoadedSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [values, setValues] = useState<FolderSettingsValues | null>(null);
  const [shownErrors, setShownErrors] = useState<FolderSettingsErrors>({});
  const {
    isSubmitting: isSaving,
    error: submitError,
    setError: setSubmitError,
    run: runSave,
    finish: finishSave,
  } = useSubmitAction('フォルダの保存に失敗しました。');
  const [savedNotice, setSavedNotice] = useState(false);
  /** 別名の一覧。保存でも増えるため、ここで持つ。 */
  const [aliases, setAliases] = useState<string[]>([]);
  const {
    isSubmitting: isDeleting,
    error: deleteError,
    setError: setDeleteError,
    run: runDelete,
  } = useSubmitAction('フォルダの削除に失敗しました。');
  /** 削除を、中身が残っているなどの状態を理由に断られたか。 */
  const [isDeleteRefused, setIsDeleteRefused] = useState(false);
  const requestFocus = useFocusRequest();
  const saveButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetchFolder({ slug, baseUrl: apiBaseUrl }),
      fetchOwnedFolders(apiBaseUrl),
    ])
      .then(([{ data }, owned]) => {
        if (cancelled) return;
        const parentItem: FolderListItem | undefined = owned.find(
          (item) => item.id === data.parentId,
        );
        const original = toOriginal(data);
        setLoaded({
          original,
          hasParent: data.parentId !== null,
          parent: parentItem
            ? {
                slug: parentItem.slug,
                title: parentItem.title,
                effectiveVisibility: parentItem.effectiveVisibility,
              }
            : null,
        });
        setValues(toSettingsValues(original));
        setAliases(data.aliases);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setLoadError(
          error instanceof Error && error.message
            ? error.message
            : '設定の読み込みに失敗しました。',
        );
      });
    return () => {
      cancelled = true;
    };
  }, [slug, apiBaseUrl, loadAttempt]);

  const result = useMemo(
    () =>
      loaded && values ? buildFolderUpdate(loaded.original, values) : null,
    [loaded, values],
  );
  const isDirty = result !== null && (!result.ok || result.request !== null);

  // 取り外されるときは、変更なしとして親へ知らせる。
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  /**
   * 入力値を差し替え、保存していない変更の有無を親へ知らせる。
   *
   * @param original - 比べる相手となる、保存済みの値。
   * @param next - 新しい入力値。
   */
  const changeValues = (
    original: FolderSettingsOriginal,
    next: FolderSettingsValues,
  ) => {
    setValues(next);
    const built = buildFolderUpdate(original, next);
    onDirtyChange?.(!built.ok || built.request !== null);
  };

  /**
   * 入力値を更新する。直した項目の誤りの表示と、保存の完了の表示は消す。
   *
   * @param patch - 変える入力値。
   * @param errorKey - 誤りの表示を消す項目。
   */
  const edit = (
    patch: Partial<FolderSettingsValues>,
    errorKey?: keyof FolderSettingsErrors,
  ) => {
    if (loaded && values) {
      changeValues(loaded.original, { ...values, ...patch });
    }
    setSavedNotice(false);
    setSubmitError(null);
    if (errorKey) {
      setShownErrors((current) => {
        if (current[errorKey] === undefined) return current;
        const { [errorKey]: _removed, ...rest } = current;
        return rest;
      });
    }
  };

  /** 入力を、今のフォルダの値へ戻す。 */
  const handleReset = () => {
    if (!loaded) return;
    changeValues(loaded.original, toSettingsValues(loaded.original));
    setShownErrors({});
    setSubmitError(null);
    setSavedNotice(false);
    requestFocus(() => document.getElementById(folderViewTabId('settings')));
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (isSaving || isDeleting || !result) return;
    if (!result.ok) {
      setShownErrors(result.errors);
      focusFirstError(result.errors);
      return;
    }
    const { request } = result;
    if (request === null) return;
    setShownErrors({});
    const outcome = await runSave(() =>
      updateFolder(slug, request, apiBaseUrl),
    );
    if (!outcome) {
      requestFocus(() => saveButtonRef.current);
      return;
    }
    const updated = outcome.value;
    const original = toOriginal(updated);
    setLoaded((current) => (current ? { ...current, original } : current));
    changeValues(original, toSettingsValues(original));
    setAliases(updated.aliases);
    setSavedNotice(true);
    finishSave();
    onSaved(updated);
  };

  /** フォルダを削除する。文書や子フォルダが残っていると、API が理由つきで拒否する。 */
  const handleDelete = async () => {
    setIsDeleteRefused(false);
    const outcome = await runDelete(
      () => deleteFolder(slug, apiBaseUrl),
      (error) => {
        setIsDeleteRefused(error instanceof ApiError && error.status === 409);
        return false;
      },
    );
    // 削除した後は送信中の状態を保つ。
    if (outcome) onDeleted(loaded?.parent?.slug ?? null);
  };

  if (loadError !== null) {
    return (
      <p role="alert" className="text-sm text-danger">
        {loadError}
        <button
          type="button"
          onClick={() => {
            setLoadError(null);
            setLoadAttempt((count) => count + 1);
          }}
          className={`ml-2 inline-flex items-center underline ${TOUCH_TARGET_CLASS}`}
        >
          再試行
        </button>
      </p>
    );
  }
  if (!loaded || !values) {
    return (
      <p role="status" className="text-sm text-neutral-400">
        設定を読み込んでいます。
      </p>
    );
  }

  const effective = describeEffectiveVisibility(
    values.visibility,
    loaded.parent,
  );
  const sectionClass =
    'space-y-4 rounded-xl border border-neutral-800 bg-neutral-900/50 p-4';

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      <section
        aria-labelledby="folder-settings-location"
        className={sectionClass}
      >
        <h2
          id="folder-settings-location"
          className="text-sm font-semibold text-neutral-100"
        >
          場所
        </h2>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="min-w-0 text-sm text-neutral-300">
            {loaded.parent ? (
              <>
                親のフォルダ:{' '}
                <a
                  href={buildFolderPath(loaded.parent.slug)}
                  className="text-blue-400 hover:underline"
                >
                  {loaded.parent.title}
                </a>
                <span className="ml-2 text-xs text-fg-subtle">
                  実効の公開範囲:{' '}
                  {FOLDER_VISIBILITY_LABELS[loaded.parent.effectiveVisibility]}
                </span>
              </>
            ) : loaded.hasParent ? (
              '親のフォルダの下にあります。'
            ) : (
              '最上位のフォルダです。親のフォルダはありません。'
            )}
          </p>
          {onMove && (
            <button
              type="button"
              onClick={onMove}
              disabled={isSaving || isDeleting}
              className={`shrink-0 rounded-control border border-line-strong px-3 py-1.5 text-xs text-fg hover:bg-surface-strong ${TOUCH_TARGET_CLASS}`}
            >
              別のフォルダへ移す
            </button>
          )}
        </div>
        {onMove && (
          <p className="text-xs text-fg-subtle">
            移してもURLは変わりません。階層上の位置と、実効の公開範囲が変わる場合があります。保存していない変更は、移した後に破棄されます。
          </p>
        )}
      </section>

      <section aria-labelledby="folder-settings-basic" className={sectionClass}>
        <h2
          id="folder-settings-basic"
          className="text-sm font-semibold text-neutral-100"
        >
          基本情報
        </h2>
        <div>
          <label
            htmlFor="folder-settings-title"
            className="block text-xs font-semibold text-neutral-300"
          >
            名前
          </label>
          <input
            id="folder-settings-title"
            type="text"
            value={values.title}
            onChange={(event) => edit({ title: event.target.value }, 'title')}
            maxLength={MAX_FOLDER_TITLE_LENGTH}
            disabled={isSaving}
            aria-invalid={shownErrors.title ? true : undefined}
            className={FOLDER_FORM_INPUT_CLASS}
          />
          <FolderFieldError message={shownErrors.title} />
        </div>
        <div>
          <label
            htmlFor="folder-settings-description"
            className="block text-xs font-semibold text-neutral-300"
          >
            説明
          </label>
          <textarea
            id="folder-settings-description"
            value={values.description}
            onChange={(event) =>
              edit({ description: event.target.value }, 'description')
            }
            rows={3}
            maxLength={MAX_DESCRIPTION_LENGTH}
            disabled={isSaving}
            aria-invalid={shownErrors.description ? true : undefined}
            className={FOLDER_FORM_INPUT_CLASS}
          />
          <FolderFieldError message={shownErrors.description} />
        </div>
      </section>

      <section aria-labelledby="folder-settings-url" className={sectionClass}>
        <h2
          id="folder-settings-url"
          className="text-sm font-semibold text-neutral-100"
        >
          URLと別名
        </h2>
        <div>
          <label
            htmlFor="folder-settings-slug"
            className="block text-xs font-semibold text-neutral-300"
          >
            URL
          </label>
          <div className="mt-1.5 flex items-center gap-2">
            <span className="text-sm text-fg-subtle">/f/</span>
            <TextInput
              id="folder-settings-slug"
              type="text"
              value={values.slug}
              onChange={(event) => edit({ slug: event.target.value }, 'slug')}
              disabled={isSaving}
              aria-invalid={shownErrors.slug ? true : undefined}
              className="min-w-0 flex-1"
            />
            <button
              type="button"
              onClick={() => edit({ slug: generateRandomFolderSlug() }, 'slug')}
              disabled={isSaving}
              className={`shrink-0 rounded-control border border-line-strong px-2.5 py-2 text-xs text-fg hover:bg-surface-strong disabled:opacity-50 ${TOUCH_TARGET_CLASS}`}
            >
              ランダム生成
            </button>
          </div>
          <p className="mt-1 text-xs text-fg-subtle">
            URLを変えても、今のURLは別名として残ります。
          </p>
          <FolderFieldError message={shownErrors.slug} />
        </div>
        <AliasManager
          slug={slug}
          apiBaseUrl={apiBaseUrl}
          aliases={aliases}
          onChange={setAliases}
        />
      </section>

      <section
        aria-labelledby="folder-settings-visibility"
        className={sectionClass}
      >
        <h2
          id="folder-settings-visibility"
          className="text-sm font-semibold text-neutral-100"
        >
          公開範囲
        </h2>
        <fieldset disabled={isSaving} className="space-y-2">
          <legend className="sr-only">公開範囲</legend>
          {FOLDER_VISIBILITIES.map((value) => (
            <label
              key={value}
              className={`flex cursor-pointer items-start gap-2 text-sm text-fg ${TOUCH_TARGET_CLASS}`}
            >
              <input
                type="radio"
                name="folder-settings-visibility"
                value={value}
                checked={values.visibility === value}
                onChange={() => edit({ visibility: value }, 'passcode')}
                className="mt-1"
              />
              <span>
                {FOLDER_VISIBILITY_LABELS[value]}
                <span className="block text-xs text-fg-subtle">
                  {FOLDER_VISIBILITY_HINTS[value]}
                </span>
              </span>
            </label>
          ))}
        </fieldset>
        {values.visibility === 'protected' && (
          <div>
            <label
              htmlFor="folder-settings-passcode"
              className="block text-xs font-semibold text-neutral-300"
            >
              パスコード
            </label>
            <input
              id="folder-settings-passcode"
              type="password"
              autoComplete="new-password"
              value={values.passcode}
              onChange={(event) =>
                edit({ passcode: event.target.value }, 'passcode')
              }
              placeholder={
                loaded.original.visibility === 'protected'
                  ? '変えるときだけ入力'
                  : undefined
              }
              disabled={isSaving}
              aria-invalid={shownErrors.passcode ? true : undefined}
              className={FOLDER_FORM_INPUT_CLASS}
            />
            <FolderFieldError message={shownErrors.passcode} />
          </div>
        )}
        <p className="text-xs text-neutral-400">
          実効の公開範囲: {effective.label}
        </p>
        {effective.note && (
          <p className="text-xs text-amber-300">{effective.note}</p>
        )}
      </section>

      <section
        aria-labelledby="folder-settings-submissions"
        className={sectionClass}
      >
        <h2
          id="folder-settings-submissions"
          className="text-sm font-semibold text-neutral-100"
        >
          投稿の受け付け
        </h2>
        <label
          className={`flex cursor-pointer items-start gap-2 text-sm text-fg ${TOUCH_TARGET_CLASS}`}
        >
          <input
            type="checkbox"
            checked={values.acceptSubmissions}
            onChange={(event) =>
              edit({ acceptSubmissions: event.target.checked })
            }
            disabled={isSaving}
            className="mt-1"
          />
          <span>
            他のユーザーからの投稿を受け付ける
            <span className="block text-xs text-fg-subtle">
              投稿された文書は、フォルダ管理者およびAIによって整理・統合される場合があります。
            </span>
          </span>
        </label>
      </section>

      <section aria-labelledby="folder-settings-tags" className={sectionClass}>
        <h2
          id="folder-settings-tags"
          className="text-sm font-semibold text-neutral-100"
        >
          タグ
        </h2>
        <div>
          <label
            htmlFor="folder-settings-tag-limit"
            className="block text-xs font-semibold text-neutral-300"
          >
            タグの種類の上限
          </label>
          <input
            id="folder-settings-tag-limit"
            type="text"
            inputMode="numeric"
            value={values.tagLimit}
            onChange={(event) =>
              edit({ tagLimit: event.target.value }, 'tagLimit')
            }
            placeholder={`空欄なら既定の ${MAX_TAGS_PER_FOLDER} 件`}
            disabled={isSaving}
            aria-invalid={shownErrors.tagLimit ? true : undefined}
            className={FOLDER_FORM_INPUT_CLASS}
          />
          <p className="mt-1 text-xs text-fg-subtle">
            このフォルダと下の階層の文書で使えるタグの種類の上限です。0 から{' '}
            {MAX_TAGS_PER_FOLDER} の間で指定します。
          </p>
          <FolderFieldError message={shownErrors.tagLimit} />
        </div>

        <FolderTagManager
          slug={slug}
          title={loaded.original.title}
          tagLimit={loaded.original.tagLimit}
          apiBaseUrl={apiBaseUrl}
          onRemoved={onTagRemoved}
        />
      </section>

      <DeleteFolderSection
        title={loaded.original.title}
        isDeleting={isDeleting}
        isSaving={isSaving}
        error={deleteError}
        ownedDocumentsHref={
          isDeleteRefused
            ? `/documents?mine=1&folder=${encodeURIComponent(slug)}`
            : undefined
        }
        onDismissError={() => {
          setDeleteError(null);
          setIsDeleteRefused(false);
        }}
        onDelete={handleDelete}
      />

      <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-3 rounded-surface border border-line bg-surface px-4 py-3">
        <p role="status" className="min-w-0 flex-1 text-xs text-fg-muted">
          {savedNotice
            ? '保存しました。'
            : isDirty
              ? '保存していない変更があります。'
              : '変更はありません。'}
        </p>
        {submitError && (
          <p
            role="alert"
            className="text-xs text-danger max-sm:order-first max-sm:basis-full"
          >
            {submitError}
          </p>
        )}
        <button
          type="button"
          onClick={handleReset}
          disabled={!isDirty || isSaving || isDeleting}
          className={FOLDER_FORM_SECONDARY_BUTTON_CLASS}
        >
          元に戻す
        </button>
        <button
          ref={saveButtonRef}
          type="submit"
          disabled={!isDirty || isSaving || isDeleting}
          className={FOLDER_FORM_PRIMARY_BUTTON_CLASS}
        >
          {isSaving ? '保存しています。' : '変更を保存'}
        </button>
      </div>
    </form>
  );
};
