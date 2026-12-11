import { describe, expect, it } from 'vitest';
import {
  isWorkersDevUrl,
  MIGRATION_PATH,
  resolveCanonicalRedirect,
  resolveMigrationTarget,
} from '../canonical-redirect';

/** 移行元の `workers.dev` のホスト。 */
const WORKERS_DEV = 'https://patto-md-web.example.workers.dev';

/** 正規のオリジン。 */
const SITE_ORIGIN = 'https://docs.example.com';

describe('移行の画面の転送の除外', () => {
  it.each([MIGRATION_PATH, `${MIGRATION_PATH}/`])(
    '「%s」は、workers.dev でも転送しない。',
    (path) => {
      expect(
        resolveCanonicalRedirect(`${WORKERS_DEV}${path}`, 'GET', SITE_ORIGIN),
      ).toBeNull();
    },
  );

  it.each(['POST', 'HEAD'])('「%s」の移行の画面も、転送しない。', (method) => {
    expect(
      resolveCanonicalRedirect(
        `${WORKERS_DEV}${MIGRATION_PATH}`,
        method,
        SITE_ORIGIN,
      ),
    ).toBeNull();
  });

  it.each(['/migrated', '/migrate/x', '/p/migrate'])(
    '移行の画面に似た「%s」は、転送。',
    (path) => {
      expect(
        resolveCanonicalRedirect(`${WORKERS_DEV}${path}`, 'GET', SITE_ORIGIN),
      ).toEqual({ location: `${SITE_ORIGIN}${path}`, status: 301 });
    },
  );
});

describe('移行先の URL の判定 (`resolveMigrationTarget`)', () => {
  it('workers.dev の移行の画面は、正規のオリジンの移行の画面を返す。', () => {
    expect(
      resolveMigrationTarget(`${WORKERS_DEV}${MIGRATION_PATH}`, SITE_ORIGIN),
    ).toBe(`${SITE_ORIGIN}${MIGRATION_PATH}`);
  });

  it('末尾にスラッシュの付いた正規のオリジンでも、同じ URL を返す。', () => {
    expect(
      resolveMigrationTarget(
        `${WORKERS_DEV}${MIGRATION_PATH}`,
        `${SITE_ORIGIN}/`,
      ),
    ).toBe(`${SITE_ORIGIN}${MIGRATION_PATH}`);
  });

  it.each([
    { label: '未設定', origin: undefined },
    { label: '空', origin: '' },
    { label: 'http', origin: 'http://docs.example.com' },
    { label: 'パス付き', origin: `${SITE_ORIGIN}/app` },
    { label: '要求と同じホスト', origin: WORKERS_DEV },
  ])('正規のオリジンが「$label」なら、null。', ({ origin }) => {
    expect(
      resolveMigrationTarget(`${WORKERS_DEV}${MIGRATION_PATH}`, origin),
    ).toBeNull();
  });

  it.each([
    { label: '正規のオリジン', url: `${SITE_ORIGIN}${MIGRATION_PATH}` },
    { label: 'ローカル開発', url: `http://localhost:4321${MIGRATION_PATH}` },
    { label: '解釈できない値', url: 'not a url' },
  ])('要求が「$label」なら、null。', ({ url }) => {
    expect(resolveMigrationTarget(url, SITE_ORIGIN)).toBeNull();
  });
});

describe('workers.dev の要求の判定 (`isWorkersDevUrl`)', () => {
  it.each([
    { url: `${WORKERS_DEV}/migrate`, expected: true },
    { url: 'https://Patto-MD-Web.Example.Workers.Dev:8443/', expected: true },
    { url: `${SITE_ORIGIN}/migrate`, expected: false },
    { url: 'https://evilworkers.dev/', expected: false },
    { url: 'https://workers.dev.example.com/', expected: false },
    { url: 'not a url', expected: false },
  ])('「$url」は $expected。', ({ url, expected }) => {
    expect(isWorkersDevUrl(url)).toBe(expected);
  });
});
