import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/** `apps/web/src` の絶対パス。 */
const sourceRoot = fileURLToPath(new URL('../..', import.meta.url));

const globalCss = readFileSync(join(sourceRoot, 'styles/global.css'), 'utf8');

const tailwindTheme = readFileSync(
  createRequire(import.meta.url).resolve('tailwindcss/theme.css'),
  'utf8',
);

/** テストと README を除く、画面のソースの一覧。 */
const sourceFiles = readdirSync(sourceRoot, {
  recursive: true,
  encoding: 'utf8',
})
  .filter(
    (path) =>
      /\.(?:ts|tsx|astro|css)$/.test(path) && !path.includes('__tests__'),
  )
  .map((path) => join(sourceRoot, path));

/**
 * 無彩色の相対輝度を返す。
 *
 * `#rrggbb` の灰色と、彩度が 0 の `oklch()` に対応する。
 *
 * @param value - 色の指定。
 * @returns 相対輝度。
 */
function greyLuminance(value: string): number {
  const oklch = /^oklch\(([\d.]+)% 0 /.exec(value);
  if (oklch) {
    // 彩度が 0 の OKLab では、明度の 3 乗が相対輝度になる。
    return (Number(oklch[1]) / 100) ** 3;
  }
  const hex = /^#([0-9a-f]{2})\1\1$/i.exec(value);
  if (!hex) {
    throw new Error(`灰色として解釈できません: ${value}`);
  }
  const channel = parseInt(hex[1], 16) / 255;
  return channel <= 0.04045
    ? channel / 12.92
    : ((channel + 0.055) / 1.055) ** 2.4;
}

/** 役割の変数の値を、標準の色の参照をたどって返す。 */
function resolveColor(name: string): string {
  const pattern = new RegExp(`${name}:\\s*([^;]+);`);
  const value = (pattern.exec(globalCss) ?? pattern.exec(tailwindTheme))?.[1];
  if (!value) {
    throw new Error(`定義がありません: ${name}`);
  }
  const reference = /^var\((--[\w-]+)\)$/.exec(value);
  return reference ? resolveColor(reference[1]) : value;
}

describe('弱い文字の色', () => {
  it.each(['--color-canvas', '--color-surface'])(
    '`--color-fg-subtle` は、`%s` の上で 4.5:1 以上にする。',
    (ground) => {
      const text = greyLuminance(resolveColor('--color-fg-subtle'));
      const background = greyLuminance(resolveColor(ground));

      expect((text + 0.05) / (background + 0.05)).toBeGreaterThanOrEqual(4.5);
    },
  );

  it('文字の色に、`neutral-500` と `neutral-600` のクラスを使わない。', () => {
    // アイコンの色は、地との比が 3:1 を超えればよいため、ファイルごとの数を許可する。
    // ここに足してよいのは、アイコンの色だけである。
    const iconUses: Record<string, number> = {
      'components/documents/DocumentListContainer.tsx': 1,
      'components/documents/FolderScopeBar.tsx': 1,
      'components/documents/OwnedFolderTree.tsx': 1,
      'components/documents/bulk/BulkActionBar.tsx': 1,
      'components/folders/tree/FolderTree.tsx': 1,
      'components/revisions/RevisionHistoryPanel.tsx': 2,
    };
    const found = Object.fromEntries(
      sourceFiles.flatMap((path) => {
        const count = readFileSync(path, 'utf8').match(
          /(?:text|placeholder)-neutral-[56]00/g,
        )?.length;
        return count ? [[relative(sourceRoot, path), count] as const] : [];
      }),
    );

    expect(sourceFiles.length).toBeGreaterThan(100);
    expect(found).toEqual(iconUses);
  });

  it('`neutral-500` と `neutral-600` の色を、変数の参照や直書きで使わない。', () => {
    const found = sourceFiles.filter((path) =>
      /var\(--color-neutral-[56]00\)|#(?:737373|525252)\b/i.test(
        readFileSync(path, 'utf8'),
      ),
    );

    expect(found.map((path) => relative(sourceRoot, path))).toEqual([]);
  });
});

describe('主要ボタンのホバーの色', () => {
  it('`--color-primary-hover` は、`blue-700` にする。', () => {
    expect(resolveColor('--color-primary-hover')).toBe(
      resolveColor('--color-blue-700'),
    );
  });

  it('ホバーの地に、白い文字との比が 4.5:1 に届かない `blue-500` を使わない。', () => {
    // 不透明度を付けた薄い地 (`blue-500/20` など) は、白い文字を載せないため対象にしない。
    const found = sourceFiles.filter((path) =>
      /hover:bg-blue-500(?![\d/])/.test(readFileSync(path, 'utf8')),
    );

    expect(found.map((path) => relative(sourceRoot, path))).toEqual([]);
  });
});

describe('戻せない操作のボタンの色', () => {
  it.each([
    ['--color-danger-solid', '--color-red-600'],
    ['--color-danger-solid-hover', '--color-red-700'],
  ])(
    '`%s` は、白い文字との比が 4.5:1 以上の `%s` にする。',
    (role, standard) => {
      expect(resolveColor(role)).toBe(resolveColor(standard));
    },
  );
});

describe('主要ボタンの地の色', () => {
  it.each([['migrate.astro', 2]])(
    '%s の主要ボタンは、青の地と白の文字にする。',
    (name, count) => {
      const page = readFileSync(join(sourceRoot, 'pages', name), 'utf8');
      // 形が同じ要素を主要ボタンとみなし、要素ごとに色の指定を確かめる。
      const buttons = Array.from(
        page.matchAll(/class="(inline-flex [^"]*)"/g),
        (match) => match[1].split(' '),
      );

      expect(buttons).toHaveLength(count);
      for (const classes of buttons) {
        expect(classes).toEqual(
          expect.arrayContaining([
            'bg-primary',
            'text-white',
            'hover:bg-primary-hover',
          ]),
        );
      }
    },
  );

  it.each(['404.astro', '500.astro'])(
    '%s の主要ボタンは、共通の主要ボタンの見た目を使う。',
    (name) => {
      const page = readFileSync(join(sourceRoot, 'pages', name), 'utf8');

      expect(page).toContain(
        `<a href="/" class:list={buttonClass('primary')}>`,
      );
    },
  );
});

describe('併用しない色', () => {
  it('`red` と `emerald` に寄せて、`rose` と `green` のクラスを使わない。', () => {
    const offenders = sourceFiles
      .filter((path) => /-(?:rose|green)-\d/.test(readFileSync(path, 'utf8')))
      .map((path) => relative(sourceRoot, path));

    expect(offenders).toEqual([]);
  });
});
