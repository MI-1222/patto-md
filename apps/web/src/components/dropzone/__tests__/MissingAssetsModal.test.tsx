// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MissingAssetsModal } from '../MissingAssetsModal';
import type { MissingAsset } from '../../../lib/markdown';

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
});
