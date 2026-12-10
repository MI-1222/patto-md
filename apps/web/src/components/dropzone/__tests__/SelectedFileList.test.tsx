// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { SelectedFileList } from '../SelectedFileList';
import type { ParsedFiles } from '../types';

vi.mock('../../turnstile', () => ({
  TurnstileWidget: () => null,
}));

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('公開の操作部 (`SelectedFileList`)', () => {
  let container: HTMLDivElement;
  let root: Root;

  /** Markdown ファイルが無い状態。公開前の通知を表示させる。 */
  const emptyFiles: ParsedFiles = {
    markdownFile: null,
    assetFiles: new Map(),
    totalSize: 0,
    isTotalSizeExceeded: false,
    hasInvalidFiles: false,
  };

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

  /** 公開の操作部を描画する。 */
  const renderList = async () => {
    await act(async () => {
      root.render(
        <SelectedFileList
          parsedFiles={emptyFiles}
          reconciliation={null}
          previewUrlMap={new Map()}
          ast={null}
          title={null}
          isResolving={false}
          isReadyToPublish={false}
          onOpenMissingModal={() => {}}
          onReset={() => {}}
        />,
      );
    });
  };

  it('パスコード保護を選んでも、通知の文言と操作群を同じ行に並べず、通知を操作群より前に置く。', async () => {
    await renderList();

    const visibilitySelect =
      container.querySelector<HTMLSelectElement>('#visibility-select');
    expect(visibilitySelect).not.toBeNull();

    // パスコードの入力欄で操作群の幅が広がる状態にする。
    await act(async () => {
      const nativeSetter = Object.getOwnPropertyDescriptor(
        window.HTMLSelectElement.prototype,
        'value',
      )?.set;
      nativeSetter?.call(visibilitySelect, 'protected');
      visibilitySelect!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const passcodeInput = container.querySelector(
      'input[placeholder="パスコード (4〜32文字)"]',
    );
    expect(passcodeInput).not.toBeNull();

    const notice = Array.from(container.querySelectorAll('p')).find(
      (element) =>
        element.textContent === 'Markdownファイルをドロップしてください。',
    );
    expect(notice).toBeDefined();

    // 通知と操作群を含む最も内側の要素を、公開の操作部の外枠とみなす。
    let actionArea: Element | null = notice!.parentElement;
    while (actionArea && !actionArea.contains(passcodeInput)) {
      actionArea = actionArea.parentElement;
    }
    expect(actionArea).not.toBeNull();

    const layoutClasses = Array.from(actionArea!.classList);
    expect(layoutClasses).toContain('flex-col');
    expect(
      layoutClasses.filter((name) => /(^|:)flex-row(-reverse)?$/.test(name)),
    ).toEqual([]);
    expect(
      notice!.compareDocumentPosition(visibilitySelect!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});
