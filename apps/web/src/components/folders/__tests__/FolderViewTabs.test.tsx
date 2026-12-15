// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { FolderViewTabs } from '../FolderViewTabs';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('フォルダの表示のタブ(`FolderViewTabs`)', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  /** タブの文言と選択の状態を返す。 */
  function tabs(): [string, string | null][] {
    return [...container.querySelectorAll('[role="tab"]')].map((tab) => [
      tab.textContent ?? '',
      tab.getAttribute('aria-selected'),
    ]);
  }

  it('文書と設定のタブを並べ、今の表示のタブだけを選択中にする。', async () => {
    await act(async () => {
      root.render(<FolderViewTabs view="settings" onChange={vi.fn()} />);
    });
    expect(tabs()).toEqual([
      ['文書', 'false'],
      ['設定', 'true'],
    ]);
    await act(async () => {
      root.render(<FolderViewTabs view="documents" onChange={vi.fn()} />);
    });
    expect(tabs()).toEqual([
      ['文書', 'true'],
      ['設定', 'false'],
    ]);
  });

  it('押したタブの表示を渡す。', async () => {
    const onChange = vi.fn();
    await act(async () => {
      root.render(<FolderViewTabs view="documents" onChange={onChange} />);
    });
    const [documents, settings] = [...container.querySelectorAll('button')];
    await act(async () => settings?.click());
    expect(onChange).toHaveBeenLastCalledWith('settings');
    await act(async () => documents?.click());
    expect(onChange).toHaveBeenLastCalledWith('documents');
  });
});
