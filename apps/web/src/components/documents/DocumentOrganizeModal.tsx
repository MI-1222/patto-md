import { useCallback, useEffect, useRef, useState, type FC } from 'react';
import type { DocumentOrganizeResponse } from '@patto-md/shared';
import { getApiBaseUrl } from '../../lib/api/client';
import { organizeDocument } from '../../lib/api/documentAdmin';
import { KEEP_FOLDER_VALUE, planOrganize } from '../../lib/publish/destination';
import { PublishDestinationFields } from '../destination/PublishDestinationFields';
import { usePublishDestination } from '../destination/usePublishDestination';
import { useModalFocus } from '../../lib/ui/modalFocus';

/** 整理の対象の文書。 */
export interface OrganizeTargetDocument {
  /** 文書の ID。 */
  id: string;
  /** 文書の題名。 */
  title: string;
  /**
   * 今の所属先。所属しないときは `null`。
   * 限定公開やパスコード保護のフォルダは応答から省かれるため、分からないときは `undefined`。
   */
  folder?: { id: string; slug: string; title: string } | null;
  /**
   * 今のタグ。タグは全体を置き換えて保存するため、必ず現在の内容を渡す。
   * 文書を差し替えるときは、この部品を作り直すこと (最初の値だけを入力欄に使う)。
   */
  tags: readonly string[];
}

/** 文書の整理モーダルの `props` 定義。 */
export interface DocumentOrganizeModalProps {
  /** 整理する文書。 */
  document: OrganizeTargetDocument;
  /** 文書の `edit` トークン。持たないログイン中の所有者は `null` とし、セッションで認可させる。 */
  token: string | null;
  /** ログインしているか。自分のフォルダを選択肢に出すかを決める。 */
  isSignedIn: boolean | null;
  /** 接続先 API のベース URL。省略した場合は既定の接続先を使う。 */
  apiBaseUrl?: string;
  /** モーダルを閉じる。 */
  onClose: () => void;
  /** 整理できたときに呼ぶ。整理した後は送信中の状態を保つため、呼び出し側がモーダルを閉じること。 */
  onOrganized: (result: DocumentOrganizeResponse) => void;
}

/**
 * 文書の所属先のフォルダとタグを付け替えるモーダル。
 *
 * - 投稿の画面と同じ入力欄を使う。フォルダの既定は「今のまま」で、変えた項目だけを API に送る。
 * - 変更が無いときと、入力に誤りがあるときは、保存できない。
 * - 今の所属先が分からない (限定公開やパスコード保護のフォルダ) ときも、移す先を選べる。
 */
export const DocumentOrganizeModal: FC<DocumentOrganizeModalProps> = ({
  document: target,
  token,
  isSignedIn,
  apiBaseUrl = getApiBaseUrl(),
  onClose,
  onOrganized,
}) => {
  const currentTags = target.tags;
  const currentFolder = target.folder;

  const destination = usePublishDestination(isSignedIn, apiBaseUrl, {
    readQuery: false,
    initialFolderId: KEEP_FOLDER_VALUE,
    initialTagsText: currentTags.join(' '),
  });
  const [submitError, setSubmitError] = useState<string | null>(null);
  /** モーダルの外枠 (背景を含む)。背景の不活性化と Tab キーの巡回の基準にする。 */
  const rootRef = useRef<HTMLDivElement>(null);
  /** モーダルのカード。開いたときにフォーカスを移す先を探す。 */
  const dialogRef = useRef<HTMLDivElement>(null);
  /** 背景の上で押し始めたか。カードの中から外へドラッグして離したときに、閉じないようにする。 */
  const isBackdropPressedRef = useRef(false);

  // 開いている間は Tab キーの移動と背景を閉じ込め、閉じたら、開く前の要素へフォーカスを戻す。
  useModalFocus(rootRef);

  // 開いたら、モーダルの中へフォーカスを移す。
  useEffect(() => {
    const first =
      dialogRef.current?.querySelector<HTMLElement>('select, input') ??
      dialogRef.current?.querySelector<HTMLElement>('button');
    first?.focus();
  }, []);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // 入力を直したら、直前の失敗の表示は消す。
  const { selectedFolderId, tagsText } = destination;
  useEffect(() => {
    setSubmitError(null);
  }, [selectedFolderId, tagsText]);

  const plan = planOrganize({
    selectedFolderId: destination.selectedFolderId,
    currentFolderId:
      currentFolder === undefined ? undefined : (currentFolder?.id ?? null),
    currentTags,
    nextTags: destination.tags,
  });
  const canSubmit =
    plan.request !== null && destination.isValid && !isSubmitting;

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

  const handleSubmit = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      if (!canSubmit || plan.request === null) return;
      setSubmitError(null);
      setIsSubmitting(true);
      let result: DocumentOrganizeResponse;
      try {
        result = await organizeDocument(
          target.id,
          plan.request,
          token,
          apiBaseUrl,
        );
      } catch (error) {
        setSubmitError(
          error instanceof Error && error.message
            ? error.message
            : '文書の整理に失敗しました。',
        );
        setIsSubmitting(false);
        return;
      }
      // 整理した後は送信中の状態を保つ。呼び出し側の失敗を、保存の失敗と取り違えないよう、`try` の外で呼ぶ。
      onOrganized(result);
    },
    [canSubmit, plan.request, target.id, token, apiBaseUrl, onOrganized],
  );

  const keepLabel = currentFolder
    ? `今のまま (${currentFolder.title})`
    : currentFolder === null
      ? '今のまま (フォルダに入っていません)'
      : '今のまま';

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="document-organize-title"
      tabIndex={-1}
      className="fixed inset-0 z-50 flex animate-fade-in items-center justify-center bg-black/60 p-4 backdrop-blur-sm focus:outline-none"
      onMouseDown={(event) => {
        isBackdropPressedRef.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        if (
          event.target === event.currentTarget &&
          isBackdropPressedRef.current &&
          !isSubmitting
        ) {
          onClose();
        }
        isBackdropPressedRef.current = false;
      }}
    >
      <div
        ref={dialogRef}
        className="max-h-full w-full max-w-lg overflow-y-auto rounded-2xl border border-neutral-800 bg-neutral-900 p-6 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-neutral-800 pb-4">
          <h2
            id="document-organize-title"
            className="text-lg font-bold text-neutral-100"
          >
            「{target.title}」を整理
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

        <form onSubmit={handleSubmit} noValidate className="mt-5 space-y-4">
          <PublishDestinationFields
            destination={destination}
            isSignedIn={isSignedIn}
            disabled={isSubmitting}
            legend="フォルダとタグ"
            noneLabel="フォルダから外す"
            leadingOptions={[{ value: KEEP_FOLDER_VALUE, label: keepLabel }]}
            apiBaseUrl={apiBaseUrl}
          />

          {plan.request === null && destination.isValid && (
            <p className="text-xs text-neutral-500">変更はありません。</p>
          )}
          {submitError !== null && (
            <p role="alert" className="text-sm text-red-400">
              {submitError}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="rounded-lg border border-neutral-700 px-4 py-2 text-sm text-neutral-300 hover:bg-neutral-800 disabled:opacity-50"
            >
              キャンセル
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isSubmitting ? '保存しています...' : '保存'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
