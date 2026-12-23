import { useEffect, useState } from 'react';
import { fetchCurrentUserShared } from '../api/sharedSessionRequests';
import { fetchUserProfile } from '../api/userProfile';

/** ログイン中のユーザーの、表示名の元になる情報。 */
export interface CollabIdentity {
  /** 取得が終わったか。 */
  ready: boolean;
  /** ログインしているか。 */
  loggedIn: boolean;
  /** マイページで保存した表示名。未設定、または未ログインは `null`。 */
  profileName: string | null;
  /** ログイン名 (OAuth のユーザー名)。未ログインは `null`。 */
  username: string | null;
}

/**
 * ログイン中のユーザーの、表示名の元になる情報を取得する。
 *
 * 未ログインや取得の失敗では、ゲストとして扱い、例外にしない。
 * 同時編集は、ゲスト (トークンだけを持つ参加者) でも始められるためである。
 *
 * @param apiBaseUrl - 接続先 API のベース URL。
 * @returns 表示名の元になる情報。
 */
export function useCollabIdentity(apiBaseUrl: string): CollabIdentity {
  const [identity, setIdentity] = useState<CollabIdentity>({
    ready: false,
    loggedIn: false,
    profileName: null,
    username: null,
  });

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [user, profile] = await Promise.all([
        fetchCurrentUserShared(apiBaseUrl).catch(() => null),
        fetchUserProfile(apiBaseUrl).catch(() => null),
      ]);
      if (cancelled) {
        return;
      }
      setIdentity({
        ready: true,
        loggedIn: user !== null,
        profileName: profile?.displayName ?? null,
        username: user?.username ?? null,
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [apiBaseUrl]);

  return identity;
}
