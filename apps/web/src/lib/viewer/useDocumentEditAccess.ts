import { useEffect, useState } from 'react';
import { fetchCurrentUser, fetchDocumentOwnership } from '../api/client';
import {
  consumeTokenFromUrlHash,
  getDocumentTokenRole,
  getDocumentTokens,
} from '../storage';

/** 文書の編集の権限の判定結果。 */
export interface DocumentEditAccess {
  /** 判定が済んだか。済むまでは、権限が必要な操作を出さない。 */
  isResolved: boolean;
  /** 文書の `edit` の権限を持つか。`edit` トークンを持つか、ログイン中の所有者。 */
  canEdit: boolean;
  /** 保持している `edit` トークン。持たないログイン中の所有者は `null`。 */
  editToken: string | null;
}

/**
 * 文書の編集の権限 (`edit` トークン、またはログイン中の所有者) を判定する。
 *
 * URL のハッシュのトークンは、取り込みが済んでいない場合に備えて、ここでも取り込む。
 * 保持するトークンで判定でき、ログインの確認や所有者の照会に失敗した場合は、権限を与えない。
 *
 * @param documentId - 文書の ID。
 * @returns 判定結果。
 */
export function useDocumentEditAccess(documentId: string): DocumentEditAccess {
  const [access, setAccess] = useState<DocumentEditAccess>({
    isResolved: false,
    canEdit: false,
    editToken: null,
  });

  useEffect(() => {
    consumeTokenFromUrlHash(documentId);
    if (getDocumentTokenRole(documentId) === 'edit') {
      setAccess({
        isResolved: true,
        canEdit: true,
        editToken: getDocumentTokens(documentId)?.editToken ?? null,
      });
      return;
    }

    let isCancelled = false;
    void (async () => {
      let isOwner = false;
      try {
        const user = await fetchCurrentUser();
        if (user) {
          isOwner = await fetchDocumentOwnership(documentId);
        }
      } catch (error) {
        console.warn('ログイン状態または所有者の確認に失敗。', error);
      }
      if (!isCancelled) {
        setAccess({ isResolved: true, canEdit: isOwner, editToken: null });
      }
    })();
    return () => {
      isCancelled = true;
    };
  }, [documentId]);

  return access;
}
