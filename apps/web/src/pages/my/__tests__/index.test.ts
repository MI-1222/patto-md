import { describe, it, expect, vi } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { loadRenderers } from 'astro:container';
import { getContainerRenderer } from '@astrojs/react';
import type { AuthUser } from '@patto-md/shared';
import MyPage from '../index.astro';

/** `/my` へのリクエストに付ける cookie。SSR が API への呼び出しへ引き継ぐことを確かめる。 */
const REQUEST_COOKIE = 'patto_session=session-token';

/**
 * `/api/auth/me` に指定のユーザーを返す、API のサービスバインディングのモックを作る。
 *
 * @param user - `/api/auth/me` の応答の `user`。
 * @returns `fetch` を持つサービスバインディングのモック。
 */
const createApiBinding = (user: unknown) => ({
  fetch: vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.endsWith('/api/auth/me')) {
      return new Response(JSON.stringify({ user }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('Not Found', { status: 404 });
  }),
});

/**
 * HTML の属性値のエスケープを戻す。
 *
 * @param value - エスケープされた属性値。
 * @returns 元の文字列。
 */
const unescapeAttribute = (value: string): string =>
  value
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

/** Astro が island の props の直列化に使う `[型, 値]` の組。 */
type SerializedProp = [number, unknown?];

/**
 * Astro が直列化した値を戻す。
 *
 * 型 `0` は値そのもので、オブジェクトの場合は各項目も直列化されている。
 * 型 `1` は配列で、各要素が直列化されている。`undefined` は値を持たない `[0]` になる。
 * このテストで扱わない型 (Date、Map など) は例外とする。
 *
 * @param serialized - 直列化された `[型, 値]` の組。
 * @returns 直列化前の値。
 */
const deserializeProp = ([type, value]: SerializedProp): unknown => {
  if (type === 1) {
    return (value as SerializedProp[]).map(deserializeProp);
  }
  if (type !== 0) {
    throw new Error(`未対応の直列化の型 (${type}) です。`);
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, SerializedProp>).map(
        ([key, item]) => [key, deserializeProp(item)],
      ),
    );
  }
  return value;
};

/**
 * 描画した HTML から `MyPageContainer` の island の props を取り出す。
 *
 * 戻り値は prop 名から直列化前の値への対応で、`undefined` の prop は値が `undefined` になる。
 *
 * @param html - `/my` を描画した HTML。
 * @returns island の props。
 */
const extractContainerProps = (html: string): Record<string, unknown> => {
  const island =
    /<astro-island\b[^>]*component-export="MyPageContainer"[^>]*>/.exec(
      html,
    )?.[0];
  if (!island) {
    throw new Error('MyPageContainer の island が見つかりません。');
  }
  const rawProps = /\sprops="([^"]*)"/.exec(island)?.[1];
  if (rawProps === undefined) {
    throw new Error('island の props が見つかりません。');
  }
  return deserializeProp([
    0,
    JSON.parse(unescapeAttribute(rawProps)),
  ]) as Record<string, unknown>;
};

/**
 * `/my` を描画し、`MyPageContainer` の island の props と、API のモックを返す。
 *
 * @param user - SSR の `/api/auth/me` が返すユーザー。
 * @returns island の props と、SSR が呼び出した API のモック。
 */
const renderMyPage = async (user: unknown) => {
  const renderers = await loadRenderers([getContainerRenderer()]);
  const container = await AstroContainer.create({ renderers });
  const apiBinding = createApiBinding(user);
  const html = await container.renderToString(MyPage, {
    request: new Request('https://web.example.test/my?tab=tokens', {
      headers: { cookie: REQUEST_COOKIE },
    }),
    locals: {
      runtime: { env: { API: apiBinding } },
    } as App.Locals,
  });
  return { props: extractContainerProps(html), apiBinding };
};

/**
 * 指定のクエリで `/my` を描画し、転送の応答を返す。
 *
 * @param search - `/my` のクエリ。先頭の `?` を含める。
 * @returns 描画の応答。
 */
const renderMyPageResponse = async (search: string): Promise<Response> => {
  const renderers = await loadRenderers([getContainerRenderer()]);
  const container = await AstroContainer.create({ renderers });
  return container.renderToResponse(MyPage, {
    request: new Request(`https://web.example.test/my${search}`),
    locals: {
      runtime: { env: { API: createApiBinding(null) } },
    } as App.Locals,
  });
};

describe('マイページ (/my) の SSR', () => {
  it('tab の無い旧 /my は、mine=1 の文書一覧へ恒久的に転送する。', async () => {
    const response = await renderMyPageResponse('');

    expect(response.status).toBe(301);
    expect(response.headers.get('Location')).toBe('/documents?mine=1');
  });

  it('旧 /my の page と tag は、転送先へ引き継ぐ。', async () => {
    const response = await renderMyPageResponse('?page=2&tag=rust');

    expect(response.status).toBe(301);
    expect(response.headers.get('Location')).toBe(
      '/documents?mine=1&page=2&tag=rust',
    );
  });

  it('tab=tokens の /my は、転送せずに描画する。', async () => {
    const response = await renderMyPageResponse('?tab=tokens');

    expect(response.status).toBe(200);
  });

  it('SSR でセッションを確認できない場合、initialUser を未ログインと確定せずに渡す。', async () => {
    const { props, apiBinding } = await renderMyPage(null);

    expect(apiBinding.fetch).toHaveBeenCalledTimes(1);
    const [input, init] = apiBinding.fetch.mock.calls[0];
    expect(String(input)).toMatch(/\/api\/auth\/me$/);
    expect(init?.headers).toEqual({ Cookie: REQUEST_COOKIE });
    expect(props).toHaveProperty('initialUser');
    expect(props.initialUser).toBeUndefined();
  });

  it('SSR でユーザーを解決できた場合、そのユーザーを initialUser として渡す。', async () => {
    const user: AuthUser = {
      provider: 'github',
      providerUserId: '1',
      username: 'account-owner',
      avatarUrl: null,
    };

    const { props } = await renderMyPage(user);

    expect(props.initialUser).toEqual(user);
  });
});
