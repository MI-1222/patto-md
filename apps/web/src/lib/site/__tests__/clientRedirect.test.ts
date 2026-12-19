import { describe, expect, it } from 'vitest';
import { resolveClientCanonicalRedirect } from '../clientRedirect';

/** 転送元の `workers.dev` のホスト。 */
const WORKERS_DEV = 'https://patto-md-web.example.workers.dev';

/** 正規のオリジン。 */
const SITE_ORIGIN = 'https://docs.example.com';

describe('静的な画面での正規のオリジンへの転送先 (`resolveClientCanonicalRedirect`)', () => {
  it('workers.dev で開いた画面は、パスとクエリを保って転送する。', () => {
    expect(
      resolveClientCanonicalRedirect(
        `${WORKERS_DEV}/documents?mine=1&page=2`,
        SITE_ORIGIN,
      ),
    ).toBe(`${SITE_ORIGIN}/documents?mine=1&page=2`);
  });

  it('フラグメントは、転送先へ引き継ぐ。', () => {
    expect(
      resolveClientCanonicalRedirect(
        `${WORKERS_DEV}/#migrate=abc`,
        SITE_ORIGIN,
      ),
    ).toBe(`${SITE_ORIGIN}/#migrate=abc`);
  });

  it('クエリとフラグメントの両方を、転送先へ引き継ぐ。', () => {
    expect(
      resolveClientCanonicalRedirect(
        `${WORKERS_DEV}/my?tab=tokens#x=1`,
        SITE_ORIGIN,
      ),
    ).toBe(`${SITE_ORIGIN}/my?tab=tokens#x=1`);
  });

  it('正規のオリジンの末尾のスラッシュと前後の空白は、無視する。', () => {
    expect(
      resolveClientCanonicalRedirect(
        `${WORKERS_DEV}/documents`,
        ` ${SITE_ORIGIN}/ `,
      ),
    ).toBe(`${SITE_ORIGIN}/documents`);
  });

  it('末尾のスラッシュ付きの移行の画面も、転送しない。', () => {
    expect(
      resolveClientCanonicalRedirect(`${WORKERS_DEV}/migrate/`, SITE_ORIGIN),
    ).toBeNull();
  });

  it('移行の画面は、転送しない。', () => {
    expect(
      resolveClientCanonicalRedirect(`${WORKERS_DEV}/migrate`, SITE_ORIGIN),
    ).toBeNull();
  });

  it('正規のオリジンのホストで開いた場合は、転送しない。', () => {
    expect(
      resolveClientCanonicalRedirect(`${SITE_ORIGIN}/documents`, SITE_ORIGIN),
    ).toBeNull();
  });

  it.each([undefined, '', 'not-a-url'])(
    '正規のオリジン「%s」が無効なら、転送しない。',
    (origin) => {
      expect(
        resolveClientCanonicalRedirect(`${WORKERS_DEV}/documents`, origin),
      ).toBeNull();
    },
  );
});
