/**
 * MCP ツールの応答の組み立てと、スコープの確認。
 *
 * 各ツールが同じ形の応答 (`isError` つきのエラー、本文だけの成功) を返すため、ここに集める。
 *
 * @module
 */

import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { TokenScope } from '@patto-md/shared';
import type { PatAuthContext } from '../../types.ts';

/**
 * ツールの失敗の応答を作る。
 *
 * @param text - 利用者に返すエラーの文言。
 * @returns `isError: true` を持つ応答。
 */
export function toolError(text: string): CallToolResult {
  return { isError: true, content: [{ type: 'text', text }] };
}

/**
 * ツールの成功の応答を作る。
 *
 * @param text - 利用者に返す本文。
 * @returns テキスト 1 件だけの応答。
 */
export function toolText(text: string): CallToolResult {
  return { content: [{ type: 'text', text }] };
}

/**
 * PAT が必要なスコープを持つかを確かめ、持たない場合は返せる応答を作る。
 *
 * @param patUser - 解決済みの PAT 利用者。
 * @param scope - 必要なスコープ (`documents:write` など)。
 * @returns スコープを持つ場合は `null`。持たない場合は、そのまま返すエラーの応答。
 */
export function requireScope(
  patUser: PatAuthContext,
  scope: TokenScope,
): CallToolResult | null {
  return patUser.scopes.includes(scope)
    ? null
    : toolError(`操作に必要な権限(スコープ: ${scope})がありません。`);
}

/**
 * ツールの処理を段に分けたときの、1 つの段の結果。
 *
 * 成功した場合は次の段へ渡す値を、失敗した場合はそのまま返せる応答を持つ。
 */
export type ToolStageResult<T> =
  { ok: true; value: T } | { ok: false; response: CallToolResult };

/**
 * 段の失敗を、エラーの文言から作る。
 *
 * @param text - 利用者に返すエラーの文言。
 * @returns `toolError` の応答を持つ失敗の結果。
 */
export function stageError(text: string): {
  ok: false;
  response: CallToolResult;
} {
  return { ok: false, response: toolError(text) };
}
