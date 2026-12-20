import { useEffect, useMemo, useState, type FC, type FormEvent } from 'react';
import type { FolderListItem } from '@patto-md/shared';
import {
  FolderConfirmRequiredError,
  fetchOwnedFolders,
  moveFolder,
} from '../../../lib/api/folderAdmin';
import {
  buildParentOptions,
  describeMovePlan,
  describeParentOptionReason,
  planMove,
  type MovePlanDescription,
} from '../../../lib/folders/folderManage';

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
  info: 'border-sky-800 bg-sky-950/40 text-sky-200',
  warning: 'border-amber-700 bg-amber-950/40 text-amber-200',
  error: 'border-red-800 bg-red-950/40 text-red-200',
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
  const [folders, setFolders] = useState<FolderListItem[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  /** 選んだ移動先。まだ選んでいない間は `undefined` で、今の親を使う。 */
  const [chosenParentId, setChosenParentId] = useState<
    string | null | undefined
  >(undefined);
  const [isConfirmed, setIsConfirmed] = useState(false);
  /** 計算では確認が要らないと見たのに、API が確認を求めたときの、確認が要るフォルダの数。 */
  const [serverLoosenedCount, setServerLoosenedCount] = useState<number | null>(
    null,
  );
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoadError(null);
    fetchOwnedFolders(apiBaseUrl)
      .then((items) => {
        if (!cancelled) setFolders(items);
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
  }, [apiBaseUrl, loadAttempt]);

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
    setSubmitError(null);
    setIsSubmitting(true);
    try {
      await moveFolder(
        folder.slug,
        requiresConfirm
          ? { parentId: newParentId, confirm: true }
          : { parentId: newParentId },
        apiBaseUrl,
      );
    } catch (error) {
      if (error instanceof FolderConfirmRequiredError) {
        setServerLoosenedCount(error.loosenedCount);
        setIsConfirmed(false);
      } else {
        setSubmitError(
          error instanceof Error && error.message
            ? error.message
            : 'フォルダの移動に失敗しました。',
        );
        // 競合や移動先の削除で失敗した可能性があるため、最新の一覧に取り直す。
        setLoadAttempt((count) => count + 1);
      }
      setIsSubmitting(false);
      return;
    }
    onMoved();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="folder-move-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isSubmitting) onClose();
      }}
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
            className="text-neutral-400 hover:text-neutral-200 disabled:opacity-50"
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="mt-5 space-y-5">
          {folders === null && loadError === null && (
            <p role="status" className="text-sm text-neutral-400">
              フォルダの一覧を読み込んでいます。
            </p>
          )}
          {loadError !== null && (
            <p role="alert" className="text-sm text-red-400">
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
          {folders !== null && moving === undefined && (
            <p role="alert" className="text-sm text-red-400">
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
                  className="mt-1.5 w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm text-neutral-100 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none"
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
                <label className="flex cursor-pointer items-start gap-2 text-sm text-neutral-200">
                  <input
                    type="checkbox"
                    checked={isConfirmed}
                    onChange={(event) => setIsConfirmed(event.target.checked)}
                    disabled={isSubmitting}
                    className="mt-1"
                  />
                  <span>影響を確認しました</span>
                </label>
              )}
            </>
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
              disabled={!canSubmit}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
            >
              {isSubmitting ? '移動しています。' : '移動'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
