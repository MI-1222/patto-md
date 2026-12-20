import { vi } from 'vitest';

/**
 * JSON の本文を持つ `Response` を組み立てる。
 *
 * @param body - `JSON.stringify` で直列化する本文
 * @param status - HTTP ステータス。既定は 200
 * @param headers - `Content-Type` に加えるヘッダー
 */
export function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

/**
 * グローバルの `fetch` をモックへ差し替え、そのモックを返す。
 *
 * 差し替えは `vi.stubGlobal` で行う。`vitest.config.ts` の `unstubGlobals` により、
 * テストごとに元の `fetch` へ戻るため、呼び出し側で復元する必要はない。
 *
 * @param implementation - モックの実装。省略すると `undefined` を返す
 */
export function installFetchMock(implementation?: typeof fetch) {
  const fetchMock = vi.fn(implementation);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}
