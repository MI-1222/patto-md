/**
 * サイト設定の取得 API (`GET /api/config`)。
 *
 * @module
 */

import type { SiteConfigResponse } from '@patto-md/shared';
import { Hono } from 'hono';
import {
  INVALID_SITE_CONFIG_RESPONSE_MESSAGE,
  resolveAllowAnonymousUpload,
  resolveEditProtectedFolders,
} from '../lib/policy/site-config.ts';
import type { AppEnv } from '../types.ts';
import { errorBody } from '../lib/http/responses.ts';

/**
 * サイト設定 (`GET /api/config`) のルーター。
 *
 * 運用者がデプロイ時に設定した、画面の出し分けに必要なサイト設定を返す。
 *
 * 環境変数だけで決まり、D1 と R2 は読まない。秘密の値は含めない。
 * 環境変数が不正な場合は、値を返さずに 500 を返す。
 */
export const configRouter = new Hono<AppEnv>();

configRouter.get('/', (c) => {
  let allowAnonymousUpload: boolean;
  let editProtectedFolders: string[] | null;
  try {
    allowAnonymousUpload = resolveAllowAnonymousUpload(c.env);
    editProtectedFolders = resolveEditProtectedFolders(c.env);
  } catch (error) {
    console.error('サイト設定の解決に失敗:', error);
    return c.json(errorBody(INVALID_SITE_CONFIG_RESPONSE_MESSAGE), 500);
  }

  c.header('Cache-Control', 'public, max-age=60');
  const responsePayload: SiteConfigResponse = {
    allowAnonymousUpload,
    editProtectedFolders,
  };
  return c.json(responsePayload, 200);
});
