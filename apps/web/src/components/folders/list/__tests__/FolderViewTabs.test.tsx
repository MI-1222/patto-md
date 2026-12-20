// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act, useState } from 'react';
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

  describe('キーボードの操作', () => {
    /** タブの要素を返す。 */
    const tabButtons = () => [
      ...container.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
    ];

    /**
     * 親の状態を持つタブを描画する。
     *
     * @param initialView - 最初の表示。
     * @param accepts - 切り替えを受け入れるか。`false` は、確認を取り消した場合を表す。
     * @returns `onChange` の呼び出しを記録する関数。
     */
    async function renderWithState(
      initialView: 'documents' | 'settings',
      accepts = true,
    ) {
      const onChange = vi.fn();
      function Harness() {
        const [view, setView] = useState(initialView);
        return (
          <FolderViewTabs
            view={view}
            onChange={(next) => {
              onChange(next);
              if (accepts) setView(next);
            }}
          />
        );
      }
      await act(async () => {
        root.render(<Harness />);
      });
      return onChange;
    }

    /** 指定のタブでキーを押し、既定の動作が止められたかを返す。 */
    async function press(
      tab: HTMLElement,
      key: string,
      modifiers: KeyboardEventInit = {},
    ): Promise<boolean> {
      const event = new KeyboardEvent('keydown', {
        key,
        bubbles: true,
        cancelable: true,
        ...modifiers,
      });
      await act(async () => {
        tab.dispatchEvent(event);
      });
      return event.defaultPrevented;
    }

    it('選択中のタブだけを Tab キーの対象にする。', async () => {
      await renderWithState('settings');
      expect(tabButtons().map((tab) => tab.tabIndex)).toEqual([-1, 0]);
    });

    it('矢印キーで隣のタブを選び、そのタブへフォーカスを移す。端では反対側へ回る。', async () => {
      const onChange = await renderWithState('documents');

      await press(tabButtons()[0], 'ArrowRight');
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenLastCalledWith('settings');
      expect(document.activeElement).toBe(tabButtons()[1]);
      expect(tabButtons().map((tab) => tab.tabIndex)).toEqual([-1, 0]);

      await press(tabButtons()[1], 'ArrowRight');
      expect(onChange).toHaveBeenCalledTimes(2);
      expect(onChange).toHaveBeenLastCalledWith('documents');
      expect(document.activeElement).toBe(tabButtons()[0]);

      await press(tabButtons()[0], 'ArrowLeft');
      expect(onChange).toHaveBeenCalledTimes(3);
      expect(onChange).toHaveBeenLastCalledWith('settings');
    });

    it('Home と End で、先頭と末尾のタブを選ぶ。', async () => {
      const onChange = await renderWithState('settings');

      await press(tabButtons()[1], 'Home');
      expect(onChange).toHaveBeenLastCalledWith('documents');
      expect(document.activeElement).toBe(tabButtons()[0]);

      await press(tabButtons()[0], 'End');
      expect(onChange).toHaveBeenLastCalledWith('settings');
      expect(document.activeElement).toBe(tabButtons()[1]);
    });

    it('今と同じタブへ移すキーでは、切り替えを呼ばない。', async () => {
      const onChange = await renderWithState('documents');

      await press(tabButtons()[0], 'Home');

      expect(onChange).not.toHaveBeenCalled();
    });

    it('切り替えが取り消されたときは、フォーカスを移さず、選択中のタブの Tab キーの対象も変えない。', async () => {
      const onChange = await renderWithState('settings', false);
      tabButtons()[1].focus();

      await press(tabButtons()[1], 'ArrowLeft');

      expect(onChange).toHaveBeenCalledWith('documents');
      expect(document.activeElement).toBe(tabButtons()[1]);
      expect(tabButtons().map((tab) => tab.tabIndex)).toEqual([-1, 0]);
    });

    it('タブを移すキーでは、ブラウザの既定の動作 (スクロールなど) を止め、関係のないキーでは止めない。', async () => {
      await renderWithState('documents');

      expect(await press(tabButtons()[0], 'ArrowRight')).toBe(true);
      expect(await press(tabButtons()[1], 'Home')).toBe(true);
      expect(await press(tabButtons()[0], 'ArrowDown')).toBe(false);
      expect(await press(tabButtons()[0], 'a')).toBe(false);
    });

    it('Alt、Ctrl、Meta を押しているときは、切り替えず、ブラウザの操作 (戻るなど) を止めない。', async () => {
      const onChange = await renderWithState('documents');

      expect(await press(tabButtons()[0], 'ArrowRight', { altKey: true })).toBe(
        false,
      );
      expect(
        await press(tabButtons()[0], 'ArrowRight', { metaKey: true }),
      ).toBe(false);
      expect(
        await press(tabButtons()[0], 'ArrowRight', { ctrlKey: true }),
      ).toBe(false);
      expect(onChange).not.toHaveBeenCalled();
    });
  });
});
