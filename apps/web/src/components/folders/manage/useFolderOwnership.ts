import { useEffect, useState } from 'react';
import { fetchCurrentUserShared } from '../../../lib/api/sharedSessionRequests';
import { isFolderOwner } from '../../../lib/folders/folderManage';

/** フォルダの所有者の識別子。匿名で作られたフォルダでは、両方とも `null`。 */
export interface FolderOwnerRef {
  /** 所有者のユーザー ID。 */
  ownerUserId: string | null;
  /** 所有者の認証プロバイダ。 */
  ownerProvider: string | null;
}

/**
 * ログイン中のユーザーが、フォルダの所有者かを調べる。
 *
 * ブラウザから、ログイン中のユーザーを 1 回取得して比べる。
 * 取得に失敗したときと、未ログインのときは、所有者ではないとして扱う(管理の操作を出さない)。
 * 管理用トークンの保持者は、ブラウザにトークンの保管先が無いため、所有者として扱わない。
 *
 * @param owner - フォルダの所有者。
 * @param apiBaseUrl - 接続先 API のベース URL。
 * @returns 所有者であれば `true`。確認が終わるまでは `false`。
 */
export function useFolderOwnership(
  owner: FolderOwnerRef,
  apiBaseUrl: string,
): boolean {
  const { ownerUserId, ownerProvider } = owner;
  const ownerKey = `${ownerProvider}:${ownerUserId}:${apiBaseUrl}`;
  /** 所有者と確認できたときの鍵。今の鍵と違う間は、前のフォルダの結果なので使わない。 */
  const [confirmedKey, setConfirmedKey] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!ownerUserId || !ownerProvider) return;
    fetchCurrentUserShared(apiBaseUrl)
      .then((user) => {
        if (cancelled) return;
        setConfirmedKey(
          isFolderOwner(user, { ownerUserId, ownerProvider }) ? ownerKey : null,
        );
      })
      .catch(() => {
        // 確認できないときは、管理の操作を出さない。
      });
    return () => {
      cancelled = true;
    };
  }, [ownerUserId, ownerProvider, apiBaseUrl, ownerKey]);

  return confirmedKey === ownerKey;
}
