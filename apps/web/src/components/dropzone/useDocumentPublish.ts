import { useState, useCallback } from 'react';
import type {
  DocumentCommitResponse,
  DocumentVisibility,
  ExpirationPreset,
} from '@patto-md/shared';
import {
  executePublishPipeline,
  type PublishProgressInfo,
} from '../../lib/api/pipeline/publish';
import { ApiError } from '../../lib/api/client';
import { addMyDocumentId, saveDocumentTokens } from '../../lib/storage';
import { markPublished } from '../../lib/publish/publishedMarker';
import { useBeforeUnloadGuard } from '../../lib/ui/useBeforeUnloadGuard';
import type {
  MarkdownParseResult,
  ReconciliationResult,
} from '../../lib/markdown';
import type { ParsedFiles } from '../../lib/publish/types';
import { useLatest } from '../../lib/ui/useLatest';

/** アップロードおよびコミット処理の進行状態。 */
export type PublishStatus =
  | 'idle'
  | 'optimizing'
  | 'signing'
  | 'uploading'
  | 'committing'
  | 'completed'
  | 'error';

/**
 * ドキュメント公開処理のパラメータ定義。
 */
export interface PublishParams {
  /** ドロップおよび分類済みのファイル群。 */
  parsedFiles: ParsedFiles;
  /** 仮想ファイルマップの突合結果。 */
  reconciliation: ReconciliationResult | null;
  /** Markdown解析結果。 */
  parseResult: MarkdownParseResult | null;
  /** 原本となるMarkdownテキスト文字列。 */
  markdownContent: string;
  /** 選択された有効期限プリセット。 */
  expiration: ExpirationPreset;
  /** ドキュメント公開範囲。 */
  visibility?: DocumentVisibility;
  /** パスコード保護時の平文パスコード。 */
  passcode?: string;
  /** 未解決画像のリンク切れ公開を容認するかどうかの真偽値。 */
  allowIncompletePublish?: boolean;
  /** Cloudflare Turnstile ボット検証トークン。 */
  turnstileToken?: string;
  /** 投稿先のフォルダの ID。省くとフォルダに所属させない。 */
  folderId?: string;
  /** OGP 画像を付けてよいか。保護のフォルダへ投稿する場合は `false`。省くと `true`。 */
  ogpImageAllowed?: boolean;
  /** 文書に付けるタグ。省く、または空ならタグを付けない。 */
  tags?: readonly string[];
  /** 公開成功時のコールバック関数。指定時は自動遷移を行わずに呼び出す。 */
  onSuccess?: (response: DocumentCommitResponse) => void;
}

/**
 * `useDocumentPublish` フックの戻り値の型定義。
 */
export interface UseDocumentPublishReturn {
  /** 現在の進行状態。 */
  status: PublishStatus;
  /** ユーザー向けの進捗メッセージ。 */
  progressMessage: string;
  /** 進捗割合 (0〜100)。 */
  progressPercent: number;
  /** エラー発生時のメッセージ。 */
  errorMessage: string | null;
  /** 公開の操作を受け付けないか。公開の実行中と、成功してから遷移するまでの間は真。 */
  isPublishing: boolean;
  /** 発行されたパーマリンクURL。 */
  publishedUrl: string | null;
  /** 公開パイプラインを実行するハンドラー関数。 */
  publish: (params: PublishParams) => Promise<DocumentCommitResponse | null>;
  /** 状態をクリアしてアイドル状態へ戻すリセット関数。 */
  resetPublishState: () => void;
}

/**
 * Direct Uploadおよびドキュメントのコミット処理を統合管理するカスタムフック。
 *
 * 公開の要求の送信中と、選んだファイルを公開する前は、ページを離れるときに確認を出す。
 * ファイルと公開の設定はメモリにだけ持ち、移動すると失われるためである。
 *
 * @param options - 画面の状態。
 * @param options.hasSelectedFiles - 公開の対象のファイルを選んでいるか。省くと `false`。
 * @returns 公開状態および制御関数群。
 */
export function useDocumentPublish({
  hasSelectedFiles = false,
}: { hasSelectedFiles?: boolean } = {}): UseDocumentPublishReturn {
  const [status, setStatus] = useState<PublishStatus>('idle');
  const [progressMessage, setProgressMessage] = useState<string>('');
  const [progressPercent, setProgressPercent] = useState<number>(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [publishedUrl, setPublishedUrl] = useState<string | null>(null);

  /** 公開の要求を送っている途中か。 */
  const isSending =
    status === 'optimizing' ||
    status === 'signing' ||
    status === 'uploading' ||
    status === 'committing';
  // 成功の後も遷移を待つ間は操作を受け付けず、同じ文書を重ねて公開できないようにする。
  const isPublishing = isSending || status === 'completed';

  /** ページを離れるときに確認を出すか。公開の成功後は、遷移の前に偽にする。 */
  const shouldWarnOnLeaveRef = useLatest(
    isSending || (hasSelectedFiles && status !== 'completed'),
  );

  useBeforeUnloadGuard(() => shouldWarnOnLeaveRef.current);

  const resetPublishState = useCallback(() => {
    setStatus('idle');
    setProgressMessage('');
    setProgressPercent(0);
    setErrorMessage(null);
    setPublishedUrl(null);
  }, []);

  /**
   * ドキュメントの公開処理を実行する。
   *
   * R2への直接アップロードとD1コミットの完了後、発行された `editToken` と `modifyToken` を
   * `localStorage` へ退避し、パーマリンクへ遷移する。
   * 遷移先の URL には、編集トークンを含めない。
   *
   * @param params - 公開処理パラメータ。
   * @returns コミット結果レスポンス。失敗時は `null`。
   */
  const publish = useCallback(
    async (params: PublishParams): Promise<DocumentCommitResponse | null> => {
      const { onSuccess } = params;

      setErrorMessage(null);
      setStatus('signing');
      setProgressPercent(10);
      setProgressMessage('署名を発行中...');

      try {
        const commitResponse = await executePublishPipeline({
          ...params,
          onProgress: (progress: PublishProgressInfo) => {
            setStatus(progress.stage);
            setProgressPercent(progress.percent);
            setProgressMessage(progress.message);
          },
        });

        shouldWarnOnLeaveRef.current = false;
        setStatus('completed');
        setProgressPercent(100);
        setProgressMessage('文書の公開に成功。');

        saveDocumentTokens(commitResponse.id, {
          editToken: commitResponse.editToken,
          modifyToken: commitResponse.modifyToken,
        });
        addMyDocumentId(commitResponse.id);

        // 編集トークンは保存済みで、閲覧ページはそこから権限を読む。
        // URL に載せると、アドレスバーの共有でトークンが渡るため、含めない。
        setPublishedUrl(commitResponse.url);

        if (onSuccess) {
          onSuccess(commitResponse);
        } else if (typeof window !== 'undefined') {
          // 移動先の閲覧ページで、公開直後の案内を 1 回だけ出す。
          markPublished(commitResponse.id);
          window.location.href = commitResponse.url;
        }

        return commitResponse;
      } catch (error) {
        console.error('ドキュメント公開エラー:', error);
        const message =
          error instanceof ApiError
            ? error.message
            : error instanceof Error
              ? error.message
              : '予期せぬエラーが発生しました。';

        setErrorMessage(message);
        setStatus('error');
        return null;
      }
    },
    [],
  );

  return {
    status,
    progressMessage,
    progressPercent,
    errorMessage,
    isPublishing,
    publishedUrl,
    publish,
    resetPublishState,
  };
}
