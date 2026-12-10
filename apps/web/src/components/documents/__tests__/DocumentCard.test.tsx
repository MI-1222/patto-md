// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { DocumentListItem } from '@patto-md/shared';
import { DocumentCard } from '../DocumentCard';
import { fetchDocument } from '../../../lib/api';

vi.mock('../../../lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/api')>()),
  fetchDocument: vi.fn().mockResolvedValue({
    document: { content: '# 本文' },
  }),
}));

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** チェックのアイコン (`CheckIcon`) の `path` の `d` 属性。 */
const CHECK_ICON_PATH = 'M20 6 9 17l-5-5';

/** 描画に使う文書の一覧の項目。 */
const sampleDocument: DocumentListItem = {
  id: 'abc123',
  title: 'サンプル',
  description: null,
  expiresAt: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  attachmentCount: 0,
};

describe('文書カードの完了のアイコン (`DocumentCard`)', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    vi.stubGlobal('navigator', {
      ...navigator,
      clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:sample');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /**
   * `aria-label` でボタンを探す。
   *
   * @param label - ボタンの `aria-label`。
   * @returns 該当するボタン。
   */
  const findButton = (label: string) => {
    const button = container.querySelector<HTMLButtonElement>(
      `button[aria-label="${label}"]`,
    );
    if (!button) throw new Error(`ボタン「${label}」が見つかりません。`);
    return button;
  };

  /**
   * ボタンの中の、完了と既定のアイコンを包む層を返す。
   *
   * @param button - 対象のボタン。
   * @returns チェックのアイコンの層 (`done`) と、既定のアイコンの層 (`idle`)。
   */
  const findIconLayers = (button: HTMLButtonElement) => {
    const layers = Array.from(button.querySelectorAll('svg')).map(
      (svg) => svg.parentElement as HTMLElement,
    );
    const done = layers.find((layer) =>
      layer.querySelector(`path[d="${CHECK_ICON_PATH}"]`),
    );
    const idle = layers.find((layer) => layer !== done);
    if (!done || !idle) throw new Error('アイコンの層が 2 つ見つかりません。');
    return { done, idle };
  };

  const buttonCases = [
    { name: 'URL のコピー', label: 'URLをコピー' },
    { name: 'Markdown のコピー', label: 'Markdownをコピー' },
    { name: 'Markdown のダウンロード', label: 'Markdownをダウンロード' },
  ];

  it.each(buttonCases)(
    '$name のボタンは、完了前から両方のアイコンを置き、チェックの側を透明にする。',
    async ({ label }) => {
      await act(async () => {
        root.render(<DocumentCard document={sampleDocument} />);
      });

      const { done, idle } = findIconLayers(findButton(label));

      expect(done.classList.contains('opacity-0')).toBe(true);
      expect(idle.classList.contains('opacity-100')).toBe(true);
    },
  );

  it.each(buttonCases)(
    '$name が完了すると、同じ要素のまま不透明度を入れ替え、2 秒後に戻す。',
    async ({ label }) => {
      await act(async () => {
        root.render(<DocumentCard document={sampleDocument} />);
      });
      const button = findButton(label);
      const { done, idle } = findIconLayers(button);

      vi.useFakeTimers();
      await act(async () => {
        button.click();
      });

      expect(findIconLayers(button)).toEqual({ done, idle });
      expect(done.classList.contains('opacity-100')).toBe(true);
      expect(idle.classList.contains('opacity-0')).toBe(true);

      await act(async () => {
        vi.advanceTimersByTime(2000);
      });

      expect(done.classList.contains('opacity-0')).toBe(true);
      expect(idle.classList.contains('opacity-100')).toBe(true);
    },
  );

  /**
   * 層のクラスのうち、拡大縮小とぼかしのものを返す。
   *
   * @param layer - アイコンの層。
   * @returns `scale-` か `blur-` で始まるクラス (変種の接頭辞を含む)。
   */
  const findTransformOrFilterClasses = (layer: HTMLElement) =>
    Array.from(layer.classList).filter(
      (name) => /(^|:)scale-/.test(name) || /(^|:)blur-/.test(name),
    );

  /**
   * 隠す側の層にだけ、`motion-safe:` 付きの拡大縮小とぼかしがあることを検査する。
   *
   * @param hidden - 隠れているはずの層。
   * @param shown - 表示されているはずの層。
   */
  const expectMotionOnlyOnHiddenLayer = (
    hidden: HTMLElement,
    shown: HTMLElement,
  ) => {
    const hiddenClasses = findTransformOrFilterClasses(hidden);
    expect(hiddenClasses.length).toBeGreaterThan(0);
    expect(hiddenClasses.every((name) => name.startsWith('motion-safe:'))).toBe(
      true,
    );
    expect(findTransformOrFilterClasses(shown)).toEqual([]);
  };

  it.each(buttonCases)(
    '$name のボタンは、完了の前後とも、隠す側にだけ動きを減らす設定で付かない拡大縮小とぼかしを付ける。',
    async ({ label }) => {
      await act(async () => {
        root.render(<DocumentCard document={sampleDocument} />);
      });
      const button = findButton(label);
      const { done, idle } = findIconLayers(button);

      expectMotionOnlyOnHiddenLayer(done, idle);

      await act(async () => {
        button.click();
      });

      expectMotionOnlyOnHiddenLayer(idle, done);
    },
  );

  it.each(buttonCases)(
    '$name のボタンは、2 つの層をグリッドの同じセルに重ね、どちらにも遷移を指定する。',
    async ({ label }) => {
      await act(async () => {
        root.render(<DocumentCard document={sampleDocument} />);
      });

      const { done, idle } = findIconLayers(findButton(label));

      expect(done.parentElement).toBe(idle.parentElement);
      expect(done.parentElement?.classList.contains('grid')).toBe(true);
      for (const layer of [done, idle]) {
        expect(layer.classList.contains('col-start-1')).toBe(true);
        expect(layer.classList.contains('row-start-1')).toBe(true);
        expect(
          Array.from(layer.classList).some((name) =>
            name.startsWith('transition-['),
          ),
        ).toBe(true);
      }
    },
  );

  it.each([
    {
      name: 'クリップボードへの書き込みに失敗した URL のコピー',
      label: 'URLをコピー',
      failure: 'clipboard',
    },
    {
      name: '本文の取得に失敗した Markdown のコピー',
      label: 'Markdownをコピー',
      failure: 'fetch',
    },
    {
      name: '本文の取得に失敗した Markdown のダウンロード',
      label: 'Markdownをダウンロード',
      failure: 'fetch',
    },
  ])(
    '$name では、チェックの側を透明のまま残す。',
    async ({ label, failure }) => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      if (failure === 'clipboard') {
        vi.stubGlobal('navigator', {
          ...navigator,
          clipboard: {
            writeText: vi.fn().mockRejectedValue(new Error('denied')),
          },
        });
      } else {
        vi.mocked(fetchDocument).mockRejectedValueOnce(new Error('failed'));
      }
      await act(async () => {
        root.render(<DocumentCard document={sampleDocument} />);
      });
      const button = findButton(label);

      await act(async () => {
        button.click();
      });

      const { done, idle } = findIconLayers(button);
      expect(done.classList.contains('opacity-0')).toBe(true);
      expect(idle.classList.contains('opacity-100')).toBe(true);
    },
  );
});
