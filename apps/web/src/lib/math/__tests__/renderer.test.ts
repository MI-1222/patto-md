// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MIN_DISPLAY_MATH_SCALE,
  computeDisplayMathFontSize,
  createMathCopyHandler,
  fitDisplayMath,
  renderAllMathBlocks,
  replaceMathWithTex,
} from '../renderer';
import { renderMarkdown } from '../../markdown';
import { initLineNumbersViewer } from '../../viewer/lineNumbers';

/**
 * happy-dom は `document.compatMode` を実装していない (`undefined`)。
 * Temml は読み込み時にこの値が `CSS1Compat` でないと互換モードとみなし、描画を止める。
 * 実際のページは `<!DOCTYPE html>` を持つ標準モードのため、Temml を読み込む前に標準モードの値にする。
 */
Object.defineProperty(document, 'compatMode', {
  value: 'CSS1Compat',
  configurable: true,
});

/**
 * happy-dom の MathML の要素は `style` を持たない (実際のブラウザでは `MathMLElement` が持つ)。
 * Temml の `render` は要素の `style` に値を設定するため、`style` を持たない要素に代わりのオブジェクトを返す。
 * HTML の要素は `HTMLElement.prototype` の `style` が優先されるため、影響を受けない。
 */
const fallbackStyles = new WeakMap<Element, Record<string, string>>();
Object.defineProperty(Element.prototype, 'style', {
  configurable: true,
  get(this: Element) {
    let style = fallbackStyles.get(this);
    if (!style) {
      style = {};
      fallbackStyles.set(this, style);
    }
    return style;
  },
});

/** Markdown を描画した HTML を持つコンテナを、文書に追加して返す。 */
async function mountMarkdown(markdown: string): Promise<HTMLElement> {
  const { html } = await renderMarkdown(markdown);
  const container = document.createElement('article');
  container.innerHTML = html;
  document.body.appendChild(container);
  return container;
}

/** 描画した数式の外側の要素から、コピーに使う TeX の原文を取り出す。 */
function getTexSource(mathContainer: Element | null): string | null {
  return mathContainer?.getAttribute('data-math-tex') ?? null;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
  document.getSelection()?.removeAllRanges();
});

describe('数式の描画の読み込み (renderAllMathBlocks)', () => {
  it('数式が無い場合は、Temml を読み込まない。', async () => {
    vi.resetModules();
    const fresh = await import('../renderer');
    const container = await mountMarkdown('数式の無い段落です。');

    await fresh.renderAllMathBlocks(container);

    expect(fresh.isTemmlLoaded()).toBe(false);
  });
});

