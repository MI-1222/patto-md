import { useEffect, useMemo, useState, type FC, type FormEvent } from 'react';
import {
  FOLDER_VISIBILITIES,
  generateRandomFolderSlug,
  MAX_DESCRIPTION_LENGTH,
  MAX_FOLDER_ALIASES,
  MAX_FOLDER_TITLE_LENGTH,
  MAX_TAGS_PER_FOLDER,
  folderSlugSchema,
  type FolderListItem,
  type FolderResponse,
  type FolderVisibility,
} from '@patto-md/shared';
import { fetchFolder } from '../../../lib/api/client';
import {
  addFolderAlias,
  deleteFolder,
  fetchOwnedFolders,
  removeFolderAlias,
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
  FOLDER_VISIBILITY_LABELS,
} from '../../../lib/folders/folderView';
import { FolderTagManager } from './FolderTagManager';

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

/** 公開範囲ごとの、選択肢の補足。 */
const VISIBILITY_HINTS: Record<FolderVisibility, string> = {
  public: '一覧に載り、URLを知る人なら誰でも見られます。',
  unlisted: '一覧には載らず、URLを知る人だけが見られます。',
  protected: 'パスコードを知る人だけが見られます。',
};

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
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  /** 別名の一覧。追加と削除は、保存バーを通さず、その場で反映する。 */
  const [aliases, setAliases] = useState<string[]>([]);
  const [aliasInput, setAliasInput] = useState('');
  const [aliasError, setAliasError] = useState<string | null>(null);
  const [isAliasBusy, setIsAliasBusy] = useState(false);
  /** 削除の確認を出しているか。 */
  const [isDeleteConfirming, setIsDeleteConfirming] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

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
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (isSaving || isDeleting || !result) return;
    if (!result.ok) {
      setShownErrors(result.errors);
      return;
    }
    if (result.request === null) return;
    setShownErrors({});
    setSubmitError(null);
    setIsSaving(true);
    let updated: FolderResponse;
    try {
      updated = await updateFolder(slug, result.request, apiBaseUrl);
    } catch (error) {
      setSubmitError(
        error instanceof Error && error.message
          ? error.message
          : 'フォルダの保存に失敗しました。',
      );
      setIsSaving(false);
      return;
    }
    const original = toOriginal(updated);
    setLoaded((current) => (current ? { ...current, original } : current));
    changeValues(original, toSettingsValues(original));
    setAliases(updated.aliases);
    setSavedNotice(true);
    setIsSaving(false);
    onSaved(updated);
  };

  /**
   * 別名を追加する。入力は共有のスキーマで検査し、成功したら一覧を更新する。
   */
  const handleAddAlias = async () => {
    if (
      isAliasBusy ||
      aliasInput.trim() === '' ||
      aliases.length >= MAX_FOLDER_ALIASES
    ) {
      return;
    }
    const checked = folderSlugSchema.safeParse(aliasInput);
    if (!checked.success) {
      setAliasError(checked.error.issues[0]?.message ?? null);
      return;
    }
    setAliasError(null);
    setIsAliasBusy(true);
    try {
      const updated = await addFolderAlias(slug, checked.data, apiBaseUrl);
      setAliases(updated.aliases);
      setAliasInput('');
    } catch (error) {
      setAliasError(
        error instanceof Error && error.message
          ? error.message
          : '別名の追加に失敗しました。',
      );
    }
    setIsAliasBusy(false);
  };

  /**
   * 別名を削除する。成功したら一覧を更新する。
   *
   * @param alias - 削除する別名。
   */
  const handleRemoveAlias = async (alias: string) => {
    if (isAliasBusy) return;
    setAliasError(null);
    setIsAliasBusy(true);
    try {
      const updated = await removeFolderAlias(slug, alias, apiBaseUrl);
      setAliases(updated.aliases);
    } catch (error) {
      setAliasError(
        error instanceof Error && error.message
          ? error.message
          : '別名の削除に失敗しました。',
      );
    }
    setIsAliasBusy(false);
  };

  /** フォルダを削除する。文書や子フォルダが残っていると、API が理由つきで拒否する。 */
  const handleDelete = async () => {
    if (isDeleting) return;
    setDeleteError(null);
    setIsDeleting(true);
    try {
      await deleteFolder(slug, apiBaseUrl);
    } catch (error) {
      setDeleteError(
        error instanceof Error && error.message
          ? error.message
          : 'フォルダの削除に失敗しました。',
      );
      setIsDeleting(false);
      return;
    }
    onDeleted(loaded?.parent?.slug ?? null);
  };

  if (loadError !== null) {
    return (
      <p role="alert" className="text-sm text-red-400">
        {loadError}
        <button
          type="button"
          onClick={() => {
            setLoadError(null);
            setLoadAttempt((count) => count + 1);
          }}
          className="ml-2 underline"
        >
          もう一度読み込む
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
  const inputClass =
    'mt-1.5 w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm text-neutral-100 placeholder:text-neutral-600 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none';
  const sectionClass =
    'space-y-4 rounded-xl border border-neutral-800 bg-neutral-900/50 p-4';
  const errorText = (message: string | undefined) =>
    message ? (
      <p role="alert" className="mt-1 text-xs text-red-400">
        {message}
      </p>
    ) : null;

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
                <span className="ml-2 text-xs text-neutral-500">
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
              className="shrink-0 rounded-lg border border-neutral-700 px-3 py-1.5 text-xs text-neutral-200 hover:bg-neutral-800"
            >
              別のフォルダへ移す
            </button>
          )}
        </div>
        {onMove && (
          <p className="text-xs text-neutral-500">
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
            className={inputClass}
          />
          {errorText(shownErrors.title)}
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
            className={inputClass}
          />
          {errorText(shownErrors.description)}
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
            <span className="text-sm text-neutral-500">/f/</span>
            <input
              id="folder-settings-slug"
              type="text"
              value={values.slug}
              onChange={(event) => edit({ slug: event.target.value }, 'slug')}
              disabled={isSaving}
              aria-invalid={shownErrors.slug ? true : undefined}
              className="min-w-0 flex-1 rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm text-neutral-100 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => edit({ slug: generateRandomFolderSlug() }, 'slug')}
              disabled={isSaving}
              className="shrink-0 rounded border border-neutral-700 px-2.5 py-2 text-xs text-neutral-200 hover:bg-neutral-800 disabled:opacity-50"
            >
              ランダム生成
            </button>
          </div>
          <p className="mt-1 text-xs text-neutral-500">
            URLを変えても、今のURLは別名として残ります。
          </p>
          {errorText(shownErrors.slug)}
        </div>
        <div>
          <p className="text-xs font-semibold text-neutral-300">
            別名 ({aliases.length} / {MAX_FOLDER_ALIASES})
          </p>
          {aliases.length > 0 && (
            <ul className="mt-1.5 space-y-1">
              {aliases.map((alias) => (
                <li
                  key={alias}
                  className="flex items-center justify-between gap-2 rounded border border-neutral-800 px-2 py-1 text-sm text-neutral-200"
                >
                  <span className="min-w-0 truncate">/f/{alias}</span>
                  <button
                    type="button"
                    onClick={() => void handleRemoveAlias(alias)}
                    disabled={isAliasBusy}
                    aria-label={`別名 ${alias} を削除`}
                    className="shrink-0 text-xs text-red-300 hover:text-red-200 disabled:opacity-50"
                  >
                    削除
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-2 flex items-center gap-2">
            <label htmlFor="folder-settings-alias" className="sr-only">
              追加する別名
            </label>
            <input
              id="folder-settings-alias"
              type="text"
              value={aliasInput}
              onChange={(event) => {
                setAliasInput(event.target.value);
                setAliasError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void handleAddAlias();
                }
              }}
              placeholder="追加する別名"
              disabled={isAliasBusy}
              aria-invalid={aliasError ? true : undefined}
              className="min-w-0 flex-1 rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm text-neutral-100 placeholder:text-neutral-600 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void handleAddAlias()}
              disabled={
                isAliasBusy ||
                aliasInput.trim() === '' ||
                aliases.length >= MAX_FOLDER_ALIASES
              }
              className="shrink-0 rounded border border-neutral-700 px-2.5 py-2 text-xs text-neutral-200 hover:bg-neutral-800 disabled:opacity-50"
            >
              追加
            </button>
          </div>
          {aliases.length >= MAX_FOLDER_ALIASES && (
            <p className="mt-1 text-xs text-neutral-500">
              別名は {MAX_FOLDER_ALIASES}{' '}
              件までです。追加するには、別名を削除してください。
            </p>
          )}
          {errorText(aliasError ?? undefined)}
        </div>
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
              className="flex cursor-pointer items-start gap-2 text-sm text-neutral-200"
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
                <span className="block text-xs text-neutral-500">
                  {VISIBILITY_HINTS[value]}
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
              className={inputClass}
            />
            {errorText(shownErrors.passcode)}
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
        <label className="flex cursor-pointer items-start gap-2 text-sm text-neutral-200">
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
            <span className="block text-xs text-neutral-500">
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
            className={inputClass}
          />
          <p className="mt-1 text-xs text-neutral-500">
            このフォルダと子孫の文書で使えるタグの種類の上限です。0 から{' '}
            {MAX_TAGS_PER_FOLDER} の間で指定します。
          </p>
          {errorText(shownErrors.tagLimit)}
        </div>

        <FolderTagManager
          slug={slug}
          title={loaded.original.title}
          tagLimit={loaded.original.tagLimit}
          apiBaseUrl={apiBaseUrl}
          onRemoved={onTagRemoved}
        />
      </section>

      <section
        aria-labelledby="folder-settings-danger"
        className="space-y-3 rounded-xl border border-red-900/60 bg-red-950/10 p-4"
      >
        <h2
          id="folder-settings-danger"
          className="text-sm font-semibold text-red-300"
        >
          危険な操作
        </h2>
        <p className="text-xs text-neutral-400">
          フォルダを削除すると、元に戻せません。文書や子フォルダが残っているフォルダは、削除できません。
        </p>
        {isDeleteConfirming ? (
          <div className="flex flex-wrap items-center gap-2">
            <p role="alert" className="mr-auto text-sm text-red-200">
              「{loaded.original.title}」を削除します。よろしいですか。
            </p>
            <button
              type="button"
              onClick={() => {
                setIsDeleteConfirming(false);
                setDeleteError(null);
              }}
              disabled={isDeleting}
              autoFocus
              className="rounded-lg border border-neutral-700 px-3 py-1.5 text-sm text-neutral-200 hover:bg-neutral-800 disabled:opacity-50"
            >
              削除しない
            </button>
            <button
              type="button"
              onClick={() => void handleDelete()}
              disabled={isDeleting || isSaving}
              className="rounded-lg bg-red-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-red-600 disabled:opacity-50"
            >
              {isDeleting ? '削除しています。' : '削除する'}
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setIsDeleteConfirming(true)}
            disabled={isSaving}
            className="rounded-lg border border-red-800 px-3 py-1.5 text-sm text-red-300 hover:bg-red-950/40 disabled:opacity-50"
          >
            このフォルダを削除
          </button>
        )}
        {errorText(deleteError ?? undefined)}
      </section>

      <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-3 rounded-xl border border-neutral-800 bg-neutral-900 px-4 py-3">
        <p role="status" className="mr-auto text-xs text-neutral-400">
          {savedNotice
            ? '保存しました。'
            : isDirty
              ? '保存していない変更があります。'
              : '変更はありません。'}
        </p>
        {submitError && (
          <p role="alert" className="text-xs text-red-400">
            {submitError}
          </p>
        )}
        <button
          type="button"
          onClick={handleReset}
          disabled={!isDirty || isSaving || isDeleting}
          className="rounded-lg border border-neutral-700 px-4 py-2 text-sm text-neutral-200 hover:bg-neutral-800 disabled:opacity-50"
        >
          元に戻す
        </button>
        <button
          type="submit"
          disabled={!isDirty || isSaving || isDeleting}
          className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
        >
          {isSaving ? '保存しています。' : '変更を保存'}
        </button>
      </div>
    </form>
  );
};
