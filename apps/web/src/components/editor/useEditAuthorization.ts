/**
 * 編集画面の認可と、保護文書の本文の取得。
 *
 * @module
 */

import { useCallback, useEffect, useReducer, useState } from 'react';
import type { DocumentResponse } from '@patto-md/shared';
import { fetchDocument } from '../../lib/api';
import {
  editAuthorizationReducer,
  INITIAL_EDIT_AUTHORIZATION,
  type EditAuthorizationNotice,
  type EditAuthorizationPhase,
} from '../../lib/editor/editAuthorizationState';
import { checkDocumentOwnership } from '../../lib/session/checkDocumentOwnership';
import {
  consumeTokenFromUrlHash,
  discardCapabilityTokens,
  getDocumentTokens,
  hasModifyPermission,
} from '../../lib/storage';

/** `useEditAuthorization` の引数。 */
export interface UseEditAuthorizationOptions {
  /** 編集する文書の ID。 */
  documentId: string;
  /** API のベース URL。 */
  apiBaseUrl?: string;
  /** 文書の本文と添付が伏せられたままか。編集を許可していれば、認可のうえで取得し直す。 */
  isMasked: boolean;
  /** 伏せられていた本文と添付を取得できたときに呼ぶ。描画をまたいで同じ関数を渡す。 */
  onUnlocked: (document: DocumentResponse) => void;
  /** 無効なトークンを破棄した後に、所有者として編集を再開したときに呼ぶ。描画をまたいで同じ関数を渡す。 */
  onSessionTakeover: () => void;
}

/** `useEditAuthorization` の戻り値。 */
export interface EditAuthorization {
  /** 認可の段階。 */
  phase: EditAuthorizationPhase;
  /** 手動入力の画面で示す案内の種類。 */
  notice: EditAuthorizationNotice | null;
  /** 保護文書の本文の取得に失敗した場合のメッセージ。 */
  loadError: string | null;
  /** 手動入力のトークンを保存した後に呼び、編集を許可する。 */
  acceptManualToken: () => void;
  /**
   * API が認可を拒否した場合に呼び、手動入力の画面へ戻す。
   * トークンを付けた要求だった場合は、保存済みのトークンを破棄して、所有者を照会し直す。
   */
  rejectAuthorization: (sentToken: boolean) => void;
}

/**
 * 編集の権限を決め、保護文書の本文を取得する。
 *
 * 保持しているトークンがあれば、それで許可する。
 * 無ければ、API にログイン中のアカウントが所有者かを問い合わせ、所有者であれば許可する。
 * 照会が通信の失敗や 5xx に終わった場合は、所有者でないとは扱わず、確認に失敗した旨を案内する。
 *
 * @param options - 対象の文書と、結果を受け取る関数。
 * @returns 認可の状態と、状態を進める操作。
 */
export function useEditAuthorization({
  documentId,
  apiBaseUrl,
  isMasked,
  onUnlocked,
  onSessionTakeover,
}: UseEditAuthorizationOptions): EditAuthorization {
  const [{ phase, notice, recheckCount }, dispatch] = useReducer(
    editAuthorizationReducer,
    INITIAL_EDIT_AUTHORIZATION,
  );
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    consumeTokenFromUrlHash(documentId);
    if (hasModifyPermission(documentId)) {
      dispatch('tokenFound');
      return;
    }

    // 破棄の後の照会のやり直しでは、結果が出るまでトークンの入力画面を見せない。入力の途中で編集画面に切り替わるのを防ぐ。
    if (recheckCount > 0) {
      dispatch('recheckStarted');
    }

    let isCancelled = false;
    void (async () => {
      const ownership = await checkDocumentOwnership(documentId, apiBaseUrl);
      if (isCancelled) {
        return;
      }
      if (ownership.status === 'owner') {
        dispatch('ownerConfirmed');
        if (recheckCount > 0) {
          onSessionTakeover();
        }
      } else if (ownership.status === 'failed') {
        console.error('所有者の照会エラー:', ownership.error);
        dispatch('ownerCheckFailed');
      } else {
        dispatch('ownerDenied');
      }
    })();

    return () => {
      isCancelled = true;
    };
  }, [documentId, apiBaseUrl, recheckCount, onSessionTakeover]);

  const rejectAuthorization = useCallback(
    (sentToken: boolean) => {
      if (sentToken) {
        // 無効なトークンを残すと復旧できないため、破棄して入力し直せるようにする。
        discardCapabilityTokens(documentId);
        dispatch('tokenRejected');
      } else {
        dispatch('sessionRejected');
      }
    },
    [documentId],
  );

  const acceptManualToken = useCallback(() => {
    dispatch('manualTokenAccepted');
  }, []);

  const isGranted = phase === 'grantedByToken' || phase === 'grantedBySession';
  const isSessionOwner = phase === 'grantedBySession';

  /**
   * 本文と添付が伏せられた保護文書を、認可のうえで再取得する。
   * 再取得が済むまで編集画面は表示されないため、空の本文と添付なしで保存されることはない。
   */
  useEffect(() => {
    if (!isGranted || !isMasked) {
      return;
    }

    const tokens = getDocumentTokens(documentId);
    const token = tokens?.editToken || tokens?.modifyToken;
    if (!token && !isSessionOwner) {
      return;
    }

    let isCancelled = false;
    void (async () => {
      try {
        // 閲覧用の Cookie で認可されると無効なトークンを見逃すため、トークンがある場合はトークンだけで取得する。
        // トークンを持たない所有者は、セッションの Cookie で認可させる。
        const { document: unlocked } = await fetchDocument(
          documentId,
          apiBaseUrl,
          undefined,
          token
            ? { token, omitCredentials: true, allowMasked: true }
            : { includeCredentials: true, allowMasked: true },
        );
        if (isCancelled) {
          return;
        }
        if (unlocked.isProtected) {
          // 無効なトークンや、期限の切れたセッションでは、伏せられたまま返る。
          setLoadError(null);
          rejectAuthorization(Boolean(token));
          return;
        }
        setLoadError(null);
        onUnlocked(unlocked);
      } catch (error) {
        if (isCancelled) {
          return;
        }
        console.error('保護文書の再取得エラー:', error);
        setLoadError(
          error instanceof Error
            ? error.message
            : '文書の本文の取得に失敗しました。',
        );
      }
    })();

    return () => {
      isCancelled = true;
    };
  }, [
    isGranted,
    isSessionOwner,
    isMasked,
    documentId,
    apiBaseUrl,
    onUnlocked,
    rejectAuthorization,
  ]);

  return {
    phase,
    notice,
    loadError,
    acceptManualToken,
    rejectAuthorization,
  };
}
