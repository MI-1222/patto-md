import { describe, expect, it } from 'vitest';
import { installFetchMock, jsonResponse } from '../fetch';

describe('jsonResponse', () => {
  it('本文を JSON として返し、ステータスの既定は 200 になる。', async () => {
    const response = jsonResponse({ ok: true });

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('application/json');
    expect(await response.json()).toEqual({ ok: true });
  });

  it('ステータスと追加のヘッダーを反映する。', () => {
    const response = jsonResponse({}, 404, { 'Cache-Control': 'no-store' });

    expect(response.status).toBe(404);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('Content-Type')).toBe('application/json');
  });
});

describe('installFetchMock', () => {
  const originalFetch = globalThis.fetch;

  it('グローバルの fetch を実装つきのモックへ差し替える。', async () => {
    const fetchMock = installFetchMock(async () => jsonResponse({ id: 1 }));

    const response = await fetch('https://example.com/');

    expect(globalThis.fetch).toBe(fetchMock);
    expect(fetchMock).toHaveBeenCalledWith('https://example.com/');
    expect(await response.json()).toEqual({ id: 1 });
  });

  // 直前のテストの差し替えが、`vitest.config.ts` の `unstubGlobals` で戻ることを確かめる。
  // 直前のテストに続けて実行されることが前提となる。
  it('差し替えは次のテストへ持ち越されない。', () => {
    expect(globalThis.fetch).toBe(originalFetch);
  });
});
