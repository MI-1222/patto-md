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
  MAX_FOLDER_TITLE_LENGTH,
  type FolderCreateResponse,
  type FolderListItem,
  type FolderVisibility,
} from '@patto-md/shared';
import { createFolder, fetchOwnedFolders } from '../../../lib/api/folderAdmin';
import {
  validateFolderCreateForm,
  type FolderFormErrors,
} from '../../../lib/folders/folderForm';
import {
  buildParentOptions,
  describeEffectiveVisibility,
  describeParentOptionReason,
} from '../../../lib/folders/folderManage';
import { FOLDER_VISIBILITY_LABELS } from '../../../lib/folders/folderView';

/** フォルダの作成モーダルの `props` 定義。 */
export interface FolderCreateModalProps {
  /** 初めに選ぶ親のフォルダの ID。最上位に作るときは `null`。 */
  initialParentId: string | null;
  /** 接続先 API のベース URL。 */
  apiBaseUrl: string;
  /** モーダルを閉じる。 */
  onClose: () => void;
  /** フォルダを作れたときに呼ぶ。作成後は送信中の状態を保つため、呼び出し側がモーダルを閉じること。 */
  onCreated: (created: FolderCreateResponse) => void;
}

/** 公開範囲ごとの、選択肢の補足。 */
const VISIBILITY_HINTS: Record<FolderVisibility, string> = {
  public: '一覧に載り、URLを知る人なら誰でも見られます。',
  unlisted: '一覧には載らず、URLを知る人だけが見られます。',
  protected: 'パスコードを知る人だけが見られます。',
};

/** 親の選択肢の字下げに使う文字。 */
const INDENT = '\u3000';

/**
 * フォルダを作るモーダル。
 *
 * 親の選択肢は、自分のフォルダの一覧から作る。深さの上限に達する親は、理由を添えて選べなくする。
 * 作成に成功すると `onCreated` を呼ぶ。閉じる操作は、送信中は受け付けない。
 */
