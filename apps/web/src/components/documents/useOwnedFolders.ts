import { useCallback, useEffect, useState } from 'react';
import type { FolderListItem } from '@patto-md/shared';
import { fetchOwnedFolders } from '../../lib/api/folderAdmin';

/** 自分のフォルダの読み込みの状態。 */
export type OwnedFoldersStatus = 'idle' | 'loading' | 'loaded' | 'error';

/** `useOwnedFolders` の戻り値。 */
export interface OwnedFoldersResult {
  /** 自分のフォルダの一覧。読み込めるまでは空。 */
  folders: FolderListItem[];
  /** 読み込みの状態。 */
  status: OwnedFoldersStatus;
  /** 読み込みに失敗したときに、もう一度読み込む。 */
  retry: () => void;
}

/**
 * 自分のフォルダの一覧を、1 回だけ取得する。
 *
 * 左のツリーの開閉は、この一覧から組み立てるため、通信しない。
 * `enabled` が偽の間は取得せず、真になったとき、または `identityKey` が変わったときに取り直す。
 *
 * @param apiBaseUrl - 接続先 API のベース URL。
 * @param enabled - 取得してよいか。ログイン中のときだけ真にする。
 * @param identityKey - ログイン中のユーザーを表す鍵。変わると取り直す。
 * @returns フォルダの一覧と、読み込みの状態。
 */
export function useOwnedFolders(
  apiBaseUrl: string | undefined,
  enabled: boolean,
  identityKey: string,
): OwnedFoldersResult {
  const [folders, setFolders] = useState<FolderListItem[]>([]);
  const [status, setStatus] = useState<OwnedFoldersStatus>('idle');
  /** 取り直しの要求の回数。増えると取得し直す。 */
  const [attempt, setAttempt] = useState(0);

  // 取得できなくなったら(ログアウトなど)、描画の途中で前の一覧を捨てる。
  if (!enabled && status !== 'idle') {
    setFolders([]);
    setStatus('idle');
  }

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setStatus('loading');
    fetchOwnedFolders(apiBaseUrl)
      .then((items) => {
        if (cancelled) return;
        setFolders(items);
        setStatus('loaded');
      })
      .catch(() => {
        if (cancelled) return;
        setFolders([]);
        setStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [apiBaseUrl, enabled, identityKey, attempt]);

  const retry = useCallback(() => setAttempt((count) => count + 1), []);

  return { folders, status, retry };
}
