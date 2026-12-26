import { useState, useEffect, useRef, type FC, type FormEvent } from 'react';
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
import { useSubmitAction } from '../../lib/ui/useSubmitAction';
import { useNativeDialog } from '../../lib/ui/useNativeDialog';
import { useFocusRequest } from '../../lib/ui/useFocusRequest';
import { CloseSvg } from '../svg';
import { Button } from '../ui/Button';
import { TEXT_INPUT_CLASS, TOUCH_TARGET_CLASS } from '../ui/classes';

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
    failed: isTurnstileFailed,
    needsInteraction,
    widgetProps: turnstileProps,
    take: takeTurnstileToken,
    clear: clearTurnstileToken,
  } = useTurnstileToken();
  const {
    isSubmitting,
    error: errorMessage,
    setError: setErrorMessage,
    run,
    finish,
  } = useSubmitAction('通報の送信に失敗しました。');
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  /** 通報モーダルを開くボタン。モーダルを閉じたときにフォーカスを戻す。 */
  const openButtonRef = useRef<HTMLButtonElement>(null);
  /** 通報済みの表示。通報の完了後は開くボタンが無くなるため、モーダルを閉じたときのフォーカスの戻り先にする。 */
  const reportedStatusRef = useRef<HTMLSpanElement>(null);
  const { dialogRef, dialogProps } = useNativeDialog(isOpen, isSubmitting);
  /** 失敗の理由。送信に失敗した後のフォーカスの移動先にする。 */
  const errorRef = useRef<HTMLDivElement>(null);
  /** 受け付けた旨の表示。送信に成功した後のフォーカスの移動先にする。 */
  const successRef = useRef<HTMLDivElement>(null);
  const requestFocus = useFocusRequest();
  /** 通報の完了後に、モーダルを自動で閉じるタイマー。 */
  const closeTimeout = useResettableTimeout();

  // マウント時に当ブラウザでの通報履歴を確認する。
  useEffect(() => {
    setIsReported(isDocumentReported(documentId));
  }, [documentId]);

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

  // モーダルオープン時の状態リセット。
  const handleOpen = () => {
    if (isReported) {
      return;
    }
    setReason('spam');
    setDetails('');
    clearTurnstileToken();
    // 前に開いたときの、検証の失敗と操作待ちの状態を持ち越さない。
    turnstileProps.onRetry();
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

    // トークンは 1 回しか使えないため、失敗して送り直す場合に備えて、検証もやり直す。
    const token = takeTurnstileToken();
    if (!token) {
      setErrorMessage('ボット検証が完了していません。');
      return;
    }

    const outcome = await run(() =>
      reportDocument(
        documentId,
        {
          reason,
          details: details.trim().length > 0 ? details.trim() : undefined,
        },
        token,
      ),
    );
    if (!outcome) {
      requestFocus(() => errorRef.current);
      return;
    }

    addReportedDocumentId(documentId);
    setIsReported(true);
    setSuccessMessage(outcome.value.message || '通報を受け付けました。');
    finish();
    requestFocus(() => successRef.current);

    // 1.5秒後にモーダルを自動クローズ。
    closeTimeout.schedule(() => dialogRef.current?.close(), 1500);
  };

  /**
   * 送信できない理由のうち、検証中と操作待ちの案内。
   * 失敗の理由と再試行は、検証の欄が送信のボタンのすぐ上に出すため、ここでは重ねない。
   */
  const botCheckMessage =
    turnstileToken || isTurnstileFailed || isSubmitting
      ? null
      : needsInteraction
        ? '上の欄で、ボット検証を完了してください。'
        : 'ボット検証を行っています...';

  return (
    <div className="flex items-center justify-center pt-2">
      {isReported ? (
        <span
          ref={reportedStatusRef}
          tabIndex={-1}
          className="inline-flex items-center gap-1.5 text-xs text-fg-subtle focus:outline-none"
        >
          <CheckIcon className="size-3.5 text-fg-muted" />
          通報を受け付けました
        </span>
      ) : (
        <button
          ref={openButtonRef}
          type="button"
          onClick={handleOpen}
          className={`inline-flex items-center gap-1.5 rounded-control text-xs text-fg-subtle outline-focus transition-colors hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 ${TOUCH_TARGET_CLASS}`}
          title="この文書の規約違反を通報する"
        >
          <FlagIcon className="size-3.5" />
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
          {...dialogProps}
          aria-labelledby={REPORT_MODAL_TITLE_ID}
          onClose={handleDialogClose}
          className="fixed inset-0 z-50 size-full max-h-none max-w-none animate-fade-in items-center justify-center bg-black/60 p-4 text-inherit backdrop-blur-sm backdrop:bg-transparent open:flex"
        >
          <div className="max-h-full w-full max-w-md overflow-y-auto rounded-surface border border-line bg-surface p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between border-b border-line pb-3">
              <div className="flex items-center gap-2">
                <FlagIcon className="size-5 text-fg-muted" />
                <h2
                  id={REPORT_MODAL_TITLE_ID}
                  className="text-base font-semibold text-heading"
                >
                  文書の通報
                </h2>
              </div>
              <button
                type="button"
                onClick={handleClose}
                disabled={isSubmitting}
                className="inline-flex size-8 items-center justify-center rounded-control text-fg-muted outline-focus transition-colors hover:bg-surface-strong hover:text-heading focus-visible:outline-2 disabled:opacity-50 max-sm:size-11 pointer-coarse:size-11"
                aria-label="閉じる"
              >
                <CloseSvg />
              </button>
            </div>

            {successMessage ? (
              <div
                ref={successRef}
                tabIndex={-1}
                className="py-6 text-center outline-none"
              >
                <div className="mx-auto mb-3 flex size-12 items-center justify-center rounded-full bg-success/10 text-success">
                  <CheckIcon className="size-6" />
                </div>
                <p className="text-sm font-medium text-fg">{successMessage}</p>
                <p className="mt-1 text-xs text-fg-muted">
                  ご協力ありがとうございました。
                </p>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                <p className="text-xs text-fg-muted">
                  利用規約に違反するコンテンツや不適切な文書を発見された場合は通報してください。
                </p>

                <fieldset className="space-y-2">
                  <legend className="mb-2 block text-xs font-medium text-fg">
                    通報の理由 <span className="text-danger">*</span>
                  </legend>
                  <div className="space-y-1.5 rounded-surface border border-line p-2.5 max-sm:space-y-0 pointer-coarse:space-y-0">
                    {ABUSE_REPORT_REASONS.map((reasonKey) => (
                      <label
                        key={reasonKey}
                        className={`flex cursor-pointer items-center gap-2.5 rounded-control p-1.5 text-xs text-fg transition-colors hover:bg-surface-strong ${TOUCH_TARGET_CLASS}`}
                      >
                        <input
                          type="radio"
                          name="abuse-reason"
                          value={reasonKey}
                          checked={reason === reasonKey}
                          onChange={() => setReason(reasonKey)}
                          className="accent-primary outline-focus focus-visible:outline-2 focus-visible:outline-offset-2"
                        />
                        <span>{ABUSE_REPORT_REASON_LABELS[reasonKey]}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>

                <div>
                  <label
                    htmlFor={REPORT_DETAILS_INPUT_ID}
                    className="block text-xs font-medium text-fg"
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
                    className={`mt-1.5 ${TEXT_INPUT_CLASS}`}
                  />
                  <div className="mt-1 text-right text-xs text-fg-subtle">
                    {details.length} / {MAX_ABUSE_REPORT_DETAILS_LENGTH}
                  </div>
                </div>

                <div className="flex justify-center">
                  <TurnstileWidget
                    {...turnstileProps}
                    theme="dark"
                    size="flexible"
                  />
                </div>

                {errorMessage && (
                  <div
                    ref={errorRef}
                    role="alert"
                    tabIndex={-1}
                    className="rounded-control border border-danger/40 bg-danger/10 p-2 text-xs text-danger outline-none"
                  >
                    {errorMessage}
                  </div>
                )}

                <div className="space-y-2">
                  <p role="status" className="text-right text-xs text-fg-muted">
                    {botCheckMessage}
                  </p>
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <Button
                      variant="secondary"
                      onClick={handleClose}
                      disabled={isSubmitting}
                    >
                      キャンセル
                    </Button>
                    <Button
                      variant="primary"
                      type="submit"
                      disabled={isSubmitting || !turnstileToken}
                    >
                      {isSubmitting ? '送信中...' : '通報を送信'}
                    </Button>
                  </div>
                </div>
              </form>
            )}
          </div>
        </dialog>
      )}
    </div>
  );
};
