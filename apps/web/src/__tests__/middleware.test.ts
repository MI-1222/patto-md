import type { APIContext } from 'astro';
import { describe, expect, it, vi } from 'vitest';
import { onRequest } from '../middleware';

/**
 * ミドルウェアに渡す最小の文脈を作る。
 *
 * @param url - 要求の URL。
 * @param frontendOrigin - 実行時の環境変数 `FRONTEND_ORIGIN`。
 * @param method - 要求のメソッド。
 */
function createContext(
  url: string,
  frontendOrigin: string | undefined,
  method = 'GET',
): APIContext {
  return {
    request: new Request(url, { method }),
    locals: { runtime: { env: { FRONTEND_ORIGIN: frontendOrigin } } },
  } as unknown as APIContext;
}

describe('正規のオリジンへ転送するミドルウェア', () => {
  it('workers.dev の要求は、実行時の FRONTEND_ORIGIN へ転送。', async () => {
    const next = vi.fn(async () => new Response('ページ'));

    const res = (await onRequest(
      createContext(
        'https://patto-md-web.example.workers.dev/p/AbCdEf123456?a=1',
        'https://docs.example.com',
      ),
      next,
    )) as Response;

    expect(res.status).toBe(301);
    expect(res.headers.get('Location')).toBe(
      'https://docs.example.com/p/AbCdEf123456?a=1',
    );
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=86400');
    expect(next).not.toHaveBeenCalled();
  });

  it('FRONTEND_ORIGIN が空なら、転送せずにページを返す。', async () => {
    const next = vi.fn(async () => new Response('ページ'));

    const res = (await onRequest(
      createContext('https://patto-md-web.example.workers.dev/p/x', ''),
      next,
    )) as Response;

    expect(res.status).toBe(200);
    expect(await res.text()).toBe('ページ');
  });

  it('実行時の環境が無い場合は、転送せずにページを返す。', async () => {
    const next = vi.fn(async () => new Response('ページ'));
    const context = {
      request: new Request('https://patto-md-web.example.workers.dev/p/x'),
      locals: {},
    } as unknown as APIContext;

    const res = (await onRequest(context, next)) as Response;

    expect(res.status).toBe(200);
  });

  it('カスタムドメインの要求は、転送せずにページを返す。', async () => {
    const next = vi.fn(async () => new Response('ページ'));

    const res = (await onRequest(
      createContext('https://docs.example.com/p/x', 'https://docs.example.com'),
      next,
    )) as Response;

    expect(res.status).toBe(200);
    expect(next).toHaveBeenCalledOnce();
  });
});