describe('数式の描画 (renderAllMathBlocks)', () => {
  it('行内の数式を MathML に置き換え、外側の要素に TeX の原文を持たせる。', async () => {
    const container = await mountMarkdown('行内の $E = mc^2$ です。');

    await renderAllMathBlocks(container);

    const inline = container.querySelector('span.math-inline');
    const math = inline?.querySelector('math') ?? null;
    expect(math).not.toBeNull();
    expect(math?.getAttribute('display')).not.toBe('block');
    expect(getTexSource(inline)).toBe('E = mc^2');
    expect(container.querySelector('.math-source')).toBeNull();
  });

  it('行内の数式は、2 項演算子の後ろで折り返せる単位に分ける。', async () => {
    // Temml は TeX の注釈 (`annotate`) を付けると折り返しの単位を作らないため、注釈に頼らない。
    const container = await mountMarkdown('長い $a_{0}+a_{1}+a_{2}+z$ です。');

    await renderAllMathBlocks(container);

    const math = container.querySelector('span.math-inline > math');
    expect(math?.children.length).toBeGreaterThan(1);
    expect(math?.querySelector('annotation')).toBeNull();
  });

  it('別行立ての数式を、原文を崩さずにブロックの MathML に置き換える。', async () => {
    const source = [
      '\\begin{aligned}',
      'a &= b + c \\\\',
      '  &= d',
      '\\end{aligned}',
    ].join('\n');
    const container = await mountMarkdown(`$$\n${source}\n$$`);

    await renderAllMathBlocks(container);

    const display = container.querySelector('div.math-display');
    const math = display?.querySelector(':scope > math');
    expect(math?.getAttribute('display')).toBe('block');
    expect(getTexSource(display)).toBe(source);
    expect(math?.querySelectorAll('mtr')).toHaveLength(2);
  });

  it('化学式 (mhchem の \\ce) を描画する。', async () => {
    const container = await mountMarkdown(
      '化学式 $\\ce{2H2 + O2 -> 2H2O}$ です。',
    );

    await renderAllMathBlocks(container);

    const inline = container.querySelector('span.math-inline');
    const math = inline?.querySelector('math');
    expect(container.querySelector('.math-error')).toBeNull();
    expect(getTexSource(inline)).toBe('\\ce{2H2 + O2 -> 2H2O}');
    expect(math?.textContent).toContain('→');
  });

  it('太字の記号 (\\boldsymbol) を、太字の斜体の文字で描画する。', async () => {
    const container = await mountMarkdown(
      'ベクトル $\\boldsymbol{\\alpha}$ です。',
    );

    await renderAllMathBlocks(container);

    const math = container.querySelector('span.math-inline math');
    expect(container.querySelector('.math-error')).toBeNull();
    // U+1D736 (MATHEMATICAL BOLD ITALIC SMALL ALPHA)。
    expect(math?.textContent).toBe('\u{1D736}');
  });

  it('描画に失敗した数式は原文のまま残し、失敗を示して、ほかの数式の描画を続ける。', async () => {
    const container = await mountMarkdown(
      ['$$', '\\frac{1}', '$$', '', '後ろの $x^2$ です。'].join('\n'),
    );

    await renderAllMathBlocks(container);

    const failed = container.querySelector('.math-error');
    expect(failed?.tagName).toBe('DIV');
    expect(failed?.classList.contains('math-display')).toBe(true);
    expect(failed?.classList.contains('math-source')).toBe(false);
    expect(failed?.textContent).toBe('\\frac{1}');
    expect(failed?.hasAttribute('data-math-tex')).toBe(false);
    expect(failed?.getAttribute('title')).toMatch(
      /^数式の描画に失敗しました。\S.*/,
    );
    expect(getTexSource(container.querySelector('span.math-inline'))).toBe(
      'x^2',
    );
  });

  it('描画済みの数式は、もう一度呼んでも描画し直さない。', async () => {
    const container = await mountMarkdown('$a$ と $b$');

    await renderAllMathBlocks(container);
    const first = container.querySelectorAll('math');
    await renderAllMathBlocks(container);

    const second = container.querySelectorAll('math');
    expect(second).toHaveLength(2);
    expect(second[0]).toBe(first[0]);
    expect(second[1]).toBe(first[1]);
  });
});

describe('別行立ての数式の行のリンク', () => {
  it('描画した後も行のアンカーが残り、押すと数式の行のリンクをコピーする。', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const container = await mountMarkdown(
      ['前の段落。', '', '$$', 'x^2', '$$'].join('\n'),
    );
    await renderAllMathBlocks(container);
    const onCopy = vi.fn();
    const cleanup = initLineNumbersViewer(container, onCopy);

    try {
      const mathContainer = container.querySelector('#L3');
      expect(
        getTexSource(mathContainer?.querySelector('div.math-display') ?? null),
      ).toBe('x^2');
      mathContainer
        ?.querySelector<HTMLElement>(':scope > .line-anchor')
        ?.click();
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(writeText).toHaveBeenCalledWith(expect.stringContaining('#L3'));
      expect(onCopy).toHaveBeenCalledWith(
        'L3 の行リンクをコピーしました。',
        expect.stringContaining('#L3'),
      );
    } finally {
      cleanup();
    }
  });
});

describe('別行立ての数式の縮小 (computeDisplayMathFontSize)', () => {
  it('本来の幅が使える幅に収まる場合は、大きさを変えない。', () => {
    expect(
      computeDisplayMathFontSize({
        baseFontSize: 20,
        availableWidth: 600,
        naturalWidth: 600,
      }),
    ).toBeNull();
  });

  it('はみ出す場合は、使える幅に収まる大きさまで縮める。', () => {
    expect(
      computeDisplayMathFontSize({
        baseFontSize: 20,
        availableWidth: 600,
        naturalWidth: 1000,
      }),
    ).toBe(12);
  });

  it('縮めた大きさは、はみ出さないよう 0.01px 単位で切り捨てる。', () => {
    expect(
      computeDisplayMathFontSize({
        baseFontSize: 19.2,
        availableWidth: 644,
        naturalWidth: 1099,
      }),
    ).toBe(11.25);
  });

  it('下限より小さくは縮めず、残りは横のスクロールに任せる。', () => {
    expect(
      computeDisplayMathFontSize({
        baseFontSize: 20,
        availableWidth: 100,
        naturalWidth: 1000,
      }),
    ).toBe(20 * MIN_DISPLAY_MATH_SCALE);
  });

  it('幅が測れない (非表示の) 場合は、大きさを変えない。', () => {
    expect(
      computeDisplayMathFontSize({
        baseFontSize: 20,
        availableWidth: 0,
        naturalWidth: 1000,
      }),
    ).toBeNull();
  });
});

