/**
 * Web のアセット中継エンドポイントの検査。
 */
import { describe, expect, it, vi } from 'vitest';
import { GET } from '../../../pages/api/assets/[...path]';

/** 上流の API が受け取った URL と、中継の応答。 */
interface ProxyResult {
  requestedUrls: URL[];
  response: Response;
}

/**
 * Service Binding を差し替えて中継エンドポイントを呼び出す。
 *
 * @param path - Astro がデコードした後のパスパラメータ。
 * @param upstream - API が返す応答。
 * @returns 上流へ送られた URL と中継の応答。
 */
async function callProxy(
  path: string | undefined,
  upstream: Response = new Response('body'),
): Promise<ProxyResult> {
  const requestedUrls: URL[] = [];
  const binding = {
    fetch: vi.fn(async (input: string) => {
      // 実際の fetch と同じ URL の正規化を適用する。
      requestedUrls.push(new URL(input));
      return upstream;
    }),
  };

  const response = await GET({
    params: { path },
    locals: { runtime: { env: { API: binding } } },
  } as unknown as Parameters<typeof GET>[0]);

  return { requestedUrls, response };
}

const CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

describe('アセット中継のパス検証', () => {
  it.each([
    ['バックスラッシュ', '\\..\\..\\auth\\me'],
    ['ドットセグメント', 'exp-7d/uploads/a/../../../../auth/me'],
    ['許可外のプレフィックス', 'auth/me'],
    ['先頭のスラッシュ', '/exp-7d/uploads/a/b.png'],
    ['キー内のバックスラッシュ', 'exp-7d/uploads/a\\b.png'],
    ['エンコードしたドット', 'exp-7d/uploads/a/%2e%2e/%2e%2e/%2e%2e/%2e%2e/x'],
    ['不正なエンコード', 'exp-7d/uploads/a/100%.png'],
    ['タブを挟んだドット', 'exp-7d/uploads/a/.\t./.\t./.\t./.\t./auth/me'],
    ['クエリの記号', 'exp-7d/uploads/a/b?c.png'],
    ['改行を挟んだドット', 'exp-7d/uploads/a/.\n./.\n./.\n./.\n./auth/me'],
  ])('%s を含むパスは中継せずに拒否', async (_label, path) => {
    const { requestedUrls, response } = await callProxy(path);

    expect(response.status).toBe(400);
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(requestedUrls).toHaveLength(0);
  });

  it('断片の記号はパスの一部として中継', async () => {
    const { requestedUrls } = await callProxy('exp-7d/uploads/a/b#d.png');

    expect(requestedUrls).toHaveLength(1);
    const { pathname, search, hash } = requestedUrls[0];
    expect(decodeURIComponent(pathname)).toBe(
      '/api/assets/exp-7d/uploads/a/b#d.png',
    );
    expect(search).toBe('');
    expect(hash).toBe('');
  });

  it('パスが無い場合は中継せずに拒否', async () => {
    const { requestedUrls, response } = await callProxy(undefined);

    expect(response.status).toBe(400);
    expect(requestedUrls).toHaveLength(0);
  });
});

describe('アセット中継のキーの受け渡し', () => {
  it.each([
    ['日本語と空白', 'exp-7d/uploads/a/図 (1).png'],
    ['記号', 'permanent/uploads/a/b&c+d=e,f;g@h$i.png'],
    ['移行前のプレフィックス', 'temp/uploads/a/b.png'],
  ])('%s を含むキーを保って中継', async (_label, key) => {
    const { requestedUrls } = await callProxy(key);

    expect(requestedUrls).toHaveLength(1);
    expect(decodeURIComponent(requestedUrls[0].pathname)).toBe(
      `/api/assets/${key}`,
    );
  });

  // Astro は予約文字の `%XX` を残したまま、パスパラメータを渡す。
  it.each([
    ['%26', '&'],
    ['%23', '#'],
    ['%2B', '+'],
  ])('%s で指定した文字は 1 回だけエンコード', async (encoded, character) => {
    const { requestedUrls } = await callProxy(
      `exp-7d/uploads/a/b${encoded}c.png`,
    );

    expect(requestedUrls).toHaveLength(1);
    expect(decodeURIComponent(requestedUrls[0].pathname)).toBe(
      `/api/assets/exp-7d/uploads/a/b${character}c.png`,
    );
  });
});

describe('アセット中継の応答ヘッダー', () => {
  it('SVG に nosniff と CSP を付けて中継', async () => {
    const { response } = await callProxy(
      'exp-7d/uploads/a/x.svg',
      new Response('<svg/>', {
        headers: {
          'Content-Type': 'image/svg+xml',
          ETag: '"abc"',
          'Cache-Control': 'public, max-age=120',
        },
      }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('image/svg+xml');
    expect(response.headers.get('Content-Security-Policy')).toBe(CSP);
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(response.headers.get('Content-Disposition')).toBeNull();
    expect(response.headers.get('ETag')).toBe('"abc"');
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=120');
    expect(await response.text()).toBe('<svg/>');
  });

  it('上流がキャッシュ指定を返さない場合は、キャッシュを使わせない', async () => {
    const { response } = await callProxy(
      'exp-7d/uploads/a/x.png',
      new Response('png', { headers: { 'Content-Type': 'image/png' } }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-cache');
  });

  it('許可外の型は添付ファイルに変更', async () => {
    const { response } = await callProxy(
      'exp-7d/uploads/a/x.html',
      new Response('<script></script>', {
        headers: { 'Content-Type': 'text/html' },
      }),
    );

    expect(response.headers.get('Content-Type')).toBe(
      'application/octet-stream',
    );
    expect(response.headers.get('Content-Disposition')).toBe('attachment');
  });

  it('上流の余分なヘッダーは引き継がない', async () => {
    const { response } = await callProxy(
      'exp-7d/uploads/a/x.png',
      new Response('png', {
        headers: {
          'Content-Type': 'image/png',
          'Content-Disposition': 'inline',
          'Set-Cookie': 'a=b',
        },
      }),
    );

    expect(response.headers.get('Content-Disposition')).toBeNull();
    expect(response.headers.get('Set-Cookie')).toBeNull();
  });

  it('上流への通信の失敗は 502', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await GET({
      params: { path: 'exp-7d/uploads/a/x.png' },
      locals: {
        runtime: {
          env: {
            API: { fetch: () => Promise.reject(new Error('network')) },
          },
        },
      },
    } as unknown as Parameters<typeof GET>[0]);

    expect(response.status).toBe(502);
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    errorLog.mockRestore();
  });

  it('エラー応答は上流の型と本文を引き継がない', async () => {
    const { response } = await callProxy(
      'exp-7d/uploads/a/x.png',
      new Response('<script></script>', {
        status: 404,
        headers: { 'Content-Type': 'text/html' },
      }),
    );

    expect(response.status).toBe(404);
    expect(response.headers.get('Content-Type')).toBe(
      'text/plain; charset=utf-8',
    );
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(await response.text()).toBe('アセットの取得に失敗しました。');
  });
});
