import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

/**
 * 検査する `global.css` の内容。
 *
 * Vitest は CSS の import (`?raw` を含む) を空の文字列に置き換えるため、ファイルから直接読む。
 */
const globalCss = readFileSync(
  new URL('../global.css', import.meta.url),
  'utf8',
);

/**
 * CSS の文字列からコメントを取り除く。
 *
 * @param css - CSS の文字列。
 * @returns コメントを除いた文字列。
 */
function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/**
 * 指定した名前の `@keyframes` で動かすプロパティの名前を集める。
 *
 * @param css - コメントを除いた CSS の文字列。
 * @param name - `@keyframes` の名前。
 * @returns プロパティの名前の集合。`@keyframes` が無い場合は空の集合。
 */
function collectAnimatedProperties(css: string, name: string): Set<string> {
  const keyframesPattern = new RegExp(
    `@keyframes\\s+${name}\\s*\\{((?:[^{}]*\\{[^{}]*\\})*)[^{}]*\\}`,
  );
  const body = keyframesPattern.exec(css)?.[1] ?? '';
  const properties = new Set<string>();
  for (const match of body.matchAll(/([a-z-]+)\s*:/g)) {
    properties.add(match[1]);
  }
  return properties;
}

/** CSS の規則 1 つ分のセレクタと宣言。 */
interface CssRule {
  /** セレクタの一覧 (`,` で区切ったもの)。 */
  selectors: string[];
  /** 宣言の一覧 (`;` で区切ったもの)。 */
  declarations: string[];
}

/**
 * 規則を記述順に集める。`@keyframes` の中は対象外とする。
 *
 * `@media` などの入れ子の中の規則も、外側の規則と同じ一覧に記述順で並べる。
 *
 * @param css - コメントを除いた CSS の文字列。
 * @returns 規則の一覧。
 */
function collectRules(css: string): CssRule[] {
  const withoutKeyframes = css.replace(
    /@keyframes\s+[\w-]+\s*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g,
    '',
  );
  const rules: CssRule[] = [];
  for (const match of withoutKeyframes.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = match[1]
      .split(',')
      .map((selector) => selector.trim())
      .filter((selector) => selector.length > 0);
    const declarations = match[2]
      .split(';')
      .map((declaration) => declaration.trim())
      .filter((declaration) => declaration.length > 0);
    rules.push({ selectors, declarations });
  }
  return rules;
}

/**
 * 規則が指定のプロパティを宣言しているかを判定する。
 *
 * @param rule - 規則。
 * @param property - プロパティの名前。
 * @returns 宣言していれば `true`。
 */
function declaresProperty(rule: CssRule, property: string): boolean {
  return rule.declarations.some(
    (declaration) => declaration.split(':')[0].trim() === property,
  );
}

/**
 * 指定した名前で始まる at ルール (`@media (prefers-reduced-motion: reduce)` など) の中身を、括弧の対応で切り出す。
 *
 * @param css - コメントを除いた CSS の文字列。
 * @param prelude - at ルールの頭の文字列。
 * @returns at ルールごとの中身の一覧。
 */
function collectAtRuleBodies(css: string, prelude: RegExp): string[] {
  const bodies: string[] = [];
  for (const match of css.matchAll(new RegExp(prelude.source, 'g'))) {
    const start = css.indexOf('{', match.index);
    let depth = 0;
    for (let index = start; index < css.length; index += 1) {
      if (css[index] === '{') {
        depth += 1;
      } else if (css[index] === '}') {
        depth -= 1;
        if (depth === 0) {
          bodies.push(css.slice(start + 1, index));
          break;
        }
      }
    }
  }
  return bodies;
}