describe('別行立ての数式の縮小 (fitDisplayMath)', () => {
  /** 別行立ての数式を描画し、幅と文字の大きさの測定値を差し替える。 */
  async function mountMeasuredDisplay(options: {
    availableWidth: number;
    contentWidth: () => number;
  }) {
    const container = await mountMarkdown('$$\na+b\n$$');
    await renderAllMathBlocks(container);
    const display = container.querySelector<HTMLElement>('div.math-display');
    const math = display?.querySelector('math');
    const content = math?.firstElementChild;
    if (!display || !math || !content) {
      throw new Error('別行立ての数式が見つかりません。');
    }
    Object.defineProperty(display, 'clientWidth', {
      configurable: true,
      get: () => options.availableWidth,
    });
    vi.spyOn(content, 'getBoundingClientRect').mockImplementation(
      () => ({ width: options.contentWidth() }) as DOMRect,
    );
    const originalGetComputedStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element) =>
      element === math
        ? ({
            fontSize: math.style.fontSize || '20px',
          } as CSSStyleDeclaration)
        : originalGetComputedStyle(element),
    );
    return { display, math };
  }

  it('はみ出す数式の文字を、使える幅に収まる大きさにする。', async () => {
    const { display, math } = await mountMeasuredDisplay({
      availableWidth: 500,
      contentWidth: () => 1000,
    });

    fitDisplayMath(display);

    expect(math.style.fontSize).toBe('10px');
  });

  it('収める幅を指定すると、要素の幅によらず、その幅に収まる大きさにする。', async () => {
    const { display, math } = await mountMeasuredDisplay({
      availableWidth: 1000,
      contentWidth: () =>
        (1000 * parseFloat(math.style.fontSize || '20px')) / 20,
    });
    fitDisplayMath(display);
    expect(math.style.fontSize).toBe('');

    fitDisplayMath(display, 500);

    expect(math.style.fontSize).toBe('10px');
  });

  it('印刷の前の収め直しは、画面が紙面より狭い端末でも、紙面の幅を基準にする。', async () => {
    // 画面の幅 (360px) では 6px に縮み、紙面の幅 (680px) では 11.33px に収まる。
    const { display, math } = await mountMeasuredDisplay({
      availableWidth: 360,
      contentWidth: () =>
        (1200 * parseFloat(math.style.fontSize || '20px')) / 20,
    });
    fitDisplayMath(display);
    expect(math.style.fontSize).toBe('10px');

    window.dispatchEvent(new Event('beforeprint'));
    expect(math.style.fontSize).toBe('11.33px');

    window.dispatchEvent(new Event('afterprint'));
    expect(math.style.fontSize).toBe('10px');
  });

  it('印刷の前に紙面の幅へ収め直し、印刷の後に画面の幅へ戻す。', async () => {
    const { display, math } = await mountMeasuredDisplay({
      availableWidth: 1000,
      contentWidth: () =>
        (1200 * parseFloat(math.style.fontSize || '20px')) / 20,
    });
    fitDisplayMath(display);
    expect(math.style.fontSize).toBe('16.66px');

    window.dispatchEvent(new Event('beforeprint'));
    // 680px に収める。
    expect(math.style.fontSize).toBe('11.33px');

    window.dispatchEvent(new Event('afterprint'));
    expect(math.style.fontSize).toBe('16.66px');
  });

  it('印刷の前の収め直しは、本文の幅との差 (字下げ) を、紙面の幅から引く。', async () => {
    const { display, math } = await mountMeasuredDisplay({
      availableWidth: 700,
      contentWidth: () =>
        (1000 * parseFloat(math.style.fontSize || '20px')) / 20,
    });
    // 本文 (article) が 800px、数式の入れ物が 700px。字下げは 100px で、収める幅は 580px になる。
    const article = document.createElement('article');
    Object.defineProperty(article, 'clientWidth', { value: 800 });
    display.parentElement?.insertBefore(article, display);
    article.appendChild(display);

    window.dispatchEvent(new Event('beforeprint'));

    expect(math.style.fontSize).toBe('11.6px');
  });

  it('縮めた後に幅が広がった場合は、元の大きさを基準に測り直して指定を外す。', async () => {
    let availableWidth = 500;
    const { display, math } = await mountMeasuredDisplay({
      get availableWidth() {
        return availableWidth;
      },
      contentWidth: () => (math.style.fontSize === '10px' ? 500 : 1000),
    });
    fitDisplayMath(display);
    availableWidth = 1200;

    fitDisplayMath(display);

    expect(math.style.fontSize).toBe('');
  });

  it('縮めた後に幅が狭まった場合は、元の大きさでの幅に換算して縮め直す。', async () => {
    // 数式の幅は文字の大きさに比例し、元の 20px で 1000px とする。
    let availableWidth = 800;
    const { display, math } = await mountMeasuredDisplay({
      get availableWidth() {
        return availableWidth;
      },
      contentWidth: () =>
        (1000 * parseFloat(math.style.fontSize || '20px')) / 20,
    });
    fitDisplayMath(display);
    expect(math.style.fontSize).toBe('16px');
    availableWidth = 700;

    fitDisplayMath(display);

    expect(math.style.fontSize).toBe('14px');
  });

  it('幅が文字の大きさに比例しない数式も、縮めた後に測り直してはみ出さない大きさにする。', async () => {
    // 文字の大きさに比例しない 100px の余白を持つ数式とする。比で求めた最初の大きさでは、はみ出す。
    const widthAt = (fontSize: number) => 50 * fontSize + 100;
    const { display, math } = await mountMeasuredDisplay({
      availableWidth: 800,
      contentWidth: () => widthAt(parseFloat(math.style.fontSize || '20px')),
    });

    fitDisplayMath(display);

    const fontSize = parseFloat(math.style.fontSize);
    expect(widthAt(fontSize)).toBeLessThanOrEqual(800);
    expect(fontSize).toBeGreaterThan(13.9);
  });
});

