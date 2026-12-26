import { useMemo, useRef, useState, type FC, type FormEvent } from 'react';
import {
  FolderConfirmRequiredError,
  moveFolder,
} from '../../../lib/api/folderAdmin';
import {
  buildParentOptions,
  describeMovePlan,
  describeParentOptionReason,
  planMove,
  type MovePlanDescription,
} from '../../../lib/folders/folderManage';
import { useFocusRequest } from '../../../lib/ui/useFocusRequest';
import { useSubmitAction } from '../../../lib/ui/useSubmitAction';
import { useOwnedFolders } from '../useOwnedFolders';
import {
  FOLDER_FORM_INPUT_CLASS,
  FOLDER_FORM_PRIMARY_BUTTON_CLASS,
  FOLDER_FORM_SECONDARY_BUTTON_CLASS,
  TOUCH_TARGET_CLASS,
} from '../../ui/classes';
import { ModalShell, STATIC_MODAL_OVERLAY_CLASS } from '../../ui/ModalShell';
import { CloseSvg } from '../../svg';

/** フォルダの移動モーダルの `props` 定義。 */
export interface FolderMoveModalProps {
  /** 移すフォルダ。 */
  folder: { id: string; slug: string; title: string };
  /** 接続先 API のベース URL。 */
  apiBaseUrl: string;
  /** モーダルを閉じる。 */
  onClose: () => void;
  /** 移せたときに呼ぶ。移した後は送信中の状態を保つため、呼び出し側がモーダルを閉じること。 */
  onMoved: () => void;
}

/** 親の選択肢の字下げに使う文字。 */
const INDENT = '\u3000';

/** 説明の種類ごとの、枠の配色。 */
const TONE_CLASSES: Record<MovePlanDescription['tone'], string> = {
  same: 'border-neutral-700 bg-neutral-950 text-neutral-300',
  info: 'border-blue-500/40 bg-blue-500/10 text-blue-200',
  warning: 'border-warning/40 bg-warning/10 text-amber-200',
  error: 'border-danger/40 bg-danger/10 text-red-200',
};

/**
 * フォルダを別の親の下へ移すモーダル。
 *
 * 移動先は、自分のフォルダの一覧から作る。自分と子孫、深さの上限を超える移動先は、理由を添えて選べなくする。
 * 公開範囲が緩む移動と、閲覧に要るパスコードが変わる移動は、影響の確認 (チェック) を済ませないと実行できない。
 * API が確認を求めたときは、API が返した件数で同じ確認を出す。
 */
