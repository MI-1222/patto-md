import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FOLDER_SHELL_ASSET_PATH } from '../lib/shell/folderShellHandler';
import { VIEWER_SHELL_ASSET_PATH } from '../lib/shell/viewerShellHandler';

const WEB_ROOT = join(__dirname, '..', '..');
const PAGES_DIR = join(WEB_ROOT, 'src', 'pages');

/** `wrangler.jsonc` の `assets.run_worker_first` を読む。 */
function readRunWorkerFirst(): string[] {
  const source = readFileSync(join(WEB_ROOT, 'wrangler.jsonc'), 'utf-8');
  // 行頭のコメントだけを除く。値の中の `//` (URL など) は壊さない。
  const json = source.replace(/^\s*\/\/.*$/gm, '');
  const config = JSON.parse(json) as {
    assets?: { run_worker_first?: unknown };
  };
  const patterns = config.assets?.run_worker_first;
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
