import { useEffect, useState } from 'react';
import { fetchSiteConfig } from '../../lib/api/client';

/**
 * 運用者の設定で、ログインしていない利用者が文書を公開できるかを取得する。
 *
 * 取得が済むまでは `null` を返す。取得に失敗した場合 (API の障害など) も、
 * 設定を確かめられていないため `null` のままにする。
 * 画面の出し分けだけに使い、拒否そのものは API が行う。
 *
 * @returns 公開できる場合は `true`、できない場合は `false`、確かめられていない場合は `null`。
 */
export function useAllowAnonymousUpload(): boolean | null {
  const [allowAnonymousUpload, setAllowAnonymousUpload] = useState<
    boolean | null
  >(null);

  useEffect(() => {
    let isActive = true;
    fetchSiteConfig()
      .then((config) => {
        if (isActive) {
          setAllowAnonymousUpload(config.allowAnonymousUpload);
        }
      })
      .catch((error) => {
        console.warn('サイト設定の取得に失敗。出し分けを行わない。', error);
      });
    return () => {
      isActive = false;
    };
  }, []);

  return allowAnonymousUpload;
}