describe('全体のスタイル (`global.css`)', () => {
  it('題名を固定するバーがある画面は、移動先の上の余白をヘッダーとバーの合計より大きくする。', () => {
    const rules = collectRules(stripComments(globalCss));
    const padding = rules.find(
      (rule) =>
        rule.selectors.includes('html:has([data-pinned-title])') &&
        declaresProperty(rule, 'scroll-padding-top'),
    );
    const rem = Number(
      /scroll-padding-top:\s*([\d.]+)rem/.exec(
        padding?.declarations.join(';') ?? '',
      )?.[1],
    );
    // ヘッダー 57px とバー 40px の合計より大きくする。
    expect(rem * 16).toBeGreaterThan(97);
    /** 空白をそろえたセレクタで、バーがある画面の規則の宣言を返す。 */
    const declarationsOf = (selector: string) =>
      rules.find(
        (rule) => rule.selectors.join(', ').replace(/\s+/g, ' ') === selector,
      )?.declarations;

    // `scroll-padding` に足し合わされないよう、行の要素の余白は外す。
    expect(
      declarationsOf(
        'html:has([data-pinned-title]) :is(.line-anchor, [data-line], [data-line-start], .code-line)',
      ),
    ).toContain('scroll-margin-top: 0');
    // ヘッダーとバーの中の要素は、余白を打ち消して、フォーカスでページが動かないようにする。
    expect(
      declarationsOf(
        'html:has([data-pinned-title]) :is([data-site-header], [data-pinned-title]) *',
      ),
    ).toContain(`scroll-margin-top: -${rem}rem`);
    // 内部でスクロールする目次の一覧には、負の余白を当てない。
    expect(
      declarationsOf('html:has([data-pinned-title]) [data-pinned-title] nav *'),
    ).toContain('scroll-margin-top: 0');
  });

  it('保存のボタンを固定する画面は、上の余白を取り、固定した行の中では打ち消す。', () => {
    const rules = collectRules(stripComments(globalCss));
    /** 空白をそろえたセレクタで、規則の宣言を返す。 */
    const declarationsOf = (selector: string) =>
      rules.find(
        (rule) => rule.selectors.join(', ').replace(/\s+/g, ' ') === selector,
      )?.declarations;

    expect(declarationsOf('html:has([data-edit-bar])')).toContain(
      'scroll-padding-top: 10rem',
    );
    expect(
      declarationsOf(
        'html:has([data-edit-bar]) :is([data-site-header], [data-edit-actions]) *',
      ),
    ).toContain('scroll-margin-top: -10rem');
    // 題名の欄まで打ち消すのは、行の全体を固定する 640px 以上だけにする。
    expect(
      collectAtRuleBodies(
        stripComments(globalCss),
        /@media \(min-width: 40rem\)/,
      ).some((body) => body.includes('[data-edit-bar] *')),
    ).toBe(true);
    expect(
      declarationsOf(
        'html:has([data-edit-bar]) :is(.line-anchor, [data-line], [data-line-start], .code-line)',
      ),
    ).toContain('scroll-margin-top: 0');
  });

  it('公開の操作を下端に固定する画面は、下の余白を取り、固定した欄の中では打ち消す。', () => {
    const rules = collectRules(stripComments(globalCss));
    /** 空白をそろえたセレクタで、規則の宣言を返す。 */
    const declarationsOf = (selector: string) =>
      rules.find(
        (rule) => rule.selectors.join(', ').replace(/\s+/g, ' ') === selector,
      )?.declarations;

    expect(declarationsOf('html:has([data-publish-bar])')).toContain(
      'scroll-padding-bottom: calc(var(--publish-bar-height, 11rem) + 0.5rem)',
    );
    expect(
      declarationsOf('html:has([data-publish-bar]) [data-publish-bar] *'),
    ).toContain(
      'scroll-margin-bottom: calc(-0.5rem - var(--publish-bar-height, 11rem))',
    );
  });

  it('閲覧ページの表、コード、図は、900px 以上の画面でだけ本文より広げる。', () => {
    const bodies = collectAtRuleBodies(
      stripComments(globalCss),
      /@media screen and \(min-width: 56\.25rem\)/,
    );
    /** 空白をそろえたセレクタが、表などを広げる規則のものかを返す。 */
    const isWideRule = (rule: CssRule) =>
      rule.selectors.join(', ').replace(/\s+/g, ' ') ===
      '.viewer-article > :is(pre:not([data-render-source]), .table-container, .mermaid-block)';
    const rule = bodies.flatMap((body) => collectRules(body)).find(isWideRule);
    // 本文 640px の左右に 6rem (96px) ずつ広げて、832px にする。
    expect(rule?.declarations).toContain('margin-inline: -6rem');
    // メディアクエリの外に、同じ規則を置かない。
    expect(
      collectRules(stripComments(globalCss)).filter(isWideRule),
    ).toHaveLength(1);
  });

  it('画像だけの段落は、900px 以上の画面で、本文の幅を下限にして画像の幅まで広げる。', () => {
    const rule = collectAtRuleBodies(
      stripComments(globalCss),
      /@media screen and \(min-width: 56\.25rem\)/,
    )
      .flatMap((body) => collectRules(body))
      .find((candidate) =>
        candidate.selectors.includes('.viewer-article > p[data-image-block]'),
      );

    expect(rule?.declarations).toEqual(
      expect.arrayContaining([
        'left: 50%',
        'width: max-content',
        'min-width: 100%',
        'max-width: 52rem',
        'transform: translateX(-50%)',
      ]),
    );
    // 画像の余白の相殺と、本文の先頭の要素の余白を変えない。
    expect(rule?.declarations.join(';')).not.toMatch(/margin|display/);
    // 段落の中の画像とリンクには、指定を足さない。余白の相殺と、押せる範囲が変わるためである。
    expect(
      collectRules(stripComments(globalCss)).filter((candidate) =>
        candidate.selectors.some((selector) =>
          /\[data-image-block\]\S*\s+\S/.test(selector),
        ),
      ),
    ).toEqual([]);
  });

  it('変更履歴の差分は、広い画面で 896px まで広げ、画面の左右には余白を残す。', () => {
    const rule = collectAtRuleBodies(
      stripComments(globalCss),
      /@media screen and \(min-width: 43rem\)/,
    )
      .flatMap((body) => collectRules(body))
      .find((candidate) =>
        candidate.selectors.includes('.revision-history-frame'),
      );
    expect(rule?.declarations).toContain(
      'margin-inline: calc(50% - min(28rem, 50vw - 0.75rem))',
    );
  });

  describe('タッチ操作の端末での入力欄の文字サイズ', () => {
    const css = stripComments(globalCss);
    const bodies = collectAtRuleBodies(css, /@media\s*\(pointer:\s*coarse\)/);

    it('`pointer: coarse` の中で、入力欄、選択欄、複数行の入力欄を 16px にする。', () => {
      expect(bodies).toHaveLength(1);
      const body = bodies[0];
      expect(body).toMatch(/\binput:not\(/);
      expect(body).toMatch(/\bselect:not\(/);
      expect(body).toMatch(/\btextarea:not\(/);
      expect(body).toMatch(/font-size:\s*16px/);
    });

    it('文字を入力しない `input` と、除外の印を付けた要素は対象にしない。', () => {
      const body = bodies[0];
      for (const type of ['checkbox', 'radio', 'file', 'range', 'hidden']) {
        expect(body).toContain(`[type='${type}']`);
      }
      expect(body).toContain('[data-keep-font-size]');
    });

    it('Tailwind のユーティリティに勝つよう、レイヤーの外に置く。', () => {
      const index = css.indexOf('@media (pointer: coarse)');
      expect(index).toBeGreaterThanOrEqual(0);
      const before = css.slice(0, index);
      const depth =
        (before.match(/\{/g) ?? []).length - (before.match(/\}/g) ?? []).length;
      expect(depth).toBe(0);
      expect(css).not.toMatch(/maximum-scale/);
    });
  });

  describe('押せる要素のカーソル', () => {
    const css = stripComments(globalCss);
    const pointerSelectors = collectRules(css)
      .filter((rule) =>
        rule.declarations.some(
          (declaration) => declaration.replace(/\s/g, '') === 'cursor:pointer',
        ),
      )
      .flatMap((rule) => rule.selectors);

    it.each([
      'a[href]',
      'button:not(:disabled)',
      'summary',
      'select:not(:disabled)',
      'label[for]',
      "[role='button']:not([aria-disabled='true'])",
      "[role='tab']:not([aria-disabled='true'])",
      "[role='menuitem']:not([aria-disabled='true'])",
      "input[type='checkbox']:not(:disabled)",
    ])('%s に指の形のカーソルを設定。', (selector) => {
      expect(pointerSelectors).toContain(selector);
    });

    it('無効なボタンには、指の形のカーソルを設定しない。', () => {
      expect(pointerSelectors).not.toContain('button');
    });
  });

  describe('行のハイライトの点滅 (`line-pulse`)', () => {
    const css = stripComments(globalCss);

    it('点滅で動かすプロパティに、ハイライトの規則が `!important` を付けない。', () => {
      // 作成者の `!important` はアニメーションより優先されるため、付けると点滅が表示されない。
      const animatedProperties = collectAnimatedProperties(css, 'line-pulse');
      expect(animatedProperties.size).toBeGreaterThan(0);

      const rules = collectRules(css).filter((rule) =>
        rule.selectors.some((selector) =>
          /\.line-highlight(?![\w-])/.test(selector),
        ),
      );
      expect(
        rules.some((rule) =>
          rule.declarations.some(
            (declaration) =>
              declaration.startsWith('animation') &&
              declaration.includes('line-pulse'),
          ),
        ),
      ).toBe(true);

      const conflicts = rules.flatMap((rule) =>
        rule.declarations
          .filter((declaration) => {
            const property = declaration.split(':')[0].trim();
            return (
              animatedProperties.has(property) &&
              declaration.includes('!important')
            );
          })
          .map(
            (declaration) => `${rule.selectors.join(', ')} { ${declaration} }`,
          ),
      );
      expect(conflicts).toEqual([]);
    });

    it('コード行のハイライトの背景色は、コード行の他の背景色の規則より後に置く。', () => {
      // `!important` を使わないため、同じ詳細度の `.code-line:hover` や `.code-line.inserted` には記述順で勝つ。
      const rules = collectRules(css);
      const highlightIndex = rules.findLastIndex(
        (rule) =>
          rule.selectors.includes('.code-line.line-highlight') &&
          declaresProperty(rule, 'background-color'),
      );
      expect(highlightIndex).toBeGreaterThanOrEqual(0);

      const competingIndexes = rules.flatMap((rule, index) =>
        declaresProperty(rule, 'background-color') &&
        rule.selectors.some(
          (selector) =>
            selector.includes('.code-line') &&
            !selector.includes('line-highlight'),
        )
          ? [index]
          : [],
      );
      expect(competingIndexes.length).toBeGreaterThan(0);
      expect(
        competingIndexes.filter((index) => index > highlightIndex),
      ).toEqual([]);
    });

    it('点滅は始まりの値だけを持ち、要素ごとのハイライトの背景色へ戻る。', () => {
      const keyframes =
        /@keyframes\s+line-pulse\s*\{((?:[^{}]*\{[^{}]*\})*)[^{}]*\}/.exec(css);
      expect(keyframes).not.toBeNull();
      const selectors = Array.from(
        (keyframes?.[1] ?? '').matchAll(/([^{}]+)\{/g),
        (match) => match[1].trim(),
      );
      expect(selectors).toEqual(['from']);
    });

    it('ハイライトの規則は、余白と位置を変えない。', () => {
      // 余白を書き換えると、箇条書きの字下げと、行のアンカーの位置がずれる。
      const changes = collectRules(css)
        .filter((rule) =>
          rule.selectors.some((selector) =>
            /\.line-highlight(?![\w-])/.test(selector),
          ),
        )
        .flatMap((rule) =>
          rule.declarations
            .filter((declaration) =>
              /^(?:margin|padding|left|top|inset|translate|transform)(?:-[a-z]+)*\s*:/.test(
                declaration,
              ),
            )
            .map(
              (declaration) =>
                `${rule.selectors.join(', ')} { ${declaration} }`,
            ),
        );
      expect(changes).toEqual([]);
    });

    it('動きを減らす設定でも、ハイライトの点滅を止めない。', () => {
      // 背景色の変化だけで移動を伴わないため、止める必要は無い。
      const reducedMotionBodies = collectAtRuleBodies(
        css,
        /@media[^{]*prefers-reduced-motion/,
      );
      expect(
        reducedMotionBodies.filter(
          (body) =>
            body.includes('line-highlight') || body.includes('line-pulse'),
        ),
      ).toEqual([]);
    });
  });
});

describe('地と書体の指定 (`global.css`)', () => {
  const css = stripComments(globalCss);
  // 印刷用の上書きを除いた、画面用の CSS。`@import` などの文は、直後のセレクタに混ざるため除く。
  const screenCss = collectAtRuleBodies(css, /@media\s+print/)
    .reduce((rest, body) => rest.replace(body, ''), css)
    .replace(/@(?:import|plugin)[^;{]*;/g, '');
  const rootRules = collectRules(screenCss).filter((rule) =>
    rule.selectors.some((selector) =>
      /(?:^|[\s(])(?:html|body|:root)(?![\w-])/.test(selector),
    ),
  );

  it('画面用の CSS に、根の要素の規則がある。', () => {
    // 抽出が空のまま、次の検査が成功するのを防ぐ。
    expect(rootRules.length).toBeGreaterThan(0);
  });

  it.each(['background-color', 'background', 'color', 'font-family', 'font'])(
    '画面用の規則は、`html`、`body`、`:root` の %s を指定しない。',
    (property) => {
      // 地と書体はレイアウトのクラスで指定する。ここでも指定すると、片方が描画に使われない。
      expect(
        rootRules.filter((rule) => declaresProperty(rule, property)),
      ).toEqual([]);
    },
  );
});

describe('役割の変数 (`global.css`)', () => {
  const css = stripComments(globalCss);
  const themeBodies = collectAtRuleBodies(css, /@theme\s+static\s*\{/);

  it.each([
    '--color-canvas',
    '--color-surface',
    '--color-surface-strong',
    '--color-code',
    '--color-line',
    '--color-line-strong',
    '--color-heading',
    '--color-fg',
    '--color-fg-muted',
    '--color-fg-subtle',
    '--color-accent',
    '--color-primary',
    '--color-primary-hover',
    '--color-danger',
    '--color-danger-solid',
    '--color-danger-solid-hover',
    '--color-warning',
    '--color-success',
    '--color-focus',
    '--radius-control',
    '--radius-surface',
  ])('`%s` を、使うクラスが無くても出力する `@theme` に定義する。', (name) => {
    expect(themeBodies).toHaveLength(1);
    expect(themeBodies[0]).toMatch(new RegExp(`(?<![\\w-])${name}:\\s*[^;]+;`));
  });

  it.each([
    ['--radius-control', 'var(--radius-md)'],
    ['--radius-surface', 'var(--radius-lg)'],
  ])('`%s` は、`%s` (部品は 6px、面は 8px) にする。', (name, value) => {
    expect(themeBodies[0]).toContain(`${name}: ${value};`);
  });

  it('参照する色の変数は、すべて `@theme` か Tailwind の標準の色に定義がある。', () => {
    const tailwindTheme = readFileSync(
      createRequire(import.meta.url).resolve('tailwindcss/theme.css'),
      'utf8',
    );
    const defined = new Set(
      Array.from(
        `${tailwindTheme}\n${themeBodies.join('\n')}`.matchAll(
          /(--color-[\w-]+)\s*:/g,
        ),
        (match) => match[1],
      ),
    );
    const referenced = Array.from(
      css.matchAll(/var\(\s*(--color-[\w-]+)/g),
      (match) => match[1],
    );

    expect(referenced.length).toBeGreaterThan(0);
    expect(referenced.filter((name) => !defined.has(name))).toEqual([]);
  });

  it('画面用の規則は、無彩色を直書きせず、変数を参照する。', () => {
    const screenCss = [
      ...themeBodies,
      ...collectAtRuleBodies(css, /@media\s+print/),
    ].reduce((rest, body) => rest.replace(body, ''), css);

    expect(screenCss).toContain('.line-anchor');
    expect(screenCss).not.toContain('--color-zinc-');
    expect(screenCss).not.toMatch(
      /#(?:fafafa|f4f4f5|e4e4e7|d4d4d8|a1a1aa|71717a|52525b|3f3f46|27272a|18181b|09090b|121215)\b|rgba?\(\s*9\s*,\s*9\s*,\s*11\b/i,
    );
  });
});

describe('行内コードのスタイル (`global.css`)', () => {
  const css = stripComments(globalCss);

  it('`prose` が行内コードの前後に足すバッククォートを消す。', () => {
    const rule = collectRules(css).find((candidate) =>
      candidate.selectors.includes('.prose code::before'),
    );

    expect(rule?.selectors).toContain('.prose code::after');
    expect(rule?.declarations).toContain('content: none');
  });

  it('`prose` の規則に勝つよう、バッククォートを消す規則をレイヤーの外に置く。', () => {
    const index = css.indexOf('.prose code::before');
    expect(index).toBeGreaterThanOrEqual(0);
    const before = css.slice(0, index);
    const depth =
      (before.match(/\{/g) ?? []).length - (before.match(/\}/g) ?? []).length;

    expect(depth).toBe(0);
  });
});

describe('引用のスタイル (`global.css`)', () => {
  const css = stripComments(globalCss);

  it('引用を斜体にしない。', () => {
    const rule = collectRules(css).find((candidate) =>
      candidate.selectors.includes('.prose blockquote'),
    );

    expect(rule?.declarations).toContain('font-style: normal');
  });

  it('`prose` が引用の前後に足す引用符を消す。', () => {
    const rule = collectRules(css).find((candidate) =>
      candidate.selectors.includes('.prose blockquote p::before'),
    );

    expect(rule?.selectors).toContain('.prose blockquote p::after');
    expect(rule?.declarations).toContain('content: none');
  });
});

describe('本文の見出しの階層 (`global.css`)', () => {
  const css = stripComments(globalCss);
  const wideCss = collectAtRuleBodies(css, /@media \(min-width: 40rem\)/).join(
    '\n',
  );

  /** 指定したセレクタの規則にある、宣言の値を返す。 */
  const valueOf = (source: string, selector: string, property: string) =>
    collectRules(source)
      .filter(
        (rule) => rule.selectors.join(', ').replace(/\s+/g, ' ') === selector,
      )
      .flatMap((rule) => rule.declarations)
      .map((declaration) => declaration.split(':'))
      .find(([name]) => name.trim() === property)?.[1]
      .trim();

  it.each([
    ['640px 未満', () => css, 22],
    ['640px 以上', () => wideCss, 28],
  ])(
    '%sの画面では、本文の見出しを題名より小さくし、段ごとに小さくする。',
    (_width, source, titleSize) => {
      const sizes = ['h1', 'h2', 'h3'].map(
        (name) =>
          parseFloat(
            valueOf(source(), `.markdown-typography ${name}`, 'font-size') ??
              '',
          ) * 16,
      );

      expect(sizes[0]).toBeLessThan(titleSize);
      expect(sizes[0]).toBeGreaterThan(sizes[1]);
      expect(sizes[1]).toBeGreaterThan(sizes[2]);
    },
  );

  it('行を指した h3 の左の線は、行のハイライトの `!important` に勝って隠れる。', () => {
    expect(
      valueOf(
        css,
        '.markdown-typography h3.line-highlight',
        'border-left-color',
      ),
    ).toBe('transparent !important');
  });

  it('h4 から h6 は、小さい補助の色の文字にする。', () => {
    const selector = '.markdown-typography :is(h4, h5, h6)';
    expect(valueOf(css, selector, 'font-size')).toBe('0.875rem');
    expect(valueOf(css, selector, 'color')).toBe('var(--color-fg-muted)');
  });

  it('箇条書きの項目の中の段落と入れ子の箇条書きの余白を、0.5em にする。', () => {
    const selector = '.markdown-typography li > :is(p, ul, ol)';
    expect(valueOf(css, selector, 'margin-top')).toBe('0.5em');
    expect(valueOf(css, selector, 'margin-bottom')).toBe('0.5em');
  });

  it('引用は、左の線と補助の文字色で区別する。', () => {
    const selector = '.markdown-typography blockquote';
    expect(valueOf(css, selector, 'border-left')).toBe(
      '3px solid var(--color-line-strong)',
    );
    expect(valueOf(css, selector, 'color')).toBe('var(--color-fg-muted)');
  });

  it('本文の先頭の要素の上の余白は、公開前のプレビューの包みの中でも空けない。', () => {
    const rule = collectRules(css).find((candidate) =>
      candidate.selectors.includes(
        '.markdown-typography > [data-preview-root] > :first-child',
      ),
    );

    expect(rule?.declarations).toContain('margin-top: 0');
    expect(rule?.selectors.join(', ').replace(/\s+/g, ' ')).toContain(
      '.markdown-typography > :is(:first-child, h1[data-title-heading] + *)',
    );
  });

  it('h1 と h2 は下線の太さ、h3 は左の線で区別する。', () => {
    expect(
      valueOf(
        css,
        '.markdown-typography :is(h1, h2):not(.sr-only)',
        'border-bottom',
      ),
    ).toBe('1px solid var(--color-line-strong)');
    expect(
      valueOf(
        css,
        '.markdown-typography h1:not(.sr-only)',
        'border-bottom-width',
      ),
    ).toBe('2px');
    expect(valueOf(css, '.markdown-typography h3', 'border-left')).toBe(
      '3px solid var(--color-line-strong)',
    );
    // 行番号のアンカーは、線の幅だけ外へずらす。
    expect(
      valueOf(css, '.markdown-typography h3 > .line-anchor', 'margin-left'),
    ).toBe('-3px');
  });
});

describe('横にはみ出した表の陰影 (`global.css`)', () => {
  const css = stripComments(globalCss);
  const screenRules = collectAtRuleBodies(css, /@media screen(?= \{)/).flatMap(
    (body) => collectRules(body),
  );

  it('画面でだけ、続きがある側の陰影を表示する。', () => {
    const rule = screenRules.find(
      (candidate) =>
        candidate.selectors.join(', ').replace(/\s+/g, ' ') ===
        '.table-container.has-more-left::before, .table-container.has-more-right::after',
    );

    expect(rule?.declarations).toContain('opacity: 1');
  });

  it('陰影は、表の操作を遮らない。', () => {
    const rule = screenRules.find((candidate) =>
      candidate.selectors.includes('.table-container::after'),
    );

    expect(rule?.declarations).toContain('pointer-events: none');
    expect(rule?.declarations).toContain('opacity: 0');
    expect(rule?.declarations).toContain("content: ''");
  });

  it.each([
    ['.table-container::before', 'left: 0', 'to right'],
    ['.table-container::after', 'right: 0', 'to left'],
  ])('%s の陰影は、表の端から内側へ薄くする。', (selector, side, direction) => {
    const rule = screenRules.find(
      (candidate) => candidate.selectors.join(', ') === selector,
    );

    expect(rule?.declarations).toContain(side);
    expect(rule?.declarations.join(';')).toContain(
      `linear-gradient(${direction},`,
    );
  });
});

describe('コードブロックのスタイル (`global.css`)', () => {
  const css = stripComments(globalCss);

  it('行内コード用の背景、余白、角丸を、`pre` の中の `code` に当てない。', () => {
    const rule = collectRules(css).find((candidate) =>
      candidate.selectors.includes('.prose pre code'),
    );

    expect(rule?.declarations).toEqual([
      'background-color: transparent',
      'padding: 0',
      'border-radius: 0',
    ]);
  });

  it('言語の指定が無いコードブロックの文字色、大きさ、行の高さを、言語の指定があるブロックと揃える。', () => {
    const rule = collectRules(css).find((candidate) =>
      candidate.selectors.includes("code[class*='language-']"),
    );

    // 印刷用の `article.prose pre code` に勝たないよう、セレクタ全体を `:where` に入れて詳細度を 0 にする。
    // `code-highlight` の無い `code` は、公開前のプレビューのように `pre` の指定を引き継ぐため対象にしない。
    expect(rule?.selectors).toEqual([
      "code[class*='language-']",
      ":where(.prose pre code.code-highlight:not([class*='language-']))",
    ]);
    expect(rule?.declarations).toEqual([
      'color: var(--color-fg)',
      'font-size: 0.875rem',
      'line-height: 1.5',
    ]);
  });

  it('本文のクラスの指定に勝つよう、打ち消す規則をレイヤーの外に置く。', () => {
    const index = css.search(/^\.prose pre code\s*\{/m);
    expect(index).toBeGreaterThanOrEqual(0);
    const before = css.slice(0, index);
    const depth =
      (before.match(/\{/g) ?? []).length - (before.match(/\}/g) ?? []).length;

    expect(depth).toBe(0);
  });
});

describe('本文の折り返しのスタイル (`global.css`)', () => {
  const css = stripComments(globalCss);

  /** 指定のセレクタを持つ、最初の規則の宣言を返す。 */
  const declarationsOf = (selector: string): string[] | undefined =>
    collectRules(css).find((rule) => rule.selectors.includes(selector))
      ?.declarations;

  it('区切りの無い長い URL と文字列を、本文の幅で折り返す。', () => {
    expect(declarationsOf('.prose')).toEqual(['overflow-wrap: anywhere']);
  });

  it('表のセルは、列が文字単位まで縮まない折り返しにする。', () => {
    expect(declarationsOf('.prose td')).toEqual(['overflow-wrap: break-word']);
    expect(declarationsOf('.prose th')).toEqual(['overflow-wrap: break-word']);
  });

  it('図の中の文字は、図の描画で測った幅のまま折り返さない。', () => {
    expect(declarationsOf('.prose .mermaid-rendered')).toEqual([
      'overflow-wrap: normal',
    ]);
  });

  it.each(['.prose {', '.prose th,', '.prose .mermaid-rendered {'])(
    '本文のクラスに勝つよう、`%s` の規則をレイヤーと `@media` の外に置く。',
    (head) => {
      const index = css.indexOf(`\n${head}`);
      expect(index).toBeGreaterThanOrEqual(0);
      const before = css.slice(0, index);
      const depth =
        (before.match(/\{/g) ?? []).length - (before.match(/\}/g) ?? []).length;

      expect(depth).toBe(0);
    },
  );
});

describe('本文の表の列の幅 (`global.css`)', () => {
  const css = stripComments(globalCss);

  /** 指定の `@media` の中で、指定のセレクタを持つ規則の宣言を集める。 */
  const declarationsIn = (prelude: RegExp, selector: string): string[] =>
    collectAtRuleBodies(css, prelude)
      .flatMap((body) => collectRules(body))
      .filter((rule) => rule.selectors.includes(selector))
      .flatMap((rule) => rule.declarations);

  const screen = /@media\s+screen\s*\{/;
  const narrow = /@media\s+screen\s+and\s*\(max-width:\s*640px\)/;
  const wideTable = '.table-scroll table:has(th:nth-child(4))';

  it.each(['.table-scroll th', '.table-scroll td'])(
    '`%s` に最小の幅を持たせ、1 字ずつの折り返しを防ぐ。',
    (selector) => {
      expect(declarationsIn(screen, selector)).toEqual(['min-width: 4em']);
    },
  );

  it('狭い画面の 4 列以上の表は、内容の幅まで広げて横に送る。', () => {
    expect(declarationsIn(narrow, wideTable)).toEqual([
      'width: max-content',
      'min-width: 100%',
    ]);
  });

  it.each([`${wideTable} th`, `${wideTable} td`])(
    '`%s` の幅に上限を置き、長い文章の列は折り返す。',
    (selector) => {
      expect(declarationsIn(narrow, selector)).toEqual(['max-width: 16em']);
    },
  );
});

describe('数式のスタイル (`global.css`)', () => {
  const css = stripComments(globalCss);

  it('別行立ての数式は、描画後の MathML の文字を本文より大きくする。', () => {
    // 数式のフォントは本文のゴシック体より字面が小さく、別行立てで独立すると小さく見える。
    // 描画前と失敗時の原文 (`div.math-display` の文字) には効かせないよう、`math` の要素に指定する。
    const fontSizes = collectRules(css)
      .filter((rule) => rule.selectors.includes('.math-display math'))
      .flatMap((rule) =>
        rule.declarations
          .map((declaration) => /^font-size:\s*([\d.]+)em$/.exec(declaration))
          .filter((match): match is RegExpExecArray => match !== null)
          .map((match) => Number(match[1])),
      );

    expect(fontSizes).toHaveLength(1);
    expect(fontSizes[0]).toBeGreaterThan(1);
  });

  it('行内の数式は、本文の幅を上限とし、超える分を横のスクロールにする。', () => {
    // 区切る位置の無い長い式が、本文の外へはみ出して読めなくなるのを防ぐ。
    const declarations = collectRules(css)
      .filter((rule) => rule.selectors.includes('.math-inline math'))
      .flatMap((rule) => rule.declarations);

    expect(declarations).toContain('max-width: 100%');
    expect(declarations).toContain('overflow-x: auto');
  });

  it('モバイルの別行立ての数式のアンカーの位置は、基本の規則より後に置く。', () => {
    // 同じ詳細度のため、`@media` の規則が先にあると、後の基本の規則に上書きされて効かない。
    const selector = '.math-container > .line-anchor';
    const mobileBodies = collectAtRuleBodies(
      css,
      /@media\s*\(max-width:\s*640px\)/,
    ).filter((body) => body.includes(selector));
    expect(mobileBodies).toHaveLength(1);
    const mobileDeclarations = collectRules(mobileBodies[0]).find((rule) =>
      rule.selectors.includes(selector),
    )?.declarations;
    expect(mobileDeclarations).toBeDefined();

    const rules = collectRules(css);
    const mobileIndex = rules.findIndex(
      (rule) =>
        rule.selectors.includes(selector) &&
        rule.declarations.join(';') === mobileDeclarations?.join(';'),
    );
    const baseIndexes = rules.flatMap((rule, index) =>
      index !== mobileIndex &&
      rule.selectors.includes(selector) &&
      declaresProperty(rule, 'margin-top')
        ? [index]
        : [],
    );
    expect(baseIndexes.length).toBeGreaterThan(0);
    expect(baseIndexes.filter((index) => index > mobileIndex)).toEqual([]);
  });
});

describe('印刷のスタイル (`global.css`)', () => {
  const css = stripComments(globalCss);
  const printBodies = collectAtRuleBodies(css, /@media\s+print/);

  it('印刷用の規則は `@media print` に 1 か所だけ置く。', () => {
    expect(printBodies).toHaveLength(1);
  });

  /** 指定した規則の一覧から、指定の接頭辞を持つ独自プロパティの値を集める。後の指定が勝つ。 */
  const customProperties = (
    rules: CssRule[],
    prefix: string,
  ): Map<string, string> =>
    new Map(
      rules
        .flatMap((rule) => rule.declarations)
        .filter((declaration) => declaration.startsWith(prefix))
        .map((declaration) => {
          const colon = declaration.indexOf(':');
          return [
            declaration.slice(0, colon).trim(),
            declaration.slice(colon + 1).trim(),
          ] as const;
        }),
    );

  /** 印刷用の `:root` で上書きした、役割の色の変数。 */
  const printColors = customProperties(
    collectRules(printBodies[0] ?? '').filter(
      (rule) => rule.selectors.join() === ':root',
    ),
    '--color-',
  );

  /** `#rgb` か `#rrggbb` の色の相対輝度を返す。 */
  const luminance = (hex: string): number => {
    const digits =
      hex.length === 4
        ? Array.from(hex.slice(1), (digit) => digit + digit)
        : (hex.slice(1).match(/../g) ?? []);
    const [red, green, blue] = digits.map((pair) => {
      const channel = parseInt(pair, 16) / 255;
      return channel <= 0.04045
        ? channel / 12.92
        : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };

  /** 2 つの色のコントラスト比を返す。 */
  const contrast = (first: string, second: string): number => {
    const [dark, light] = [luminance(first), luminance(second)].sort(
      (a, b) => a - b,
    );
    return (light + 0.05) / (dark + 0.05);
  };

  it.each([
    '--color-heading',
    '--color-fg',
    '--color-fg-muted',
    '--color-fg-subtle',
    '--color-accent',
    '--color-danger',
  ])('文字の `%s` を、白い地で読める色に上書きする。', (name) => {
    const canvas = printColors.get('--color-canvas') ?? '';
    expect(canvas).toBe('#fff');
    expect(
      contrast(printColors.get(name) ?? '', canvas),
    ).toBeGreaterThanOrEqual(4.5);
  });

  it.each([
    '--color-surface',
    '--color-surface-strong',
    '--color-code',
    '--color-line',
    '--color-line-strong',
  ])('地と線の `%s` を、明るい色に上書きする。', (name) => {
    expect(luminance(printColors.get(name) ?? '#000')).toBeGreaterThan(0.3);
  });

  it('図の配色変数は、印刷で上書きした役割の変数を参照する。', () => {
    // 画面用の指定に、印刷用の指定を重ねた結果を調べる。
    const screenCss = css.replace(printBodies[0], '');
    const isPele = (rule: CssRule): boolean =>
      rule.selectors.includes('.mermaid-container');
    const merged = new Map([
      ...customProperties(collectRules(screenCss).filter(isPele), '--pele-'),
      ...customProperties(
        collectRules(printBodies[0]).filter(isPele),
        '--pele-',
      ),
    ]);
    const colors = Array.from(merged).filter(
      ([name]) => !['--pele-bg', '--pele-font', '--pele-radius'].includes(name),
    );

    expect(colors.map(([name]) => name).sort()).toEqual([
      '--pele-accent',
      '--pele-border',
      '--pele-error',
      '--pele-fg',
      '--pele-line',
      '--pele-muted',
      '--pele-surface',
      '--pele-surface-alt',
    ]);
    expect(
      colors.filter(([, value]) => {
        const name = /^var\((--color-[\w-]+)\)$/.exec(value)?.[1] ?? '';
        return !printColors.has(name);
      }),
    ).toEqual([]);
  });

  it('本文の配色変数 (`--tw-prose-*`) は、コードの文字を除き、役割の変数を参照する。', () => {
    const prose = customProperties(
      collectRules(printBodies[0]).filter((rule) =>
        rule.selectors.includes('article.prose'),
      ),
      '--tw-prose-',
    );

    // 役割を取り違えると、白地に白の文字のように読めなくなるため、対応をすべて確かめる。
    expect(Object.fromEntries(prose)).toEqual({
      '--tw-prose-body': 'var(--color-fg)',
      '--tw-prose-headings': 'var(--color-heading)',
      '--tw-prose-lead': 'var(--color-fg)',
      '--tw-prose-links': 'var(--color-accent)',
      '--tw-prose-bold': 'var(--color-heading)',
      '--tw-prose-counters': 'var(--color-fg-muted)',
      '--tw-prose-bullets': 'var(--color-fg-subtle)',
      '--tw-prose-hr': 'var(--color-line)',
      '--tw-prose-quotes': 'var(--color-fg)',
      '--tw-prose-quote-borders': 'var(--color-line)',
      '--tw-prose-captions': 'var(--color-fg-muted)',
      '--tw-prose-kbd': 'var(--color-fg)',
      '--tw-prose-code': 'var(--color-fg)',
      '--tw-prose-pre-code': '#24292f',
      '--tw-prose-pre-bg': 'var(--color-code)',
      '--tw-prose-th-borders': 'var(--color-line-strong)',
      '--tw-prose-td-borders': 'var(--color-line)',
    });
  });

  it('ページの地と文字は、地と本文の役割にする。', () => {
    const declarations = collectRules(printBodies[0])
      .filter((rule) => rule.selectors.join() === 'html,body')
      .flatMap((rule) => rule.declarations);

    expect(declarations).toEqual([
      'background: var(--color-canvas) !important',
      'color: var(--color-fg) !important',
    ]);
  });

  it('無彩色は、役割の変数の上書きだけに直書きする。', () => {
    const rules = collectRules(printBodies[0]).filter(
      (rule) => rule.selectors.join() !== ':root',
    );

    expect(rules.length).toBeGreaterThan(0);
    expect(
      rules
        .flatMap((rule) => rule.declarations)
        .filter((declaration) =>
          /#(?:fafafa|f4f4f5|e4e4e7|d4d4d8|a1a1aa|71717a|52525b|3f3f46|27272a|18181b|09090b|f6f8fa|fff)\b/i.test(
            declaration,
          ),
        ),
    ).toEqual([]);
  });

  it('コード、表、数式、図は、ページの途中で切らない。', () => {
    const rules = collectRules(printBodies[0]);
    for (const selector of [
      '.table-container',
      '.math-container',
      '.mermaid-block',
    ]) {
      const declarations = rules
        .filter((candidate) => candidate.selectors.includes(selector))
        .flatMap((candidate) => candidate.declarations);
      expect(declarations, selector).toContain('break-inside: avoid');
      expect(declarations, selector).toContain('page-break-inside: avoid');
    }
    const codeDeclarations = rules
      .filter((candidate) =>
        candidate.selectors.includes("pre[class*='language-']"),
      )
      .flatMap((candidate) => candidate.declarations);
    expect(codeDeclarations).toContain('break-inside: avoid');
    expect(codeDeclarations).toContain('white-space: pre-wrap');
  });

  it('見出しは、次の要素との間で改ページしない (旧形式の指定を併記する)。', () => {
    const rule = collectRules(printBodies[0]).find((candidate) =>
      candidate.declarations.includes('break-after: avoid'),
    );
    expect(rule).toBeDefined();
    expect(rule?.declarations).toContain('page-break-after: avoid');
  });

  it('言語の指定が無いコードブロックでも、`pre` の中の `code` を明るい配色にする。', () => {
    const declarations = collectRules(printBodies[0])
      .filter((candidate) =>
        candidate.selectors.includes('article.prose pre code'),
      )
      .flatMap((candidate) => candidate.declarations);

    expect(declarations).toContain('background: transparent');
    expect(declarations).toContain('padding: 0');
    expect(
      declarations.find((declaration) => declaration.startsWith('color:')),
    ).toMatch(/#2[0-9a-f]{5}/i);
  });

  it('Mermaid の配色変数は、画面と同じ要素 (`:root` と図の入れ物) を対象にして上書きする。', () => {
    const rule = collectRules(printBodies[0]).find((candidate) =>
      candidate.declarations.some((declaration) =>
        declaration.startsWith('--pele-muted:'),
      ),
    );

    expect(rule?.selectors).toEqual(
      expect.arrayContaining([':root', '.mermaid-block', '.mermaid-container']),
    );
  });

  it('描画前の Mermaid の原文は、高さの上限と切り取りを外して出す。', () => {
    const declarations = collectRules(printBodies[0])
      .filter((candidate) =>
        candidate.selectors.includes(
          ".mermaid-block:not([data-mermaid-rendered='true']) pre.mermaid",
        ),
      )
      .flatMap((candidate) => candidate.declarations);

    expect(declarations).toContain('max-height: none');
    expect(declarations).toContain('overflow: visible');
  });

  it('行のアンカーは印刷しない。', () => {
    const rule = collectRules(printBodies[0]).find((candidate) =>
      candidate.selectors.includes('.line-anchor'),
    );
    expect(rule?.declarations).toContain('display: none');
  });

  it('ページの余白を `@page` で定める。', () => {
    expect(css).toMatch(/@page\s*\{[^}]*margin:/);
  });
});
