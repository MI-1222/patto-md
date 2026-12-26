import { useMemo, useRef, useState, type FC, type FormEvent } from 'react';
import {
  FOLDER_VISIBILITIES,
  generateRandomFolderSlug,
  MAX_FOLDER_TITLE_LENGTH,
  type FolderCreateResponse,
  type FolderVisibility,
} from '@patto-md/shared';
import { createFolder } from '../../../lib/api/folderAdmin';
import {
  validateFolderCreateForm,
  type FolderFormErrors,
} from '../../../lib/folders/folderForm';
import {
  buildParentOptions,
  describeEffectiveVisibility,
  describeParentOptionReason,
} from '../../../lib/folders/folderManage';
import {
  FOLDER_VISIBILITY_HINTS,
  FOLDER_VISIBILITY_LABELS,
} from '../../../lib/folders/folderView';
import { useFocusRequest } from '../../../lib/ui/useFocusRequest';
import { useSubmitAction } from '../../../lib/ui/useSubmitAction';
import { useOwnedFolders } from '../useOwnedFolders';
import {
  FOLDER_FORM_INPUT_CLASS,
  FOLDER_FORM_PRIMARY_BUTTON_CLASS,
  FOLDER_FORM_SECONDARY_BUTTON_CLASS,
  TOUCH_TARGET_CLASS,
} from '../../ui/classes';
import { TextInput } from '../../ui/TextInput';
import { ModalShell, STATIC_MODAL_OVERLAY_CLASS } from '../../ui/ModalShell';
import { CloseSvg } from '../../svg';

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

/** 親の選択肢の字下げに使う文字。 */
const INDENT = '\u3000';

