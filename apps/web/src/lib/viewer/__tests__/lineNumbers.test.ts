// @vitest-environment happy-dom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import {
  parseLineHash,
  formatLineHash,
  buildLineShareUrl,
  findLineElements,
  highlightLines,
  clearLineHighlights,
  initLineNumbersViewer,
  findHashTargetElement,
  scrollToLineElement,
} from '../lineNumbers';

describe('行番号ディープリンク制御 (`lineNumbers`)', () => {
  describe('ハッシュ解析 (`parseLineHash`)', () => {
    it('単一行ハッシュ(#L15)を正しくパースする。', () => {
      const result = parseLineHash('#L15');
      expect(result).toEqual({ startLine: 15, endLine: 15 });
    });

    it('範囲行ハッシュ(#L15-L30)を正しくパースする。', () => {
      const result = parseLineHash('#L15-L30');
      expect(result).toEqual({ startLine: 15, endLine: 30 });
    });

    it('ハイフン後にLが無い範囲ハッシュ(#L15-30)も受容する。', () => {
      const result = parseLineHash('#L15-30');
      expect(result).toEqual({ startLine: 15, endLine: 30 });
    });

    it('チルダ区切りの範囲ハッシュ(#L15~L30)も受容する。', () => {
      const result = parseLineHash('#L15~L30');
      expect(result).toEqual({ startLine: 15, endLine: 30 });
    });

    it('逆順指定(#L30-L15)された場合に自動で昇順ソートする。', () => {
      const result = parseLineHash('#L30-L15');
      expect(result).toEqual({ startLine: 15, endLine: 30 });
    });

    it('トークンハッシュ(#edit_token=... / #modify_token=...)は無視してnullを返す。', () => {
      expect(
        parseLineHash('#edit_token=pt_edt_0123456789abcdef0123456789abcdef'),
      ).toBeNull();
      expect(
        parseLineHash('#modify_token=pt_mod_0123456789abcdef0123456789abcdef'),
      ).toBeNull();
      expect(parseLineHash('#heading-slug')).toBeNull();
    });

    it('0以下の行番号や不正な形式の場合はnullを返す。', () => {
      expect(parseLineHash('#L0')).toBeNull();
      expect(parseLineHash('#L-5')).toBeNull();
      expect(parseLineHash('#Labc')).toBeNull();
      expect(parseLineHash('')).toBeNull();
      expect(parseLineHash('#')).toBeNull();
    });
  });

  describe('ハッシュ整形 (`formatLineHash`)', () => {
    it('単一行の場合は #L15 を生成する。', () => {
      expect(formatLineHash(15)).toBe('#L15');
      expect(formatLineHash(15, 15)).toBe('#L15');
    });

    it('範囲行の場合は #L15-L30 を生成する。', () => {
      expect(formatLineHash(15, 30)).toBe('#L15-L30');
    });

    it('引数が逆順の場合は自動で正規化する。', () => {
      expect(formatLineHash(30, 15)).toBe('#L15-L30');
    });
  });

  describe('共有URL構築 (`buildLineShareUrl`)', () => {
    it('トークン付きURLから既存ハッシュを除去し、クリーンな行リンクを構築する。', () => {
      const input =
        'https://patto-md.com/p/abc123xyz#edit_token=pt_edt_0123456789abcdef0123456789abcdef';
      const output = buildLineShareUrl(input, 15, 30);
      expect(output).toBe('https://patto-md.com/p/abc123xyz#L15-L30');
    });

    it('相対パスに対しても正しく行ハッシュを付与する。', () => {
      const input = '/p/abc123xyz';
      const output = buildLineShareUrl(input, 20);
      expect(output).toBe('/p/abc123xyz#L20');
    });
  });

  describe('DOM操作とハイライト制御 (`findLineElements` / `highlightLines`)', () => {
    let container: HTMLDivElement;

    beforeEach(() => {
      container = document.createElement('div');
      container.innerHTML = `
        <h1 data-line="1" data-line-start="1" data-line-end="1" id="L1">タイトル</h1>
        <p data-line="3" data-line-start="3" data-line-end="4" id="L3">本文段落</p>
        <pre data-line="6" data-line-start="6" data-line-end="9" id="L6">
          <code class="language-ts">
            <span class="code-line line-number" data-line="7" id="L7">const a = 1;</span>
            <span class="code-line line-number" data-line="8" id="L8">const b = 2;</span>
          </code>
        </pre>
      `;
      document.body.appendChild(container);
    });

    it('単一行に合致する要素を正しく検索する。', () => {
      const elements = findLineElements(container, 1, 1);
      expect(elements).toHaveLength(1);
      expect(elements[0].id).toBe('L1');
    });

    it('コードブロック内のコード行を親ブロックより優先して抽出する。', () => {
      const elements = findLineElements(container, 7, 8);
      expect(elements).toHaveLength(2);
      expect(elements[0].id).toBe('L7');
      expect(elements[1].id).toBe('L8');
    });

    it('`highlightLines` で対象行にハイライトクラスが付与され、以前のハイライトが消去される。', () => {
      const first = highlightLines(container, 7, 8);
      expect(first?.id).toBe('L7');

      const highlighted = container.querySelectorAll('.line-highlight');
      expect(highlighted).toHaveLength(2);
      expect(highlighted[0].id).toBe('L7');
      expect(highlighted[1].id).toBe('L8');

      // 別の行をハイライトすると前回分がクリアされる。
      highlightLines(container, 3, 3);
      const newHighlighted = container.querySelectorAll('.line-highlight');
      expect(newHighlighted).toHaveLength(1);
      expect(newHighlighted[0].id).toBe('L3');
    });

    it('`clearLineHighlights` で全てのハイライトが除去される。', () => {
      highlightLines(container, 1, 1);
      expect(container.querySelectorAll('.line-highlight')).toHaveLength(1);

      clearLineHighlights(container);
      expect(container.querySelectorAll('.line-highlight')).toHaveLength(0);
    });

    describe('点滅の再生し直し', () => {
      it.each([
        { label: '同じ行', previous: [7, 7], next: [7, 7], targetId: 'L7' },
        {
          label: '先頭が重なる範囲',
          previous: [7, 7],
          next: [7, 8],
          targetId: 'L7',
        },
        {
          label: '後ろだけが重なる範囲',
          previous: [8, 8],
          next: [7, 8],
          targetId: 'L8',
        },
      ])(
        '同じ要素をハイライトし直すと ($label)、クラスを外した状態でスタイルを再計算させてから付け直す。',
        ({ previous, next, targetId }) => {
          highlightLines(container, previous[0], previous[1]);
          const target = container.querySelector(`#${targetId}`);
          /** `offsetWidth` を読んだ時点で、対象にハイライトのクラスが付いていたか。 */
          const highlightedAtRead: boolean[] = [];
          const layoutSpy = vi
            .spyOn(HTMLElement.prototype, 'offsetWidth', 'get')
            .mockImplementation(() => {
              highlightedAtRead.push(
                target?.classList.contains('line-highlight') ?? false,
              );
              return 0;
            });

          try {
            highlightLines(container, next[0], next[1]);
          } finally {
            layoutSpy.mockRestore();
          }

          expect(highlightedAtRead).toContain(false);
          expect(target?.classList.contains('line-highlight')).toBe(true);
        },
      );

      it('前回と重ならない要素だけをハイライトする場合は、スタイルを再計算させない。', () => {
        highlightLines(container, 7, 7);
        const layoutSpy = vi
          .spyOn(HTMLElement.prototype, 'offsetWidth', 'get')
          .mockReturnValue(0);

        try {
          highlightLines(container, 8, 8);
          expect(layoutSpy).not.toHaveBeenCalled();
        } finally {
          layoutSpy.mockRestore();
        }
      });
    });
  });

  describe('行へのスクロール (`scrollToLineElement`)', () => {
    /**
     * `matchMedia` を、動きを減らす設定の有無を返すモックに差し替える。
     *
     * @param reduce - `(prefers-reduced-motion: reduce)` に一致させるかどうか。
     */
    const mockReducedMotion = (reduce: boolean) =>
      vi.spyOn(window, 'matchMedia').mockImplementation(
        (query: string) =>
          ({
            matches: reduce && query === '(prefers-reduced-motion: reduce)',
            media: query,
          }) as MediaQueryList,
      );

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('動きを減らす設定では、滑らかにせず (`auto`) スクロールする。', () => {
      mockReducedMotion(true);
      const scrollSpy = vi
        .spyOn(window, 'scrollTo')
        .mockImplementation(() => {});

      scrollToLineElement(document.createElement('p'));

      expect(scrollSpy).toHaveBeenCalledWith(
        expect.objectContaining({ behavior: 'auto' }),
      );
    });

    it('隠れた要素の中にある対象へは、スクロールしない。', () => {
      const scrollSpy = vi
        .spyOn(window, 'scrollTo')
        .mockImplementation(() => {});
      const hiddenParent = document.createElement('div');
      hiddenParent.hidden = true;
      const target = document.createElement('p');
      hiddenParent.appendChild(target);

      scrollToLineElement(target);

      expect(scrollSpy).not.toHaveBeenCalled();
    });

    it('動きを減らす設定が無ければ、滑らかに (`smooth`) スクロールする。', () => {
      mockReducedMotion(false);
      const scrollSpy = vi
        .spyOn(window, 'scrollTo')
        .mockImplementation(() => {});

      scrollToLineElement(document.createElement('p'));

      expect(scrollSpy).toHaveBeenCalledWith(
        expect.objectContaining({ behavior: 'smooth' }),
      );
    });
  });

  describe('ビューワー初期化 (`initLineNumbersViewer`)', () => {
    let container: HTMLDivElement;

    beforeEach(() => {
      container = document.createElement('div');
      container.innerHTML = `
        <article>
          <h2 id="sec-1" data-line="5" class="line-block">
            <span role="button" tabindex="0" class="line-anchor heading-anchor" data-line="5" data-heading-id="sec-1">
              <span class="line-anchor-icon">#</span>
            </span>
            見出しテキスト
          </h2>
          <p data-line="10" id="L10" class="line-block">
            <span role="button" tabindex="0" class="line-anchor" data-line="10">
              <span class="line-anchor-icon">#</span>
            </span>
            <span class="p-text">本文段落テキスト</span>
          </p>
          <pre>
            <code>
              <span class="code-line" data-line="20" id="L20">
                <span role="button" tabindex="0" class="line-number" data-line="20">1</span>
                <span class="code-text">const a = 1;</span>
              </span>
              <span class="code-line" data-line="21" id="L21">
                <span role="button" tabindex="0" class="line-number" data-line="21">2</span>
                <span class="code-text">const b = 2;</span>
              </span>
            </code>
          </pre>
          <div class="table-container line-block" data-line="30" data-line-start="30" data-line-end="35" id="L30">
            <span role="button" tabindex="0" class="line-anchor table-anchor" data-line="30">
              <span class="line-anchor-icon">#</span>
            </span>
            <div class="table-scroll">
              <table>
                <tr data-line="31"><th>ヘッダー</th></tr>
                <tr data-line="32"><td>データ</td></tr>
              </table>
            </div>
          </div>
        </article>
      `;
      document.body.appendChild(container);

      // Clipboard API のモック。
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: vi.fn().mockResolvedValue(undefined),
        },
        configurable: true,
      });

      // Selection API の初期化(デフォルトは空選択)。
      window.getSelection = vi.fn().mockReturnValue({
        toString: () => '',
      });
    });

    it('本文の左側アンカーボタンクリックでURLが更新されクリップボードにコピーされる。', async () => {
      const onCopy = vi.fn();
      const cleanup = initLineNumbersViewer(container, onCopy);

      const target = container.querySelector(
        '#L10 .line-anchor',
      ) as HTMLElement;
      target.click();

      // 非同期クリップボード処理を待機。
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        expect.stringContaining('#L10'),
      );
      expect(onCopy).toHaveBeenCalledWith(
        'L10 の行リンクをコピーしました。',
        expect.stringContaining('#L10'),
      );

      cleanup();
    });

    it('見出しの左側アンカーボタンクリックで見出しリンクがコピーされる。', async () => {
      const onCopy = vi.fn();
      const cleanup = initLineNumbersViewer(container, onCopy);

      const target = container.querySelector('.heading-anchor') as HTMLElement;
      target.click();

      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        expect.stringContaining('#sec-1'),
      );
      expect(onCopy).toHaveBeenCalledWith(
        '見出しリンクをコピーしました。',
        expect.stringContaining('#sec-1'),
      );

      cleanup();
    });

    it('同じ見出しのアンカーを再び押すと、クラスを外した状態でスタイルを再計算させてから付け直す。', async () => {
      const cleanup = initLineNumbersViewer(container);
      const heading = container.querySelector('#sec-1');
      const anchor = container.querySelector('.heading-anchor') as HTMLElement;
      anchor.click();
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(heading?.classList.contains('line-highlight')).toBe(true);

      /** `offsetWidth` を読んだ時点で、見出しにハイライトのクラスが付いていたか。 */
      const highlightedAtRead: boolean[] = [];
      const layoutSpy = vi
        .spyOn(HTMLElement.prototype, 'offsetWidth', 'get')
        .mockImplementation(() => {
          highlightedAtRead.push(
            heading?.classList.contains('line-highlight') ?? false,
          );
          return 0;
        });

      try {
        anchor.click();
        await new Promise((resolve) => setTimeout(resolve, 10));
      } finally {
        layoutSpy.mockRestore();
        cleanup();
      }

      expect(highlightedAtRead).toContain(false);
      expect(heading?.classList.contains('line-highlight')).toBe(true);
    });

    it('見出し選択後に本文アンカーをShift+クリックして複数行範囲リンクを生成できる。', async () => {
      const onCopy = vi.fn();
      const cleanup = initLineNumbersViewer(container, onCopy);

      const headingTarget = container.querySelector(
        '.heading-anchor',
      ) as HTMLElement;
      headingTarget.click();
      await new Promise((resolve) => setTimeout(resolve, 10));

      const pTarget = container.querySelector(
        '#L10 .line-anchor',
      ) as HTMLElement;
      const shiftEvent = new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        shiftKey: true,
      });
      pTarget.dispatchEvent(shiftEvent);
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        expect.stringContaining('#L5-L10'),
      );
      expect(onCopy).toHaveBeenCalledWith(
        'L5-L10 の範囲リンクをコピーしました。',
        expect.stringContaining('#L5-L10'),
      );

      cleanup();
    });

    it('キーボード操作(Enterキー)でもアンカーボタンのアクションが発火する。', async () => {
      const onCopy = vi.fn();
      const cleanup = initLineNumbersViewer(container, onCopy);

      const target = container.querySelector(
        '#L10 .line-anchor',
      ) as HTMLElement;
      const enterEvent = new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
      });
      target.dispatchEvent(enterEvent);
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        expect.stringContaining('#L10'),
      );
      expect(onCopy).toHaveBeenCalledWith(
        'L10 の行リンクをコピーしました。',
        expect.stringContaining('#L10'),
      );

      cleanup();
    });

    it('コード行の左端行番号ボタンクリックで行リンクがコピーされる。', async () => {
      const onCopy = vi.fn();
      const cleanup = initLineNumbersViewer(container, onCopy);

      const target = container.querySelector(
        '#L20 .line-number',
      ) as HTMLElement;
      target.click();

      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        expect.stringContaining('#L20'),
      );
      expect(onCopy).toHaveBeenCalledWith(
        'L20 の行リンクをコピーしました。',
        expect.stringContaining('#L20'),
      );

      cleanup();
    });

    it('Shift+クリックで行番号範囲リンクが生成される。', async () => {
      const onCopy = vi.fn();
      const cleanup = initLineNumbersViewer(container, onCopy);

      const firstTarget = container.querySelector(
        '#L20 .line-number',
      ) as HTMLElement;
      firstTarget.click();
      await new Promise((resolve) => setTimeout(resolve, 10));

      const secondTarget = container.querySelector(
        '#L21 .line-number',
      ) as HTMLElement;
      const shiftEvent = new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        shiftKey: true,
      });
      secondTarget.dispatchEvent(shiftEvent);
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        expect.stringContaining('#L20-L21'),
      );
      expect(onCopy).toHaveBeenCalledWith(
        'L20-L21 の範囲リンクをコピーしました。',
        expect.stringContaining('#L20-L21'),
      );

      cleanup();
    });

    it('段落本文テキストやコードテキストをクリックしても行リンクコピーは発火しない。', async () => {
      const onCopy = vi.fn();
      const cleanup = initLineNumbersViewer(container, onCopy);

      const pTextTarget = container.querySelector('.p-text') as HTMLElement;
      pTextTarget.click();
      await new Promise((resolve) => setTimeout(resolve, 10));

      const codeTextTarget = container.querySelector(
        '#L20 .code-text',
      ) as HTMLElement;
      codeTextTarget.click();
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(navigator.clipboard.writeText).not.toHaveBeenCalled();
      expect(onCopy).not.toHaveBeenCalled();

      cleanup();
    });

    it('テキスト選択(ドラッグ中など)がある場合はアンカークリックでもコピーをスキップする。', async () => {
      // 選択中テキストが存在するモック。
      window.getSelection = vi.fn().mockReturnValue({
        toString: () => '選択中の文字列',
      });

      const onCopy = vi.fn();
      const cleanup = initLineNumbersViewer(container, onCopy);

      const target = container.querySelector(
        '#L10 .line-anchor',
      ) as HTMLElement;
      target.click();
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(navigator.clipboard.writeText).not.toHaveBeenCalled();
      expect(onCopy).not.toHaveBeenCalled();

      cleanup();
    });

    it('テーブルの左側アンカーボタンクリックでテーブルの行リンクがコピーされる。', async () => {
      const onCopy = vi.fn();
      const cleanup = initLineNumbersViewer(container, onCopy);

      const target = container.querySelector('.table-anchor') as HTMLElement;
      target.click();
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        expect.stringContaining('#L30'),
      );
      expect(onCopy).toHaveBeenCalledWith(
        'L30 の行リンクをコピーしました。',
        expect.stringContaining('#L30'),
      );

      cleanup();
    });

    describe('不正なハッシュの扱い', () => {
      afterEach(() => {
        window.history.replaceState(null, '', window.location.pathname);
      });

      it('百分率符号化として解釈できないハッシュ (#%) でも、初期化が例外で止まらない。', () => {
        window.history.replaceState(null, '', '#%');

        let cleanup: (() => void) | undefined;
        expect(() => {
          cleanup = initLineNumbersViewer(container);
        }).not.toThrow();

        cleanup?.();
      });

      it('`"` を含むハッシュ (#a%22b) でも例外を投げず、同じ ID の要素をハイライトする。', () => {
        const target = document.createElement('p');
        target.id = 'a"b';
        container.querySelector('article')?.appendChild(target);
        window.history.replaceState(null, '', '#a%22b');

        let cleanup: (() => void) | undefined;
        expect(() => {
          cleanup = initLineNumbersViewer(container);
        }).not.toThrow();
        expect(target.classList.contains('line-highlight')).toBe(true);

        cleanup?.();
      });

      it('画像の読み込み後の再補正 (`load`) でも、不正なハッシュで例外を投げず、対象へスクロールする。', () => {
        const target = document.createElement('p');
        target.id = 'a"b';
        container.querySelector('article')?.appendChild(target);
        const cleanup = initLineNumbersViewer(container);
        const scrollSpy = vi
          .spyOn(window, 'scrollTo')
          .mockImplementation(() => {});

        window.history.replaceState(null, '', '#%');
        expect(() => window.dispatchEvent(new Event('load'))).not.toThrow();
        expect(scrollSpy).not.toHaveBeenCalled();

        window.history.replaceState(null, '', '#a%22b');
        expect(() => window.dispatchEvent(new Event('load'))).not.toThrow();
        expect(scrollSpy).toHaveBeenCalledTimes(1);

        scrollSpy.mockRestore();
        cleanup();
      });

      it('読み込みの完了後に初期化した場合は、未読み込みの画像の読み込みごとに、対象へ再びスクロールする。', () => {
        const article = container.querySelector('article');
        const image = document.createElement('img');
        Object.defineProperty(image, 'complete', { value: false });
        const loadedImage = document.createElement('img');
        Object.defineProperty(loadedImage, 'complete', { value: true });
        article?.prepend(image, loadedImage);
        const target = document.createElement('p');
        target.id = 'target';
        article?.appendChild(target);
        window.history.replaceState(null, '', '#target');
        const cleanup = initLineNumbersViewer(container);
        const scrollSpy = vi
          .spyOn(window, 'scrollTo')
          .mockImplementation(() => {});

        loadedImage.dispatchEvent(new Event('load'));
        expect(scrollSpy).not.toHaveBeenCalled();
        image.dispatchEvent(new Event('load'));
        expect(scrollSpy).toHaveBeenCalledTimes(1);

        cleanup();
        image.dispatchEvent(new Event('load'));
        expect(scrollSpy).toHaveBeenCalledTimes(1);
        scrollSpy.mockRestore();
      });

      it.each(['wheel', 'touchstart', 'keydown', 'pointerdown'])(
        '読者の操作 (%s) の後は、画像の読み込みで位置を引き戻さない。',
        (eventName) => {
          const article = container.querySelector('article');
          const image = document.createElement('img');
          Object.defineProperty(image, 'complete', { value: false });
          article?.prepend(image);
          const target = document.createElement('p');
          target.id = 'target';
          article?.appendChild(target);
          window.history.replaceState(null, '', '#target');
          const cleanup = initLineNumbersViewer(container);
          const scrollSpy = vi
            .spyOn(window, 'scrollTo')
            .mockImplementation(() => {});

          window.dispatchEvent(new Event(eventName));
          image.dispatchEvent(new Event('load'));

          expect(scrollSpy).not.toHaveBeenCalled();
          scrollSpy.mockRestore();
          cleanup();
        },
      );

      it('読み込みの完了前に初期化した場合は、画像の読み込みでは補正せず、`load` に任せる。', () => {
        Object.defineProperty(document, 'readyState', {
          value: 'loading',
          configurable: true,
        });
        try {
          const article = container.querySelector('article');
          const image = document.createElement('img');
          Object.defineProperty(image, 'complete', { value: false });
          article?.prepend(image);
          const target = document.createElement('p');
          target.id = 'target';
          article?.appendChild(target);
          window.history.replaceState(null, '', '#target');
          const cleanup = initLineNumbersViewer(container);
          const scrollSpy = vi
            .spyOn(window, 'scrollTo')
            .mockImplementation(() => {});

          image.dispatchEvent(new Event('load'));

          expect(scrollSpy).not.toHaveBeenCalled();
          scrollSpy.mockRestore();
          cleanup();
        } finally {
          Reflect.deleteProperty(document, 'readyState');
        }
      });

      it('本文が隠れている間は、画像の読み込みで位置を補正しない。', () => {
        const article = container.querySelector('article');
        const image = document.createElement('img');
        Object.defineProperty(image, 'complete', { value: false });
        article?.prepend(image);
        const target = document.createElement('p');
        target.id = 'target';
        article?.appendChild(target);
        window.history.replaceState(null, '', '#target');
        const cleanup = initLineNumbersViewer(container);
        const scrollSpy = vi
          .spyOn(window, 'scrollTo')
          .mockImplementation(() => {});

        const wrapper = document.createElement('div');
        container.replaceWith(wrapper);
        wrapper.appendChild(container);
        wrapper.hidden = true;
        image.dispatchEvent(new Event('load'));

        expect(scrollSpy).not.toHaveBeenCalled();
        scrollSpy.mockRestore();
        cleanup();
      });

      it('ハッシュの変更 (`hashchange`) で、不正なハッシュでも例外を投げず、対象をハイライトする。', () => {
        const target = document.createElement('p');
        target.id = 'a"b';
        container.querySelector('article')?.appendChild(target);
        const cleanup = initLineNumbersViewer(container);
        window.history.replaceState(null, '', '#a%22b');

        expect(() =>
          window.dispatchEvent(new HashChangeEvent('hashchange')),
        ).not.toThrow();
        expect(target.classList.contains('line-highlight')).toBe(true);

        cleanup();
      });

      it('後始末の後は、ハッシュの変更に反応しない。', () => {
        const cleanup = initLineNumbersViewer(container);
        cleanup();

        window.history.replaceState(null, '', '#sec-1');
        window.dispatchEvent(new HashChangeEvent('hashchange'));

        expect(
          container
            .querySelector('#sec-1')
            ?.classList.contains('line-highlight'),
        ).toBe(false);
      });
    });

    describe('ハッシュの指す要素の検索 (`findHashTargetElement`)', () => {
      it('百分率符号化を解いた ID で要素を探す。', () => {
        const target = document.createElement('h2');
        target.id = '見出し';
        container.appendChild(target);

        expect(
          findHashTargetElement(container, `#${encodeURIComponent('見出し')}`),
        ).toBe(target);
      });

      it('百分率符号化されたままの ID (日本語のラベルの脚注) を、ハッシュの元の値で探す。', () => {
        const footnoteId = `user-content-fn-${encodeURIComponent('日本')}`;
        const target = document.createElement('li');
        target.id = footnoteId;
        container.appendChild(target);

        expect(findHashTargetElement(container, `#${footnoteId}`)).toBe(target);
      });

      it('元の値と復号した値の両方に一致する要素がある場合は、元の値の要素を返す。', () => {
        const decodedMatch = document.createElement('p');
        decodedMatch.id = 'a b';
        const rawMatch = document.createElement('p');
        rawMatch.id = 'a%20b';
        container.append(decodedMatch, rawMatch);

        expect(findHashTargetElement(container, '#a%20b')).toBe(rawMatch);
      });

      it('符号化として解釈できないハッシュは、解かずに ID として扱う。', () => {
        const target = document.createElement('p');
        target.id = '%';
        container.appendChild(target);

        expect(findHashTargetElement(container, '#%')).toBe(target);
      });

      it('セレクタの記号 (`"`、`]`、`\\`) を含む ID でも例外を投げずに探す。', () => {
        for (const id of ['a"b', 'a]b', 'a\\b']) {
          const target = document.createElement('p');
          target.id = id;
          container.appendChild(target);

          expect(
            findHashTargetElement(container, `#${encodeURIComponent(id)}`),
          ).toBe(target);
        }
      });

      it('数字で始まる ID でも探す。', () => {
        const target = document.createElement('p');
        target.id = '1-intro';
        container.appendChild(target);

        expect(findHashTargetElement(container, '#1-intro')).toBe(target);
      });

      it('コンテナの外にある同じ ID の要素は返さない。', () => {
        const outside = document.createElement('div');
        outside.id = 'outside-only';
        document.body.appendChild(outside);

        expect(findHashTargetElement(container, '#outside-only')).toBeNull();

        outside.remove();
      });

      it('同じ ID の要素が複数ある場合は、文書順で最初の要素を返す。', () => {
        const first = document.createElement('p');
        first.id = 'duplicated';
        const second = document.createElement('p');
        second.id = 'duplicated';
        container.append(first, second);

        expect(findHashTargetElement(container, '#duplicated')).toBe(first);
      });

      it('空のハッシュ、`#` のみ、編集用トークンのハッシュには `null` を返す。', () => {
        const tokenTarget = document.createElement('p');
        tokenTarget.id = 'edit_token=abc';
        container.appendChild(tokenTarget);

        expect(findHashTargetElement(container, '')).toBeNull();
        expect(findHashTargetElement(container, '#')).toBeNull();
        expect(findHashTargetElement(container, '#edit_token=abc')).toBeNull();
      });
    });
  });
});