export const FolderCreateModal: FC<FolderCreateModalProps> = ({
  initialParentId,
  apiBaseUrl,
  onClose,
  onCreated,
}) => {
  const [folders, setFolders] = useState<FolderListItem[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [parentId, setParentId] = useState<string | null>(initialParentId);
  /** 初めの親が一覧に無かったために、最上位へ戻したときの知らせ。 */
  const [parentNotice, setParentNotice] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [visibility, setVisibility] = useState<FolderVisibility>('public');
  const [passcode, setPasscode] = useState('');
  const [errors, setErrors] = useState<FolderFormErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    setLoadError(null);
    fetchOwnedFolders(apiBaseUrl)
      .then((items) => {
        if (cancelled) return;
        setFolders(items);
        if (
          initialParentId !== null &&
          !items.some((item) => item.id === initialParentId)
        ) {
          setParentId(null);
          setParentNotice(
            '指定された親のフォルダが見つからないため、最上位を選んでいます。',
          );
        }
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setLoadError(
          error instanceof Error && error.message
            ? error.message
            : 'フォルダ一覧の取得に失敗しました。',
        );
      });
    return () => {
      cancelled = true;
    };
  }, [apiBaseUrl, loadAttempt, initialParentId]);

  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  useEffect(() => {
    /** Escape キーで閉じる。日本語の変換中の Escape と、送信中は閉じない。 */
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing && !isSubmitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isSubmitting, onClose]);

  const options = useMemo(
    () => (folders ? buildParentOptions(folders, {}) : []),
    [folders],
  );
  const selectedOption = options.find((option) => option.id === parentId);
  const parentFolder = folders?.find((folder) => folder.id === parentId);
  const parentProblem = selectedOption?.reason
    ? describeParentOptionReason(selectedOption.reason)
    : null;
  const visibilityNote = describeEffectiveVisibility(
    visibility,
    parentFolder ?? null,
  ).note;

  /** 親を選んでいるのに、一覧を読み込めていないか。最上位に作るなら、一覧が無くても作れる。 */
  const isParentUnknown = folders === null && parentId !== null;

  /**
   * 項目の誤りと、送信後の誤りの表示を消す。入力を直し始めた時点で、直前の誤りが古くなるため。
   *
   * @param key - 誤りを消す項目。
   */
  const clearError = (key: keyof FolderFormErrors) => {
    setSubmitError(null);
    setErrors((current) => {
      if (current[key] === undefined) return current;
      const { [key]: _removed, ...rest } = current;
      return rest;
    });
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (isSubmitting || isParentUnknown || parentProblem) return;
    const checked = validateFolderCreateForm({
      parentId,
      title,
      slug,
      visibility,
      passcode,
    });
    if (!checked.ok) {
      setErrors(checked.errors);
      return;
    }
    setErrors({});
    setSubmitError(null);
    setIsSubmitting(true);
    let created: FolderCreateResponse;
    try {
      created = await createFolder(checked.request, apiBaseUrl);
    } catch (error) {
      setSubmitError(
        error instanceof Error && error.message
          ? error.message
          : 'フォルダの作成に失敗しました。',
      );
      setIsSubmitting(false);
      return;
    }
    onCreated(created);
  };

  const inputClass =
    'mt-1.5 w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm text-neutral-100 placeholder:text-neutral-600 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="folder-create-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isSubmitting) onClose();
      }}
    >
      <div className="max-h-full w-full max-w-lg overflow-y-auto rounded-2xl border border-neutral-800 bg-neutral-900 p-6 shadow-2xl">
        <div className="flex items-center justify-between border-b border-neutral-800 pb-4">
          <h2
            id="folder-create-title"
            className="text-lg font-bold text-neutral-100"
          >
            フォルダを作成
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="閉じる"
            className="text-neutral-400 hover:text-neutral-200 disabled:opacity-50"
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="mt-5 space-y-5">
          <div>
            <label
              htmlFor="folder-create-parent"
              className="block text-xs font-semibold text-neutral-300"
            >
              親のフォルダ
            </label>
            <select
              id="folder-create-parent"
              value={parentId ?? ''}
              onChange={(event) => setParentId(event.target.value || null)}
              disabled={
                (folders === null && loadError === null) || isSubmitting
              }
              className={inputClass}
            >
              <option value="">最上位 (親なし)</option>
              {folders === null && parentId !== null && (
                <option value={parentId} disabled>
                  {loadError === null
                    ? '(読み込んでいます)'
                    : '(読み込めませんでした)'}
                </option>
              )}
              {options.map((option) => (
                <option
                  key={option.id}
                  value={option.id}
                  disabled={option.disabled}
                >
                  {INDENT.repeat(option.depth)}
                  {option.title}
                  {option.reason
                    ? ` (${describeParentOptionReason(option.reason)})`
                    : ''}
                </option>
              ))}
            </select>
            {folders === null && loadError === null && (
              <p role="status" className="mt-1 text-xs text-neutral-500">
                フォルダの一覧を読み込んでいます。
              </p>
            )}
            {loadError !== null && (
              <p role="alert" className="mt-1 text-xs text-red-400">
                {loadError}
                <button
                  type="button"
                  onClick={() => setLoadAttempt((count) => count + 1)}
                  className="ml-2 underline"
                >
                  もう一度読み込む
                </button>
              </p>
            )}
            {parentNotice && (
              <p role="status" className="mt-1 text-xs text-amber-300">
                {parentNotice}
              </p>
            )}
            {parentProblem && (
              <p role="alert" className="mt-1 text-xs text-red-400">
                {parentProblem}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="folder-create-title-input"
              className="block text-xs font-semibold text-neutral-300"
            >
              名前 <span className="text-red-400">*</span>
            </label>
            <input
              id="folder-create-title-input"
              ref={titleRef}
              type="text"
              value={title}
              onChange={(event) => {
                setTitle(event.target.value);
                clearError('title');
              }}
              maxLength={MAX_FOLDER_TITLE_LENGTH}
              disabled={isSubmitting}
              aria-invalid={errors.title ? true : undefined}
              className={inputClass}
            />
            {errors.title && (
              <p role="alert" className="mt-1 text-xs text-red-400">
                {errors.title}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="folder-create-slug"
              className="block text-xs font-semibold text-neutral-300"
            >
              URL
            </label>
            <div className="mt-1.5 flex items-center gap-2">
              <span className="text-sm text-neutral-500">/f/</span>
              <input
                id="folder-create-slug"
                type="text"
                value={slug}
                onChange={(event) => {
                  setSlug(event.target.value);
                  clearError('slug');
                }}
                disabled={isSubmitting}
                aria-invalid={errors.slug ? true : undefined}
                className="min-w-0 flex-1 rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm text-neutral-100 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  setSlug(generateRandomFolderSlug());
                  clearError('slug');
                }}
                disabled={isSubmitting}
                className="shrink-0 rounded border border-neutral-700 px-2.5 py-2 text-xs text-neutral-200 hover:bg-neutral-800 disabled:opacity-50"
              >
                ランダム生成
              </button>
            </div>
            <p className="mt-1 text-xs text-neutral-500">
              空欄のままなら、ランダムなURLになります。
            </p>
            {errors.slug && (
              <p role="alert" className="mt-1 text-xs text-red-400">
                {errors.slug}
              </p>
            )}
          </div>

          <fieldset disabled={isSubmitting}>
            <legend className="text-xs font-semibold text-neutral-300">
              公開範囲
            </legend>
            <div className="mt-1.5 space-y-2">
              {FOLDER_VISIBILITIES.map((value) => (
                <label
                  key={value}
                  className="flex cursor-pointer items-start gap-2 text-sm text-neutral-200"
                >
                  <input
                    type="radio"
                    name="folder-create-visibility"
                    value={value}
                    checked={visibility === value}
                    onChange={() => setVisibility(value)}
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
            </div>
            {visibilityNote && (
              <p className="mt-2 text-xs text-amber-300">{visibilityNote}</p>
            )}
          </fieldset>

          {visibility === 'protected' && (
            <div>
              <label
                htmlFor="folder-create-passcode"
                className="block text-xs font-semibold text-neutral-300"
              >
                パスコード <span className="text-red-400">*</span>
              </label>
              <input
                id="folder-create-passcode"
                type="password"
                autoComplete="new-password"
                value={passcode}
                onChange={(event) => {
                  setPasscode(event.target.value);
                  clearError('passcode');
                }}
                disabled={isSubmitting}
                aria-invalid={errors.passcode ? true : undefined}
                className={inputClass}
              />
              {errors.passcode && (
                <p role="alert" className="mt-1 text-xs text-red-400">
                  {errors.passcode}
                </p>
              )}
            </div>
          )}

          {submitError && (
            <p role="alert" className="text-xs text-red-400">
              {submitError}
            </p>
          )}

          <div className="flex justify-end gap-2 border-t border-neutral-800 pt-4">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="rounded-lg border border-neutral-700 px-4 py-2 text-sm text-neutral-200 hover:bg-neutral-800 disabled:opacity-50"
            >
              キャンセル
            </button>
            <button
              type="submit"
              disabled={isSubmitting || isParentUnknown || !!parentProblem}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
            >
              {isSubmitting ? '作成しています。' : '作成'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
