// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { renderMarkdown } from '../../markdown';
import { collectOutline, focusHeading } from '../outline';

describe('目次の作成 (`collectOutline`)', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  /** 本文を包む要素を作る。 */
  const bodyOf = (html: string) => {
    const container = document.createElement('div');
    container.innerHTML = `<article>${html}</article>`;
    document.body.appendChild(container);
    return container;
  };

  it('描画した本文の h1 から h3 で作り、アンカーの文字と脚注の番号と節は含めない。', async () => {
    const { html } = await renderMarkdown(
      '# 概要\n\n## 手順[^1] と `code`\n\n### 詳細\n\n#### 対象外\n\n> ## 引用の中\n\n[^1]: 注\n',
      { documentTitle: '題名' },
    );

    expect(
      collectOutline(bodyOf(html)).map(({ level, text }) => [level, text]),
    ).toEqual([
      [1, '概要'],
      [2, '手順 と code'],
      [3, '詳細'],
      [2, '引用の中'],
    ]);
  });

  it('題名と一致して隠している先頭の h1 は、含めず、数にも入れない。', async () => {
    const { html } = await renderMarkdown('# 題名\n\n## 一\n\n## 二\n', {
      documentTitle: '題名',
    });
    const single = await renderMarkdown('# 題名\n\n## 一\n', {
      documentTitle: '題名',
    });

    expect(collectOutline(bodyOf(html)).map((item) => item.text)).toEqual([
      '一',
      '二',
    ]);
    document.body.replaceChildren();
    expect(collectOutline(bodyOf(single.html))).toEqual([]);
  });

  it('数式は描画の後も TeX の原文にし、画像は代替テキストにする。', () => {
    const container = bodyOf(
      '<h2 id="a">面積 <span class="math-inline" data-math-tex="x^2"><math><msup><mi>x</mi><mn>2</mn></msup></math></span></h2>' +
        '<h2 id="b"><img alt="ロゴ" src="x.png"></h2>',
    );

    expect(collectOutline(container).map((item) => item.text)).toEqual([
      '面積 x^2',
      'ロゴ',
    ]);
  });

  it('項目の `id` は、見出しの `id` をそのまま使う。', () => {
    const container = bodyOf('<h2 id="a">A</h2><h2 id="b">B</h2>');

    expect(collectOutline(container).map((item) => item.id)).toEqual([
      'a',
      'b',
    ]);
  });

  it('見出しが 2 つ未満の本文では、作らない。', () => {
    expect(
      collectOutline(bodyOf('<h2 id="a">A</h2><h4 id="b">B</h4>')),
    ).toEqual([]);
  });

  it('選んだ見出しにフォーカスを移し、Tab キーの移動先には含めない。', () => {
    bodyOf('<h2 id="a">A</h2>');

    focusHeading('a');

    expect(document.activeElement?.id).toBe('a');
    expect(document.activeElement?.getAttribute('tabindex')).toBe('-1');
  });
});
