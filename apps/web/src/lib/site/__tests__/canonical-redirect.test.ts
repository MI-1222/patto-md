import { describe, expect, it } from 'vitest';
import { resolveCanonicalRedirect } from '../canonical-redirect';

/** 転送元の `workers.dev` のホスト。 */
const WORKERS_DEV = 'https://patto-md-web.example.workers.dev';

/** 正規のオリジン。 */
const SITE_ORIGIN = 'https://docs.example.com';

describe('正規のオリジンへの転送の判定 (`resolveCanonicalRedirect`)', () => {
  it.each([
    {
      label: 'パーマリンク',
      path: '/p/AbCdEf123456',
      expected: `${SITE_ORIGIN}/p/AbCdEf123456`,
    },
    {
      label: 'クエリ付き',
      path: '/p/AbCdEf123456/edit?token=abc&x=1',
      expected: `${SITE_ORIGIN}/p/AbCdEf123456/edit?token=abc&x=1`,
    },
    { label: 'トップページ', path: '/', expected: `${SITE_ORIGIN}/` },
    {
      label: '画像の中継',
      path: '/api/assets/exp-7d/uploads/a/b.png',
      expected: `${SITE_ORIGIN}/api/assets/exp-7d/uploads/a/b.png`,
    },
  ])('「$label」の GET は、同じパスへ 301 で転送。', ({ path, expected }) => {
    expect(
      resolveCanonicalRedirect(`${WORKERS_DEV}${path}`, 'GET', SITE_ORIGIN),
    ).toEqual({ location: expected, status: 301 });
  });

  it('HEAD は 301 で転送。', () => {
    expect(
      resolveCanonicalRedirect(`${WORKERS_DEV}/p/x`, 'HEAD', SITE_ORIGIN),
    ).toEqual({ location: `${SITE_ORIGIN}/p/x`, status: 301 });
  });

  it.each(['POST', 'PUT', 'DELETE'])(
    '「%s」は、メソッドを保つ 308 で転送。',
    (method) => {
      expect(
        resolveCanonicalRedirect(`${WORKERS_DEV}/p/x`, method, SITE_ORIGIN),
      ).toEqual({ location: `${SITE_ORIGIN}/p/x`, status: 308 });
    },
  );

  it.each([
    { label: '末尾のスラッシュ', origin: `${SITE_ORIGIN}/` },
    { label: '末尾の複数のスラッシュ', origin: `${SITE_ORIGIN}//` },
    { label: '前後の空白', origin: `  ${SITE_ORIGIN}\n` },
  ])('「$label」の正規のオリジンは、取り除いて使う。', ({ origin }) => {
    expect(
      resolveCanonicalRedirect(`${WORKERS_DEV}/p/x`, 'GET', origin),
    ).toEqual({ location: `${SITE_ORIGIN}/p/x`, status: 301 });
  });

  it('ポート付きの正規のオリジンは、ポートを保つ。', () => {
    expect(
      resolveCanonicalRedirect(
        `${WORKERS_DEV}/p/x`,
        'GET',
        'https://docs.example.com:8443',
      ),
    ).toEqual({ location: 'https://docs.example.com:8443/p/x', status: 301 });
  });

  it.each([
    { label: '未設定', origin: undefined },
    { label: '空', origin: '' },
    { label: '空白だけ', origin: '   ' },
    { label: '解釈できない値', origin: 'not a url' },
    { label: 'スキームの無い値', origin: 'docs.example.com' },
    { label: 'https 以外', origin: 'ftp://docs.example.com' },
    // https から http への格下げはしない。
    { label: 'http', origin: 'http://docs.example.com' },
    // API の CORS は値を `Origin` と完全一致で比べるため、オリジンそのものでない値は API で働かない。
    { label: 'パス付き', origin: `${SITE_ORIGIN}/app` },
    { label: 'クエリ付き', origin: `${SITE_ORIGIN}?a=1` },
    { label: '大文字のホスト', origin: 'https://Docs.Example.COM' },
    { label: '既定のポートの明示', origin: 'https://docs.example.com:443' },
    // ドットの有無でブラウザ上は別のオリジンになり、保存したトークンが分かれる。
    {
      label: '末尾にドットの付いたホスト',
      origin: 'https://docs.example.com.',
    },
  ])('正規のオリジンが「$label」なら、転送しない。', ({ origin }) => {
    expect(
      resolveCanonicalRedirect(`${WORKERS_DEV}/p/x`, 'GET', origin),
    ).toBeNull();
  });

  it.each([
    { label: 'カスタムドメイン', url: `${SITE_ORIGIN}/p/x` },
    { label: 'ローカル開発', url: 'http://localhost:4321/p/x' },
    {
      label: 'workers.dev を含むだけのホスト',
      url: 'https://workers.dev.example.com/p/x',
    },
    {
      label: 'workers.dev で終わるだけのホスト',
      url: 'https://evilworkers.dev/p/x',
    },
  ])('要求のホストが「$label」なら、転送しない。', ({ url }) => {
    expect(resolveCanonicalRedirect(url, 'GET', SITE_ORIGIN)).toBeNull();
  });

  it('二重のスラッシュで始まるパスも、正規のオリジンの上のパスとして転送。', () => {
    expect(
      resolveCanonicalRedirect(
        `${WORKERS_DEV}//evil.example/x`,
        'GET',
        SITE_ORIGIN,
      ),
    ).toEqual({ location: `${SITE_ORIGIN}//evil.example/x`, status: 301 });
  });

  it('パーセントエンコードしたパスとクエリは、そのまま転送。', () => {
    expect(
      resolveCanonicalRedirect(
        `${WORKERS_DEV}/p/a%2Fb?q=%E3%81%82`,
        'GET',
        SITE_ORIGIN,
      ),
    ).toEqual({ location: `${SITE_ORIGIN}/p/a%2Fb?q=%E3%81%82`, status: 301 });
  });

  it('要求のホストの大文字やポートは、転送の判定に影響しない。', () => {
    expect(
      resolveCanonicalRedirect(
        'https://Patto-MD-Web.Example.Workers.Dev:8443/p/x',
        'GET',
        SITE_ORIGIN,
      ),
    ).toEqual({ location: `${SITE_ORIGIN}/p/x`, status: 301 });
  });

  it('正規のオリジンが要求と同じ workers.dev のホストなら、転送しない。', () => {
    expect(
      resolveCanonicalRedirect(`${WORKERS_DEV}/p/x`, 'GET', WORKERS_DEV),
    ).toBeNull();
  });

  it('解釈できない要求の URL は、転送しない。', () => {
    expect(
      resolveCanonicalRedirect('not a url', 'GET', SITE_ORIGIN),
    ).toBeNull();
  });
});
