import { useEffect, useState } from 'react';
import type { SiteConfigResponse } from '@patto-md/shared';
import { fetchSiteConfig } from '../../lib/api/client';

/**
 * 運用者がデプロイ時に設定した、サイト設定を取得する。
 *
 * 取得が済むまでは `null` を返す。取得に失敗した場合 (API の障害など) も、
 * 設定を確かめられていないため `null` のままにする。
 * 画面の出し分けだけに使い、拒否そのものは API が行う。
 *
 * @returns サイト設定。確かめられていない場合は `null`。
 */
export function useSiteConfig(): SiteConfigResponse | null {
  const [siteConfig, setSiteConfig] = useState<SiteConfigResponse | null>(null);

  useEffect(() => {
    let isActive = true;
    fetchSiteConfig()
      .then((config) => {
        if (isActive) {
          setSiteConfig(config);
        }
      })
      .catch((error) => {
        console.warn('サイト設定の取得に失敗。出し分けを行わない。', error);
      });
    return () => {
      isActive = false;
    };
  }, []);

  return siteConfig;
}