describe('別行立ての数式の幅の監視 (renderAllMathBlocks)', () => {
  it('別行立ての数式だけを、幅の変化の監視の対象にする。', async () => {
    vi.resetModules();
    const fresh = await import('../renderer');
    const observed: Element[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe(target: Element) {
          observed.push(target);
        }
        unobserve() {}
        disconnect() {}
      },
    );
    const container = await mountMarkdown(
      ['$$', 'x^2', '$$', '', '行内の $y$ です。'].join('\n'),
    );

    await fresh.renderAllMathBlocks(container);

    expect(observed).toEqual([container.querySelector('div.math-display')]);
  });

  it('幅が変わった通知でだけ調整し直し、文字の大きさの変更による高さの変化では調整しない。', async () => {
    vi.resetModules();
    const fresh = await import('../renderer');
    let notify: ((entries: { target: Element }[]) => void) | undefined;
    const unobserved: Element[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: (entries: { target: Element }[]) => void) {
          notify = callback;
        }
        observe() {}
        unobserve(target: Element) {
          unobserved.push(target);
        }
        disconnect() {}
      },
    );
    const container = await mountMarkdown('$$\na+b\n$$');
    await fresh.renderAllMathBlocks(container);
    const display = container.querySelector<HTMLElement>('div.math-display');
    const math = display?.querySelector('math');
    const content = math?.firstElementChild;
    if (!display || !math || !content || !notify) {
      throw new Error('別行立ての数式か監視の処理が見つかりません。');
    }
    let availableWidth = 800;
    Object.defineProperty(display, 'clientWidth', {
      configurable: true,
      get: () => availableWidth,
    });
    // 文字の大きさに比例しない幅とし、縮めた後の幅から換算し直すと値が揺れる条件にする。
    const measureContent = vi
      .spyOn(content, 'getBoundingClientRect')
      .mockImplementation(
        () =>
          ({
            width: 50 * parseFloat(math.style.fontSize || '20px') + 100,
          }) as DOMRect,
      );
    const originalGetComputedStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element) =>
      element === math
        ? ({ fontSize: math.style.fontSize || '20px' } as CSSStyleDeclaration)
        : originalGetComputedStyle(element),
    );

    notify([{ target: display }]);
    const fittedFontSize = math.style.fontSize;
    const measureCount = measureContent.mock.calls.length;
    notify([{ target: display }]);

    expect(fittedFontSize).not.toBe('');
    expect(math.style.fontSize).toBe(fittedFontSize);
    expect(measureContent.mock.calls.length).toBe(measureCount);

    availableWidth = 1200;
    notify([{ target: display }]);
    expect(math.style.fontSize).toBe('');

    container.remove();
    notify([{ target: display }]);
    expect(unobserved).toEqual([display]);
  });
});