export const FolderMoveModal: FC<FolderMoveModalProps> = ({
  folder,
  apiBaseUrl,
  onClose,
  onMoved,
}) => {
  const {
    folders: ownedFolders,
    hasLoaded,
    status,
    error: fetchError,
    retry,
  } = useOwnedFolders(apiBaseUrl, true);
  /** 読み込めるまでは `null`。取り直しの間は、直前の一覧を使う。 */
  const folders = hasLoaded ? ownedFolders : null;
  const loadError =
    status !== 'error'
      ? null
      : fetchError instanceof Error && fetchError.message
        ? fetchError.message
        : 'フォルダ一覧の取得に失敗しました。';
  /** 選んだ移動先。まだ選んでいない間は `undefined` で、今の親を使う。 */
  const [chosenParentId, setChosenParentId] = useState<
    string | null | undefined
  >(undefined);
  const [isConfirmed, setIsConfirmed] = useState(false);
  /** 計算では確認が要らないと見たのに、API が確認を求めたときの、確認が要るフォルダの数。 */
  const [serverLoosenedCount, setServerLoosenedCount] = useState<number | null>(
    null,
  );
  const {
    isSubmitting,
    error: submitError,
    setError: setSubmitError,
    run,
  } = useSubmitAction('フォルダの移動に失敗しました。');
  const requestFocus = useFocusRequest();
  const submitButtonRef = useRef<HTMLButtonElement>(null);
  /** 「影響を確認しました」のチェック。 */
  const agreementRef = useRef<HTMLInputElement>(null);

  const moving = folders?.find((item) => item.id === folder.id);
  const currentParentId = moving?.parentId ?? null;
  const newParentId =
    chosenParentId === undefined ? currentParentId : chosenParentId;
  const options = useMemo(
    () =>
      folders
        ? buildParentOptions(folders, {
            movingId: folder.id,
            currentParentId,
          })
        : [],
    [folders, folder.id, currentParentId],
  );
  const description: MovePlanDescription | null =
    folders && moving
      ? describeMovePlan(planMove(folders, folder.id, newParentId))
      : null;
  const requiresConfirm =
    (description?.requiresConfirm ?? false) || serverLoosenedCount !== null;
  const canSubmit =
    description !== null &&
    description.canMove &&
    (!requiresConfirm || isConfirmed) &&
    !isSubmitting;

  /** 移動先を選び直す。確認と、API の確認の要求は、移動先ごとの判断なので捨てる。 */
  const handleChooseParent = (parentId: string | null) => {
    setChosenParentId(parentId);
    setIsConfirmed(false);
    setServerLoosenedCount(null);
    setSubmitError(null);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    const outcome = await run(
      () =>
        moveFolder(
          folder.slug,
          requiresConfirm
            ? { parentId: newParentId, confirm: true }
            : { parentId: newParentId },
          apiBaseUrl,
        ),
      (error) => {
        if (error instanceof FolderConfirmRequiredError) {
          setServerLoosenedCount(error.loosenedCount);
          setIsConfirmed(false);
          return true;
        }
        // 競合や移動先の削除で失敗した可能性があるため、最新の一覧に取り直す。
        retry();
        return false;
      },
    );
    if (outcome) {
      onMoved();
      return;
    }
    // 影響の確認を求められた場合は「移動」を押せないため、チェックへ移す。
    requestFocus(() =>
      submitButtonRef.current?.disabled
        ? agreementRef.current
        : submitButtonRef.current,
    );
  };

  return (
    <ModalShell
      labelledBy="folder-move-title"
      onClose={onClose}
      isBusy={isSubmitting}
      initialFocusSelectors={['[data-cancel]']}
      className={STATIC_MODAL_OVERLAY_CLASS}
    >
      <div className="max-h-full w-full max-w-lg overflow-y-auto rounded-2xl border border-neutral-800 bg-neutral-900 p-6 shadow-2xl">
        <div className="flex items-center justify-between border-b border-neutral-800 pb-4">
          <h2
            id="folder-move-title"
            className="text-lg font-bold text-neutral-100"
          >
            「{folder.title}」を移動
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
          {folders === null && loadError === null && (
            <p role="status" className="text-sm text-neutral-400">
              フォルダの一覧を読み込んでいます。
            </p>
          )}
          {loadError !== null && (
            <p role="alert" className="text-sm text-danger">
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
          {folders !== null && moving === undefined && (
            <p role="alert" className="text-sm text-danger">
              移すフォルダが、自分のフォルダの一覧に見つかりません。
            </p>
          )}

          {folders !== null && moving !== undefined && (
            <>
              <div>
                <label
                  htmlFor="folder-move-parent"
                  className="block text-xs font-semibold text-neutral-300"
                >
                  移動先の親のフォルダ
                </label>
                <select
                  id="folder-move-parent"
                  value={newParentId ?? ''}
                  onChange={(event) =>
                    handleChooseParent(event.target.value || null)
                  }
                  disabled={isSubmitting}
                  className={FOLDER_FORM_INPUT_CLASS}
                >
                  <option value="">
                    最上位 (親なし){currentParentId === null ? ' (今の親)' : ''}
                  </option>
                  {options.map((option) => (
                    <option
                      key={option.id}
                      value={option.id}
                      disabled={option.disabled}
                    >
                      {INDENT.repeat(option.depth)}
                      {option.title}
                      {option.isCurrent ? ' (今の親)' : ''}
                      {option.reason
                        ? ` (${describeParentOptionReason(option.reason)})`
                        : ''}
                    </option>
                  ))}
                </select>
              </div>

              {description && serverLoosenedCount === null && (
                <div
                  role={description.tone === 'error' ? 'alert' : 'status'}
                  className={`rounded-lg border px-3 py-2 text-xs ${TONE_CLASSES[description.tone]}`}
                >
                  {description.message}
                </div>
              )}

              {serverLoosenedCount !== null && (
                <div
                  role="alert"
                  className={`rounded-lg border px-3 py-2 text-xs ${TONE_CLASSES.warning}`}
                >
                  移動すると、{serverLoosenedCount}{' '}
                  件のフォルダの公開範囲が緩むか、閲覧に要るパスコードが変わります。内容を確認してから、もう一度実行してください。
                </div>
              )}

              {requiresConfirm && (
                <label
                  className={`flex cursor-pointer items-center gap-2 text-sm text-fg ${TOUCH_TARGET_CLASS}`}
                >
                  <input
                    ref={agreementRef}
                    type="checkbox"
                    checked={isConfirmed}
                    onChange={(event) => setIsConfirmed(event.target.checked)}
                    disabled={isSubmitting}
                  />
                  <span>影響を確認しました</span>
                </label>
              )}
            </>
          )}

          {submitError && (
            <p role="alert" className="text-xs text-danger">
              {submitError}
            </p>
          )}

          <div className="flex justify-end gap-2 border-t border-neutral-800 pt-4">
            <button
              type="button"
              data-cancel
              onClick={onClose}
              disabled={isSubmitting}
              className={FOLDER_FORM_SECONDARY_BUTTON_CLASS}
            >
              キャンセル
            </button>
            <button
              ref={submitButtonRef}
              type="submit"
              disabled={!canSubmit}
              className={FOLDER_FORM_PRIMARY_BUTTON_CLASS}
            >
              {isSubmitting ? '移動しています。' : '移動'}
            </button>
          </div>
        </form>
      </div>
    </ModalShell>
  );
};
