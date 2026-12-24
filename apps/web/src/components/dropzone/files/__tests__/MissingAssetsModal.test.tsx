// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MissingAssetsModal } from '../MissingAssetsModal';
import { findFontSizeClass } from '../../../../test-utils/fontSize';
import type { MissingAsset } from '../../../../lib/markdown';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** テスト用の未解決画像。 */
const MISSING_ASSETS: MissingAsset[] = [
  {
    cleanPath: 'images/figure.png',
    refs: [],
    reason: 'not_found',
  },
];

describe('MissingAssetsModal 不足画像のモーダル', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it('開いたとき、外側の要素が不透明度のフェードで現れ、遷移の指定を持たない。', async () => {
    await act(async () => {
      root.render(
        <MissingAssetsModal
          isOpen={true}
          onClose={vi.fn()}
          missingAssets={MISSING_ASSETS}
          onAppendDrop={vi.fn()}
          onAppendFileInputChange={vi.fn()}
          onSelectCandidate={vi.fn()}
        />,
      );
    });

    const overlay = container.querySelector('[role="dialog"]');
    expect(overlay).not.toBeNull();
    expect(overlay?.classList.contains('animate-fade-in')).toBe(true);

    // 外側の要素は状態でクラスが変わらないため、遷移の指定は何も動かさない。
    const transitionClasses = Array.from(overlay?.classList ?? []).filter(
      (className) =>
        (className.split(':').pop() ?? '').startsWith('transition'),
    );
    expect(transitionClasses).toEqual([]);
  });

  it('開くと「閉じる」へフォーカスを移し、Esc キーで閉じる。背景のクリックでは閉じない。', async () => {
    const onClose = vi.fn();
    await act(async () => {
      root.render(
        <MissingAssetsModal
          isOpen={true}
          onClose={onClose}
          missingAssets={MISSING_ASSETS}
          onAppendDrop={vi.fn()}
          onAppendFileInputChange={vi.fn()}
          onSelectCandidate={vi.fn()}
        />,
      );
    });
    const overlay = container.querySelector('[role="dialog"]')!;
    expect(document.activeElement?.getAttribute('aria-label')).toBe(
      'モーダルを閉じる',
    );

    await act(async () => {
      overlay.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      overlay.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('同名のファイルが複数ある画像には候補を並べ、選んだ候補を参照のパスとともに渡す。', async () => {
    const onSelectCandidate = vi.fn();
    await act(async () => {
      root.render(
        <MissingAssetsModal
          isOpen={true}
          onClose={vi.fn()}
          missingAssets={[
            {
              cleanPath: 'img/x.png',
              refs: [],
              reason: 'ambiguous_basename',
              candidatePaths: ['a/x.png', 'b/x.png'],
            },
            ...MISSING_ASSETS,
          ]}
          onAppendDrop={vi.fn()}
          onAppendFileInputChange={vi.fn()}
          onSelectCandidate={onSelectCandidate}
        />,
      );
    });

    const candidateButtons = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button[data-candidate]'),
    );
    expect(candidateButtons.map((button) => button.textContent)).toEqual([
      'a/x.png',
      'b/x.png',
    ]);
    expect(candidateButtons[1].getAttribute('aria-label')).toBe(
      'img/x.png の画像に b/x.png を使う',
    );

    await act(async () => {
      candidateButtons[1].click();
    });
    expect(onSelectCandidate).toHaveBeenCalledWith('img/x.png', 'b/x.png');
    // 選んだ項目は照合のやり直しで一覧から消えるため、フォーカスをダイアログへ移す。
    expect(document.activeElement).toBe(
      container.querySelector('[role="dialog"]'),
    );
    expect(candidateButtons[1].getAttribute('title')).toBe('b/x.png');

    // 公開できない理由の表示は、12px 以上にする。
    const reasons = Array.from(container.querySelectorAll('span, p')).filter(
      (element) =>
        /^(同名衝突|同じ名前のファイルが複数あります。)/.test(
          element.textContent ?? '',
        ),
    );
    expect(reasons).toHaveLength(2);
    for (const element of reasons) {
      expect(findFontSizeClass(element)).toBe('text-xs');
    }
  });

  it('ファイルの選択は、公開できる画像の形式だけを受け付ける。', async () => {
    await act(async () => {
      root.render(
        <MissingAssetsModal
          isOpen={true}
          onClose={vi.fn()}
          missingAssets={MISSING_ASSETS}
          onAppendDrop={vi.fn()}
          onAppendFileInputChange={vi.fn()}
          onSelectCandidate={vi.fn()}
        />,
      );
    });

    const accept = container
      .querySelector('input[type="file"]')
      ?.getAttribute('accept')
      ?.split(',')
      .sort();
    expect(accept).toEqual(
      [
        'image/png',
        'image/jpeg',
        'image/gif',
        'image/webp',
        'image/svg+xml',
        '.png',
        '.jpg',
        '.jpeg',
        '.gif',
        '.webp',
        '.svg',
      ].sort(),
    );
  });

  /** モーダルを開き、追加入力の領域と、その中のファイルの入力欄を返す。 */
  async function renderDropArea() {
    await act(async () => {
      root.render(
        <MissingAssetsModal
          isOpen={true}
          onClose={vi.fn()}
          missingAssets={MISSING_ASSETS}
          onAppendDrop={vi.fn()}
          onAppendFileInputChange={vi.fn()}
          onSelectCandidate={vi.fn()}
        />,
      );
    });
    const input =
      container.querySelector<HTMLInputElement>('input[type="file"]')!;
    return { area: input.parentElement!, input };
  }

  it('追加入力の領域は、子要素の上へドラッグしても強調を保ち、外へ出ると消す。', async () => {
    const { area } = await renderDropArea();
    const child = area.querySelector('p')!;
    const drag = async (type: string, target: Element) => {
      await act(async () => {
        target.dispatchEvent(
          new Event(type, { bubbles: true, cancelable: true }),
        );
      });
    };

    await drag('dragenter', area);
    // 子要素へ移るときは、子の `dragenter` の後に、移る前の要素の `dragleave` が届く。
    await drag('dragenter', child);
    await drag('dragleave', area);
    expect(area.className).toContain('border-blue-500');

    await drag('dragleave', child);
    expect(area.className).not.toContain('border-blue-500');
  });

  it('追加入力の領域は、Tab で移動でき、Enter と Space でファイルの選択を開く。', async () => {
    const { area, input } = await renderDropArea();
    const click = vi.spyOn(input, 'click').mockImplementation(() => {});

    expect(area.getAttribute('role')).toBe('button');
    expect(area.tabIndex).toBe(0);

    for (const key of ['Enter', ' ']) {
      await act(async () => {
        area.dispatchEvent(
          new KeyboardEvent('keydown', {
            key,
            bubbles: true,
            cancelable: true,
          }),
        );
      });
    }
    expect(click).toHaveBeenCalledTimes(2);
  });
});