describe('数式のコピー (replaceMathWithTex)', () => {
  it('行内の数式を $ で、別行立ての数式を $$ の行で囲んだ TeX に置き換える。', async () => {
    const container = await mountMarkdown(
      ['前の $E = mc^2$ です。', '', '$$', 'x^2', '$$'].join('\n'),
    );
    await renderAllMathBlocks(container);
    const range = document.createRange();
    range.selectNodeContents(container);

    const text = replaceMathWithTex(range.cloneContents());

    expect(text).toContain('前の $E = mc^2$ です。');
    expect(text).toContain('$$\nx^2\n$$');
    expect(text).not.toContain('#');
  });

  it('段落の区切りを、要素の間に改行の文字が無くても描画上の改行で残す。', async () => {
    // 要素の間の改行の文字に頼ると、`textContent` と同じく段落がつながっても気づけないため、改行の文字を除いた HTML で確かめる。
    const { html } = await renderMarkdown(
      ['段落A の $x$ です。', '', '段落B です。'].join('\n'),
    );
    const container = document.createElement('article');
    container.innerHTML = html.replace(/>\n</g, '><');
    document.body.appendChild(container);
    await renderAllMathBlocks(container);
    const range = document.createRange();
    range.selectNodeContents(container);
    const bodyChildCount = document.body.childElementCount;

    const text = replaceMathWithTex(range.cloneContents());

    expect(text).toMatch(/^段落A の \$x\$ です。\n+段落B です。$/);
    expect(document.body.childElementCount).toBe(bodyChildCount);
  });

  it('複数行の別行立ての数式は、原文の改行を保つ。', async () => {
    const container = await mountMarkdown(
      [
        '$$',
        '\\begin{aligned}',
        'a &= b \\\\',
        'c &= d',
        '\\end{aligned}',
        '$$',
      ].join('\n'),
    );
    await renderAllMathBlocks(container);
    const range = document.createRange();
    range.selectNodeContents(container);

    const text = replaceMathWithTex(range.cloneContents());

    expect(text).toBe(
      '$$\n\\begin{aligned}\na &= b \\\\\nc &= d\n\\end{aligned}\n$$',
    );
  });
});

describe('数式のコピー (createMathCopyHandler)', () => {
  /** `copy` イベントの代わりに、書き込まれた内容と既定の動作の取り消しを記録するオブジェクトを作る。 */
  function createCopyEvent() {
    const data = new Map<string, string>();
    const preventDefault = vi.fn();
    const event = {
      clipboardData: {
        setData: (type: string, value: string) => data.set(type, value),
      },
      preventDefault,
    } as unknown as ClipboardEvent;
    return { event, data, preventDefault };
  }

  it('選択の終わりが数式の途中にあっても、数式全体の TeX をコピーし、行のアンカーを含めない。', async () => {
    const container = await mountMarkdown('前の $E = mc^2$ と後ろ。');
    await renderAllMathBlocks(container);
    const paragraph = container.querySelector('p');
    const firstMi = container.querySelector('math mi');
    if (!paragraph || !firstMi?.firstChild) {
      throw new Error('選択の対象の要素が見つかりません。');
    }
    const range = document.createRange();
    range.setStart(paragraph, 0);
    range.setEnd(firstMi.firstChild, 1);
    document.getSelection()?.removeAllRanges();
    document.getSelection()?.addRange(range);
    const { event, data, preventDefault } = createCopyEvent();

    createMathCopyHandler(document)(event);

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(data.get('text/plain')).toBe('前の $E = mc^2$');
    expect(data.get('text/html')).toContain('<math');
    expect(data.get('text/html')).not.toContain('line-anchor');
  });

  it('選択に数式が無い場合は、既定のコピーに任せる。', async () => {
    const container = await mountMarkdown('数式の無い段落です。');
    const range = document.createRange();
    range.selectNodeContents(container);
    document.getSelection()?.removeAllRanges();
    document.getSelection()?.addRange(range);
    const { event, data, preventDefault } = createCopyEvent();

    createMathCopyHandler(document)(event);

    expect(preventDefault).not.toHaveBeenCalled();
    expect(data.size).toBe(0);
  });
});