/** 誤りの出る項目と、その入力欄の ID。画面に並ぶ順。 */
const ERROR_FIELDS: readonly [keyof FolderFormErrors, string][] = [
  ['title', 'folder-create-title-input'],
  ['slug', 'folder-create-slug'],
  ['passcode', 'folder-create-passcode'],
];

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
  const {
    folders: ownedFolders,
    hasLoaded,
    status,
    error: fetchError,
    retry,
  } = useOwnedFolders(apiBaseUrl, true);
  /** 読み込めるまでは `null`。 */
  const folders = hasLoaded ? ownedFolders : null;
  const loadError =
    status !== 'error'
      ? null
      : fetchError instanceof Error && fetchError.message
        ? fetchError.message
        : 'フォルダ一覧の取得に失敗しました。';
  const [chosenParentId, setParentId] = useState<string | null>(
    initialParentId,
  );
  /** 初めの親が、読み込んだ一覧に無いか。 */
  const isInitialParentMissing =
    folders !== null &&
    initialParentId !== null &&
    !folders.some((item) => item.id === initialParentId);
  /** 送る親の ID。初めの親が一覧に無いときは、最上位として扱う。 */
  const parentId =
    isInitialParentMissing && chosenParentId === initialParentId
      ? null
      : chosenParentId;
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [visibility, setVisibility] = useState<FolderVisibility>('public');
  const [passcode, setPasscode] = useState('');
  const [errors, setErrors] = useState<FolderFormErrors>({});
  const {
    isSubmitting,
    error: submitError,
    setError: setSubmitError,
    run,
  } = useSubmitAction('フォルダの作成に失敗しました。');
  const requestFocus = useFocusRequest();
  const submitButtonRef = useRef<HTMLButtonElement>(null);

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
      const firstError = ERROR_FIELDS.find(
        ([key]) => checked.errors[key] !== undefined,
      );
      if (firstError) document.getElementById(firstError[1])?.focus();
      return;
    }
    setErrors({});
    const outcome = await run(() => createFolder(checked.request, apiBaseUrl));
    if (outcome) {
      onCreated(outcome.value);
    } else {
      requestFocus(() => submitButtonRef.current);
    }
  };

  return (
    <ModalShell
      labelledBy="folder-create-title"
      onClose={onClose}
      isBusy={isSubmitting}
      initialFocusSelectors={['#folder-create-title-input']}
      className={STATIC_MODAL_OVERLAY_CLASS}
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
            className="inline-flex shrink-0 items-center justify-center p-1 text-fg-muted hover:text-fg disabled:opacity-50 max-sm:size-11 pointer-coarse:size-11"
          >
            <CloseSvg />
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
              className={FOLDER_FORM_INPUT_CLASS}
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
              <p role="status" className="mt-1 text-xs text-fg-subtle">
                フォルダの一覧を読み込んでいます。
              </p>
            )}
            {loadError !== null && (
              <p role="alert" className="mt-1 text-xs text-danger">
                {loadError}
                <button
                  type="button"
                  onClick={retry}
                  className={`ml-2 inline-flex items-center underline ${TOUCH_TARGET_CLASS}`}
                >
                  再試行
                </button>
              </p>
            )}
            {isInitialParentMissing && (
              <p role="status" className="mt-1 text-xs text-amber-300">
                指定された親のフォルダが見つからないため、最上位を選んでいます。
              </p>
            )}
            {parentProblem && (
              <p role="alert" className="mt-1 text-xs text-danger">
                {parentProblem}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="folder-create-title-input"
              className="block text-xs font-semibold text-neutral-300"
            >
              名前 <span className="text-danger">*</span>
            </label>
            <input
              id="folder-create-title-input"
              type="text"
              value={title}
              onChange={(event) => {
                setTitle(event.target.value);
                clearError('title');
              }}
              maxLength={MAX_FOLDER_TITLE_LENGTH}
              disabled={isSubmitting}
              aria-invalid={errors.title ? true : undefined}
              className={FOLDER_FORM_INPUT_CLASS}
            />
            {errors.title && (
              <p role="alert" className="mt-1 text-xs text-danger">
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
              <span className="text-sm text-fg-subtle">/f/</span>
              <TextInput
                id="folder-create-slug"
                type="text"
                value={slug}
                onChange={(event) => {
                  setSlug(event.target.value);
                  clearError('slug');
                }}
                disabled={isSubmitting}
                aria-invalid={errors.slug ? true : undefined}
                className="min-w-0 flex-1"
              />
              <button
                type="button"
                onClick={() => {
                  setSlug(generateRandomFolderSlug());
                  clearError('slug');
                }}
                disabled={isSubmitting}
                className={`shrink-0 rounded-control border border-line-strong px-2.5 py-2 text-xs text-fg hover:bg-surface-strong disabled:opacity-50 ${TOUCH_TARGET_CLASS}`}
              >
                ランダム生成
              </button>
            </div>
            <p className="mt-1 text-xs text-fg-subtle">
              空欄のままなら、ランダムなURLになります。
            </p>
            {errors.slug && (
              <p role="alert" className="mt-1 text-xs text-danger">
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
                  className={`flex cursor-pointer items-start gap-2 text-sm text-fg ${TOUCH_TARGET_CLASS}`}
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
                    <span className="block text-xs text-fg-subtle">
                      {FOLDER_VISIBILITY_HINTS[value]}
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
                パスコード <span className="text-danger">*</span>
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
                className={FOLDER_FORM_INPUT_CLASS}
              />
              {errors.passcode && (
                <p role="alert" className="mt-1 text-xs text-danger">
                  {errors.passcode}
                </p>
              )}
            </div>
          )}

          {submitError && (
            <p role="alert" className="text-xs text-danger">
              {submitError}
            </p>
          )}

          <div className="flex justify-end gap-2 border-t border-neutral-800 pt-4">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className={FOLDER_FORM_SECONDARY_BUTTON_CLASS}
            >
              キャンセル
            </button>
            <button
              ref={submitButtonRef}
              type="submit"
              disabled={isSubmitting || isParentUnknown || !!parentProblem}
              className={FOLDER_FORM_PRIMARY_BUTTON_CLASS}
            >
              {isSubmitting ? '作成しています。' : '作成'}
            </button>
          </div>
        </form>
      </div>
    </ModalShell>
  );
};
