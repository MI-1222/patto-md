import {
  useState,
  useEffect,
  useRef,
  type FC,
  type FormEvent,
  type MouseEvent,
  type SyntheticEvent,
} from 'react';
import {
  ABUSE_REPORT_REASONS,
  ABUSE_REPORT_REASON_LABELS,
  MAX_ABUSE_REPORT_DETAILS_LENGTH,
  type AbuseReportReason,
} from '@patto-md/shared';
import { FlagIcon, CheckIcon } from '../svg/ActionIcons';
import { TurnstileWidget } from '../turnstile/TurnstileWidget';
import { useTurnstileToken } from '../turnstile/useTurnstileToken';
import { reportDocument } from '../../lib/api/client';
import {
  isDocumentReported,
  addReportedDocumentId,
} from '../../lib/storage/reports';
import { useResettableTimeout } from '../../lib/ui/useResettableTimeout';
import {
  REPORT_DETAILS_INPUT_ID,
  REPORT_MODAL_TITLE_ID,
} from '../../lib/ui/elementIds';

/** `ReportModal` コンポーネントのプロパティ定義。 */
export interface ReportModalProps {
  /** 通報対象のドキュメントID(`Slug`)。 */
  documentId: string;
}

/**
 * ドキュメント規約違反通報モーダルコンポーネント。
 *
 * 閲覧画面の最下部に控えめなトリガーボタンを常設し、
 * クリック時に理由選択・Turnstileボット検証付きのモーダルを展開する。
 * 通報完了後は `localStorage` に記録して同一ブラウザからの二重送信を防止する。
 */
