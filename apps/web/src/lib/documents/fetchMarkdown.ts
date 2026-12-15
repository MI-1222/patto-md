import type { DownloadAttachment } from '../download/archivePlan';
import { fetchDocument, ProtectedDocumentError } from '../api';
import { getDocumentTokens } from '../storage';

/** 一覧から取得した文書の本文と添付。 */
export interface FetchedMarkdownDocument {
  /** Markdown の本文。 */
  content: string;
  /** 文書の添付。 */
  attachments: readonly DownloadAttachment[];
}

/**
 * 文書の Markdown 本文と添付を、一覧の操作 (コピー、ダウンロード) のために取得する。
 *
 * 保存しているトークン (編集用、更新用、パスコード照合済みの閲覧用) を順に付け、セッションの Cookie も付ける。
 * 失効したトークンで本文が伏せられた場合は、次のトークンで取得し直す。
 * パスコード保護の文書で、どれでも認可されず本文が伏せられたままの場合は、空の本文を返さず `null` を返す。
 *
 * @param documentId - 文書の ID。
 * @returns 本文と添付。パスコードが必要で取得できなかった場合は `null`。
 * @throws 保護以外の理由 (通信の失敗など) で取得できなかった場合。
 */
export async function fetchMarkdownDocument(
  documentId: string,
): Promise<FetchedMarkdownDocument | null> {
  const tokens = getDocumentTokens(documentId);
  const storedTokens = [
    tokens?.editToken,
    tokens?.modifyToken,
    tokens?.viewToken,
  ].filter((token): token is string => Boolean(token));
  // トークンが無い場合も、セッションの Cookie による所有者の認可を試す。
  const candidates: (string | null)[] =
    storedTokens.length > 0 ? storedTokens : [null];

  for (const token of candidates) {
    try {
      const result = await fetchDocument(documentId, undefined, undefined, {
        token,
        includeCredentials: true,
      });
      return {
        content: result.document.content,
        attachments: result.document.attachments ?? [],
      };
    } catch (error) {
      if (!(error instanceof ProtectedDocumentError)) {
        throw error;
      }
    }
  }
  return null;
}
