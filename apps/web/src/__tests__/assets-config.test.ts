import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FOLDER_SHELL_ASSET_PATH } from '../lib/shell/folderShellHandler';
import { VIEWER_SHELL_ASSET_PATH } from '../lib/shell/viewerShellHandler';

const WEB_ROOT = join(__dirname, '..', '..');
const PAGES_DIR = join(WEB_ROOT, 'src', 'pages');

/** `wrangler.jsonc` を読む。 */
function readWranglerConfig() {
  const source = readFileSync(join(WEB_ROOT, 'wrangler.jsonc'), 'utf-8');
  // 行頭のコメントだけを除く。値の中の `//` (URL など) は壊さない。
  const json = source.replace(/^\s*\/\/.*$/gm, '');
  return JSON.parse(json) as {
    vars?: Record<string, unknown>;
    assets?: { run_worker_first?: unknown };
  };
}

/** `wrangler.jsonc` の `assets.run_worker_first` を読む。 */
function readRunWorkerFirst(): string[] {
  const patterns = readWranglerConfig().assets?.run_worker_first;
  if (!Array.isArray(patterns)) {
    throw new Error('`assets.run_worker_first` が配列ではありません。');
  }
  return patterns.map(String);
}

/** `*` を任意の文字列に読み替えて、パターンに一致するかを返す。 */
function matchesPattern(pattern: string, pathname: string): boolean {
  const source = pattern
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${source}$`).test(pathname);
}

/** `public/_headers` から、パスに当たる指定のヘッダーの行を集める。 */
function readAssetHeaders(pathname: string): string[] {
  const lines = readFileSync(join(WEB_ROOT, 'public', '_headers'), 'utf-8')
    .split('\n')
    .filter((line) => line.trim() !== '' && !line.startsWith('#'));
  const headers: string[] = [];
  let matched = false;
  for (const line of lines) {
    // 字下げの無い行はパスのパターン、ある行はヘッダー。
    if (!/^\s/.test(line)) {
      matched = matchesPattern(line.trim(), pathname);
    } else if (matched) {
      headers.push(line.trim());
    }
  }
  return headers;
}

/** ページのファイルの一覧を、再帰して集める。テストのディレクトリは除く。 */
function listPageFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === '__tests__') {
      return [];
    }
    const path = join(dir, name);
    return statSync(path).isDirectory() ? listPageFiles(path) : [path];
  });
}

/** ページのファイルから、動的な部分に仮の値を入れた URL のパスを作る。 */
function toSamplePathname(file: string): string {
  const route = relative(PAGES_DIR, file)
    .replace(/\.(astro|ts)$/, '')
    .replace(/(^|\/)index$/, '')
    .replace(/\[\.\.\.[^\]]+\]/g, 'a/b')
    .replace(/\[[^\]]+\]/g, 'a');
  return `/${route}`;
}

describe('資産の配信の設定 (`wrangler.jsonc`)', () => {
  const patterns = readRunWorkerFirst();
  const pages = listPageFiles(PAGES_DIR).map((file) => ({
    pathname: toSamplePathname(file),
    prerendered: /export const prerender = true;/.test(
      readFileSync(file, 'utf-8'),
    ),
  }));

  it('静的にしていないページは、すべて Worker を先に通す設定に含まれる。', () => {
    const missing = pages
      .filter((page) => !page.prerendered)
      .filter((page) => !patterns.some((p) => matchesPattern(p, page.pathname)))
      .map((page) => page.pathname);

    expect(missing).toEqual([]);
  });

  it('静的にしたページは、Worker を先に通す設定に含まれない。', () => {
    const included = pages
      .filter((page) => page.prerendered)
      .filter((page) => patterns.some((p) => matchesPattern(p, page.pathname)))
      .map((page) => page.pathname);

    expect(included).toEqual([]);
  });

  it('ページを列挙できている。', () => {
    expect(pages.map((page) => page.pathname)).toEqual(
      expect.arrayContaining(['/', '/404', '/500', '/p/a', '/p/a/edit']),
    );
  });

  it('殻の資産のパスは、末尾にスラッシュを持たず、出力形式 `file` の資産名と一致する。', () => {
    // 末尾のスラッシュ付きで取得すると、資産の配信が 307 で転送し、殻を取得できない。
    expect(VIEWER_SHELL_ASSET_PATH).toBe('/viewer-shell');
    expect(FOLDER_SHELL_ASSET_PATH).toBe('/folder-shell');
    const source = readFileSync(join(WEB_ROOT, 'astro.config.mjs'), 'utf-8');
    expect(source).toMatch(/build:\s*\{\s*format:\s*'file'\s*\}/);
  });
});

describe('環境変数の設定 (`wrangler.jsonc`)', () => {
  it('閲覧ページとフォルダのページを、静的な HTML で返す設定の確認に成功。', () => {
    // 値が変わってもページは表示されるため、CPU 時間の増加に気づきにくい。
    // Astro の描画へ意図して戻すときは、この期待値も変える。
    expect(readWranglerConfig().vars?.VIEWER_SHELL).toBe('1');
  });
});

describe('静的な資産の応答ヘッダー (`public/_headers`)', () => {
  it('同意の画面を、ほかのサイトの枠内に表示させない指定の確認に成功。', () => {
    // 静的なページは Worker を通らないため、枠の制限は資産の配信の設定で付ける。
    // ページを移すか、静的でなくすると指定が効かなくなるため、ページの側も確かめる。
    expect(
      readFileSync(join(PAGES_DIR, 'oauth', 'authorize.astro'), 'utf-8'),
    ).toMatch(/export const prerender = true;/);
    expect(readAssetHeaders('/oauth/authorize')).toEqual([
      "Content-Security-Policy: frame-ancestors 'none'",
      'X-Frame-Options: DENY',
    ]);
  });

  it('同意の画面の指定が、ほかのページに及ばないことに成功。', () => {
    const restricted = listPageFiles(PAGES_DIR)
      .map(toSamplePathname)
      .filter((pathname) => readAssetHeaders(pathname).length > 0);

    expect(restricted).toEqual(['/oauth/authorize']);
  });
});