export const ReportModal: FC<ReportModalProps> = ({ documentId }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [isReported, setIsReported] = useState(false);
  const [reason, setReason] = useState<AbuseReportReason>('spam');
  const [details, setDetails] = useState('');
  const {
    token: turnstileToken,
    widgetProps: turnstileProps,
    clear: clearTurnstileToken,
  } = useTurnstileToken();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  /** 通報モーダルを開くボタン。モーダルを閉じたときにフォーカスを戻す。 */
  const openButtonRef = useRef<HTMLButtonElement>(null);
  /** 通報済みの表示。通報の完了後は開くボタンが無くなるため、モーダルを閉じたときのフォーカスの戻り先にする。 */
  const reportedStatusRef = useRef<HTMLSpanElement>(null);
  /** 通報モーダルの `<dialog>` 要素。 */
  const dialogRef = useRef<HTMLDialogElement>(null);
  /** 押下を始めた対象が `<dialog>` 自身 (カードの外側) だったかどうか。 */
  const isPressStartedOnBackdropRef = useRef(false);
  /** 通報の完了後に、モーダルを自動で閉じるタイマー。 */
  const closeTimeout = useResettableTimeout();

  // マウント時に当ブラウザでの通報履歴を確認する。
  useEffect(() => {
    setIsReported(isDocumentReported(documentId));
  }, [documentId]);

  /**
   * モーダルを描画したら、`showModal()` で開く。
   *
   * モーダルとして開くため、最上位のレイヤーに出て、祖先の `overflow` や `backdrop-filter` の影響を受けない。
   * フォーカスの閉じ込め、背景の不活性化、Esc キーで閉じる処理はブラウザが行う。
   */
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!isOpen || !dialog) {
      return;
    }
    if (!dialog.open) {
      dialog.showModal();
    }
  }, [isOpen]);

  /**
   * モーダルの `close` イベントで、モーダルを描画から外し、開いたボタンへフォーカスを戻す。
   *
   * Esc キー、「キャンセル」、背景のクリック、送信後の自動クローズのどれで閉じても、この経路を通る。
   * 送信中は、`cancel` を取り消せないブラウザの操作 (Esc キーの連続した押下など) で閉じられても、開き直して結果を表示できるようにする。
   */
  const handleDialogClose = () => {
    if (isSubmitting) {
      dialogRef.current?.showModal();
      return;
    }
    setIsOpen(false);
    (openButtonRef.current ?? reportedStatusRef.current)?.focus();
  };

  /** 送信中の Esc キーによる `cancel` を取り消し、モーダルを開いたままにする。 */
  const handleDialogCancel = (event: SyntheticEvent<HTMLDialogElement>) => {
    if (isSubmitting) {
      event.preventDefault();
    }
  };

  /**
   * モーダルの背景のクリックで、モーダルを閉じる。
   *
   * `<dialog>` は画面全体を覆うため、対象が `<dialog>` 自身のクリックはカードの外側にあたる。
   * 送信中は閉じない。
   */
  const handleDialogClick = (event: MouseEvent<HTMLDialogElement>) => {
    const isBackdropClick =
      event.target === event.currentTarget &&
      isPressStartedOnBackdropRef.current;
    if (isBackdropClick && !isSubmitting) {
      event.currentTarget.close();
    }
  };

  /** 押下の開始位置を記録する。入力欄の文字選択のドラッグが背景の上で終わったときに、誤って閉じないための判定に使う。 */
  const handleDialogMouseDown = (event: MouseEvent<HTMLDialogElement>) => {
    isPressStartedOnBackdropRef.current = event.target === event.currentTarget;
  };

  // モーダルオープン時の状態リセット。
  const handleOpen = () => {
    if (isReported) {
      return;
    }
    setReason('spam');
    setDetails('');
    clearTurnstileToken();
    setErrorMessage(null);
    setSuccessMessage(null);
    setIsOpen(true);
  };

  const handleClose = () => {
    if (isSubmitting) {
      return;
    }
    dialogRef.current?.close();
  };

  // 通報フォーム送信処理。
  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();

    if (!turnstileToken) {
      setErrorMessage('ボット検証が完了していません。');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);

    try {
      const response = await reportDocument(
        documentId,
        {
          reason,
          details: details.trim().length > 0 ? details.trim() : undefined,
        },
        turnstileToken,
      );

      addReportedDocumentId(documentId);
      setIsReported(true);
      setSuccessMessage(response.message || '通報を受け付けました。');

      // 1.5秒後にモーダルを自動クローズ。
      closeTimeout.schedule(() => dialogRef.current?.close(), 1500);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : '通報の送信に失敗しました。';
      setErrorMessage(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="flex items-center justify-center pt-2">
      {isReported ? (
        <span
          ref={reportedStatusRef}
          tabIndex={-1}
          className="inline-flex items-center gap-1.5 text-xs text-neutral-500 focus:outline-none"
        >
          <CheckIcon className="size-3.5 text-neutral-400" />
          通報を受け付けました
        </span>
      ) : (
        <button
          ref={openButtonRef}
          type="button"
          onClick={handleOpen}
          className="group inline-flex items-center gap-1.5 text-xs text-neutral-500 transition-colors hover:text-neutral-300"
          title="このドキュメントの規約違反を通報する"
        >
          <FlagIcon className="size-3.5 text-neutral-500 transition-colors group-hover:text-neutral-300" />
          規約違反を通報
        </button>
      )}

      {/*
        閉じた `<dialog>` を隠すブラウザの既定の `display: none` を打ち消さないよう、`flex` は `open:flex` に限る。
        画面全体を覆うため、既定の幅と高さの上限、文字色 (`CanvasText`) も打ち消す。
        自身の背景で画面を覆うため、既定の `::backdrop` の半透明の黒は透明にし、重ねて暗くしない。
      */}
      {isOpen && (
        <dialog
          ref={dialogRef}
          aria-labelledby={REPORT_MODAL_TITLE_ID}
          onClose={handleDialogClose}
          onCancel={handleDialogCancel}
          onMouseDown={handleDialogMouseDown}
          onClick={handleDialogClick}
          className="fixed inset-0 z-50 size-full max-h-none max-w-none animate-fade-in items-center justify-center bg-neutral-950/80 p-4 text-inherit backdrop-blur-sm backdrop:bg-transparent open:flex"
        >
          <div className="w-full max-w-md rounded-xl border border-neutral-800 bg-neutral-900 p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between border-b border-neutral-800 pb-3">
              <div className="flex items-center gap-2">
                <FlagIcon className="size-5 text-amber-500" />
                <h2
                  id={REPORT_MODAL_TITLE_ID}
                  className="text-base font-semibold text-neutral-100"
                >
                  ドキュメントの通報
                </h2>
              </div>
              <button
                type="button"
                onClick={handleClose}
                disabled={isSubmitting}
                className="rounded p-1 text-neutral-400 transition-colors hover:bg-neutral-800 hover:text-neutral-200 disabled:opacity-50"
                aria-label="閉じる"
              >
                ✕
              </button>
            </div>

            {successMessage ? (
              <div className="py-6 text-center">
                <div className="mx-auto mb-3 flex size-12 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-400">
                  <CheckIcon className="size-6" />
                </div>
                <p className="text-sm font-medium text-neutral-200">
                  {successMessage}
                </p>
                <p className="mt-1 text-xs text-neutral-400">
                  ご協力ありがとうございました。
                </p>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                <p className="text-xs text-neutral-400">
                  利用規約に違反するコンテンツや不適切なドキュメントを発見された場合は通報してください。
                </p>

                <fieldset className="space-y-2">
                  <legend className="mb-2 block text-xs font-medium text-neutral-300">
                    通報の理由 <span className="text-rose-400">*</span>
                  </legend>
                  <div className="space-y-1.5 rounded-lg border border-neutral-800 bg-neutral-950/50 p-2.5">
                    {ABUSE_REPORT_REASONS.map((reasonKey) => (
                      <label
                        key={reasonKey}
                        className="flex cursor-pointer items-start gap-2.5 rounded p-1.5 text-xs text-neutral-200 transition-colors hover:bg-neutral-800/60"
                      >
                        <input
                          type="radio"
                          name="abuse-reason"
                          value={reasonKey}
                          checked={reason === reasonKey}
                          onChange={() => setReason(reasonKey)}
                          className="mt-0.5 text-blue-600 focus:ring-blue-500"
                        />
                        <span>{ABUSE_REPORT_REASON_LABELS[reasonKey]}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>

                <div>
                  <label
                    htmlFor={REPORT_DETAILS_INPUT_ID}
                    className="block text-xs font-medium text-neutral-300"
                  >
                    補足説明（任意）
                  </label>
                  <textarea
                    id={REPORT_DETAILS_INPUT_ID}
                    value={details}
                    onChange={(e) => setDetails(e.target.value)}
                    maxLength={MAX_ABUSE_REPORT_DETAILS_LENGTH}
                    rows={3}
                    placeholder="具体的な該当箇所や補足情報があれば入力してください。"
                    className="mt-1.5 w-full rounded-lg border border-neutral-800 bg-neutral-950 p-2.5 text-xs text-neutral-200 placeholder-neutral-500 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none"
                  />
                  <div className="mt-1 text-right text-[10px] text-neutral-500">
                    {details.length} / {MAX_ABUSE_REPORT_DETAILS_LENGTH}
                  </div>
                </div>

                <div className="flex justify-center">
                  {/* 検証の失敗では、保持しているトークンを捨てない。 */}
                  <TurnstileWidget
                    onSuccess={turnstileProps.onSuccess}
                    onExpire={turnstileProps.onExpire}
                    theme="dark"
                    size="flexible"
                  />
                </div>

                {errorMessage && (
                  <div
                    role="alert"
                    className="rounded border border-rose-900/50 bg-rose-950/40 p-2 text-xs text-rose-300"
                  >
                    {errorMessage}
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={handleClose}
                    disabled={isSubmitting}
                    className="rounded-lg border border-neutral-700 bg-neutral-800 px-3 py-1.5 text-xs text-neutral-300 transition-colors hover:bg-neutral-700 disabled:opacity-50"
                  >
                    キャンセル
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmitting || !turnstileToken}
                    className="rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {isSubmitting ? '送信中...' : '通報を送信'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </dialog>
      )}
    </div>
  );
};
