/**
 * このブラウザの未保存の文書を、アカウントにまとめて保存する処理。
 *
 * @module
 */

import { useState } from 'react';
import type { DocumentListItem } from '@patto-md/shared';
import { claimDocument } from '../../lib/api/client';
import { getDocumentTokens } from '../../lib/storage';

/** 保存の結果の案内。 */
export interface ClaimNotice {
  /** 案内の種類。 */
  type: 'success' | 'error';
  /** 案内の文言。 */
  message: string;
}

/** `useBatchClaim` の引数。 */
export interface UseBatchClaimOptions {
  /** ログインしているか。 */
  isSignedIn: boolean;
  /** 未保存の文書。 */
  documents: DocumentListItem[];
  /** API のベース URL。 */
  apiBaseUrl?: string;
  /** 1 件以上を保存できたときに呼ぶ。 */
  onClaimed: () => void;
}

/**
 * 未保存の文書を、1 件ずつアカウントに保存する。
 *
 * @param options - 対象の文書と、完了の通知。
 * @returns 処理中か、結果の案内、操作。
 */
export function useBatchClaim({
  isSignedIn,
  documents,
  apiBaseUrl,
  onClaimed,
}: UseBatchClaimOptions) {
  const [isClaiming, setIsClaiming] = useState<boolean>(false);
  const [notice, setNotice] = useState<ClaimNotice | null>(null);

  /**
   * 編集トークンを持つ文書を保存し、結果を知らせる。
   *
   * @returns 案内の種類。1 件以上を保存できれば `success`。始めなかった場合は `null`。
   */
  const claimAll = async (): Promise<ClaimNotice['type'] | null> => {
    if (!isSignedIn || documents.length === 0 || isClaiming) {
      return null;
    }

    setIsClaiming(true);
    setNotice(null);

    let successCount = 0;
    let failCount = 0;

    for (const doc of documents) {
      const editToken = getDocumentTokens(doc.id)?.editToken;
      if (!editToken) {
        failCount += 1;
        continue;
      }

      try {
        await claimDocument(doc.id, editToken, apiBaseUrl);
        successCount += 1;
      } catch (error) {
        console.error(`ドキュメント ${doc.id} の統合に失敗。`, error);
        failCount += 1;
      }
    }

    setIsClaiming(false);

    if (successCount > 0) {
      setNotice({
        type: 'success',
        message: `${successCount}件の文書をアカウントに保存しました。${
          failCount > 0 ? `(${failCount}件は保存に失敗)` : ''
        }`,
      });
      onClaimed();
      return 'success';
    }
    setNotice({
      type: 'error',
      message: '文書のアカウント保存に失敗しました。',
    });
    return 'error';
  };

  /** 案内を閉じる。 */
  const dismissNotice = () => setNotice(null);

  return {
    /** 保存の処理中か。 */
    isClaiming,
    /** 保存の結果の案内。無ければ `null`。 */
    notice,
    claimAll,
    dismissNotice,
  };
}
