import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/** `apps/web/src` の絶対パス。 */
const sourceRoot = fileURLToPath(new URL('../..', import.meta.url));

/** テストと README を除く、画面のソースの一覧。 */
const sourceFiles = readdirSync(sourceRoot, {
  recursive: true,
  encoding: 'utf8',
})
  .filter(
    (path) => /\.(?:ts|tsx|astro)$/.test(path) && !path.includes('__tests__'),
  )
  .map((path) => join(sourceRoot, path));

/** アイコンの代わりに使ってはいけない文字と、その文字参照。 */
const forbiddenSymbols = /[✕←⚠]|&(?:times|larr);/;

/**
 * コメントを取り除く。
 *
 * 文字列の中の `/*` (`image/*` など) をコメントの開始とみなさないように、
 * ブロックコメントは、行頭か `{` の直後から始まるものだけを対象にする。
 *
 * @param source - ソースの全文。
 * @returns コメントを除いた文字列。
 */
function stripComments(source: string): string {
  return source
    .replace(/(^[ \t]*|\{[ \t]*)\/\*[\s\S]*?\*\//gm, '$1')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/(^|\s)\/\/.*$/gm, '$1');
}

describe('アイコンの代わりの文字', () => {
  it('コメントだけを取り除き、文字列の中の `/*` より後ろは残す。', () => {
    const stripped = stripComments(
      'accept="image/*"\n✕\n  /* 説明 ← */\n{/* 説明 ⚠ */}',
    );

    expect(stripped).toContain('✕');
    expect(stripped).not.toMatch(/[←⚠]/);
  });

  it('`✕`、`←`、`⚠` を、画面の部品に使わない。', () => {
    // 走査の対象が集まらないまま成功しないように、件数の下限を確かめる。
    expect(sourceFiles.length).toBeGreaterThan(100);

    const offenders = sourceFiles
      .filter((path) =>
        forbiddenSymbols.test(stripComments(readFileSync(path, 'utf8'))),
      )
      .map((path) => relative(sourceRoot, path));

    expect(offenders).toEqual([]);
  });
});
