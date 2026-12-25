/**
 * MCP ツールの登録関数が受け取る、要求ごとの文脈。
 *
 * @module
 */

import type { Context } from 'hono';
import type { AppEnv, PatAuthContext } from '../../../types.ts';

/** ツールの処理が参照する、要求のコンテキストと認証済みの利用者。 */
export interface McpToolContext {
  /** 要求のコンテキスト。環境のバインディングと、変数の取得に使う。 */
  c: Context<AppEnv>;
  /** MCP の認可ミドルウェアが、PAT かアクセストークンから解決した利用者。 */
  patUser: PatAuthContext;
}
