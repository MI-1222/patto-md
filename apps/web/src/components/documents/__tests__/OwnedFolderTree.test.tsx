// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { OwnedFolderRow } from '../../../lib/folders/ownedFolders';
import { OwnedFolderTree, type OwnedFolderTreeProps } from '../OwnedFolderTree';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** テスト用の行を作る。 */
const row = (overrides: Partial<OwnedFolderRow> = {}): OwnedFolderRow => ({
  id: 'f1',
  slug: 'notes',
  title: 'メモ',
  depth: 0,
  documentCount: 3,
  hasChildren: false,
  expanded: false,
  ...overrides,
});

describe('自分のフォルダのツリー(`OwnedFolderTree`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  const onSelect = vi.fn();
  const onToggle = vi.fn();
  const onRetry = vi.fn();
  const onCreateFolder = vi.fn();

  beforeEach(() => {
    onSelect.mockClear();
    onToggle.mockClear();
    onRetry.mockClear();
    onCreateFolder.mockClear();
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

  const render = async (props: Partial<OwnedFolderTreeProps> = {}) => {
    await act(async () => {
      root.render(
        <OwnedFolderTree
          rows={[]}
          status="loaded"
          selectedSlug=""
          selectedTitle=""
          onSelect={onSelect}
          onToggle={onToggle}
          onRetry={onRetry}
          onCreateFolder={onCreateFolder}
          {...props}
        />,
      );
    });
  };

  const button = (label: string) =>
    Array.from(container.querySelectorAll('nav button')).find((b) =>
      (b.getAttribute('aria-label') ?? b.textContent ?? '').includes(label),
    ) as HTMLButtonElement | undefined;

  /** 狭い画面でツリーを開閉するボタン。 */
  const opener = () =>
    container.querySelector<HTMLButtonElement>('button[aria-controls]')!;

  const click = async (target: HTMLButtonElement | undefined) => {
    await act(async () => {
      target?.click();
    });
  };

  /** 開閉する枠。 */
  const panel = () =>
    document.getElementById(opener().getAttribute('aria-controls')!)!;

  /** ツリーが、狭い画面で隠れているか。 */
  const isHiddenWhenNarrow = () => panel().classList.contains('hidden');

  it('フォルダが無いときは、その旨と「すべての自分の文書」を出す。', async () => {
    await render();
    expect(container.textContent).toContain('フォルダはまだありません。');
    expect(button('すべての自分の文書')?.getAttribute('aria-current')).toBe(
      'true',
    );
  });

  it('フォルダ名と文書の件数を出し、選んだ行に aria-current を付ける。', async () => {
    await render({ rows: [row()], selectedSlug: 'notes' });
    expect(container.textContent).toContain('メモ');
    expect(container.textContent).toContain('3');
    expect(button('メモ')?.getAttribute('aria-current')).toBe('true');
    expect(
      button('すべての自分の文書')?.getAttribute('aria-current'),
    ).toBeNull();
  });

  it('件数には、一覧の件数と合わない場合がある理由を、ホバーの説明として添える。', async () => {
    await render({ rows: [row()], selectedSlug: undefined });

    const count = [...container.querySelectorAll('span[title]')].find(
      (element) => element.textContent === '3',
    );
    expect(count?.getAttribute('title')).toContain('公開中で期限内の文書の数');
    expect(count?.getAttribute('title')).toContain('一覧の件数と合わない');
  });

  it('フォルダを押すと slug で、「すべての自分の文書」を押すと空文字で onSelect を呼ぶ。', async () => {
    await render({ rows: [row()], selectedSlug: 'notes' });
    await act(async () => {
      button('メモ')?.click();
    });
    expect(onSelect).toHaveBeenLastCalledWith('notes');
    await act(async () => {
      button('すべての自分の文書')?.click();
    });
    expect(onSelect).toHaveBeenLastCalledWith('');
  });

  it('子を持つフォルダだけに開閉の矢印を出し、押すと ID で onToggle を呼ぶ。', async () => {
    await render({
      rows: [
        row({ id: 'p', slug: 'p', title: '親', hasChildren: true }),
        row({ id: 'c', slug: 'c', title: '子', depth: 1 }),
      ],
    });
    expect(button('子を')).toBeUndefined();
    const toggle = button('親を開く');
    expect(toggle?.getAttribute('aria-expanded')).toBe('false');
    await act(async () => {
      toggle?.click();
    });
    expect(onToggle).toHaveBeenCalledWith('p');
  });

  it('開いているフォルダの矢印は、閉じる操作として表す。', async () => {
    await render({
      rows: [
        row({
          id: 'p',
          slug: 'p',
          title: '親',
          hasChildren: true,
          expanded: true,
        }),
      ],
    });
    expect(button('親を閉じる')?.getAttribute('aria-expanded')).toBe('true');
  });

  it('読み込み中と失敗を区別し、失敗では再読み込みの操作を出す。', async () => {
    await render({ status: 'loading' });
    expect(container.textContent).toContain('読み込み中...');

    await render({ status: 'error' });
    expect(container.textContent).toContain('フォルダを読み込めませんでした。');
    await act(async () => {
      button('再試行')?.click();
    });
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('「新しいフォルダ」を押すと onCreateFolder を呼ぶ。', async () => {
    await render({ rows: [row()] });
    await act(async () => {
      button('新しいフォルダ')?.click();
    });
    expect(onCreateFolder).toHaveBeenCalledTimes(1);
  });

  it('フォルダが無いときと、一覧の読み込みに失敗したときも、「新しいフォルダ」を出す。', async () => {
    await render();
    expect(button('新しいフォルダ')).toBeDefined();

    await render({ status: 'error' });
    expect(button('新しいフォルダ')).toBeDefined();
  });

  it('狭い画面では閉じた状態で出し、ボタンで開閉する。広い画面では常に表示する。', async () => {
    await render({ rows: [row()] });

    expect(opener().getAttribute('aria-expanded')).toBe('false');
    expect(panel().querySelector('nav')).not.toBeNull();
    expect(opener().classList.contains('min-[900px]:hidden')).toBe(true);
    expect(panel().classList.contains('min-[900px]:block')).toBe(true);
    expect(isHiddenWhenNarrow()).toBe(true);

    await click(opener());
    expect(opener().getAttribute('aria-expanded')).toBe('true');
    expect(isHiddenWhenNarrow()).toBe(false);
    expect(panel().classList.contains('max-h-72')).toBe(true);
    expect(panel().classList.contains('overflow-y-auto')).toBe(true);

    await click(opener());
    expect(isHiddenWhenNarrow()).toBe(true);
  });

  it.each([
    ['', '', 'フォルダ: すべての自分の文書'],
    ['notes', 'メモ', 'フォルダ: メモ'],
  ])(
    '開閉のボタンに、選んでいるフォルダ (slug=%s) を出す。',
    async (selectedSlug, selectedTitle, label) => {
      await render({ rows: [row()], selectedSlug, selectedTitle });

      expect(opener().textContent).toBe(label);
    },
  );

  it('読み込みに失敗したときは、閉じていても分かるようにする。', async () => {
    await render({ status: 'error' });

    expect(opener().textContent).toContain('読み込み失敗');
  });

  it.each(['メモ', 'すべての自分の文書'])(
    '開いたツリーで「%s」を選ぶと、閉じて開閉のボタンへフォーカスを移す。',
    async (label) => {
      await render({ rows: [row()] });
      await click(opener());

      await click(button(label));

      expect(onSelect).toHaveBeenCalledWith(label === 'メモ' ? 'notes' : '');
      expect(isHiddenWhenNarrow()).toBe(true);
      expect(document.activeElement).toBe(opener());
      expect(onSelect).toHaveBeenCalledTimes(1);
    },
  );

  it('閉じたまま選んだとき (広い画面) は、フォーカスを移さない。', async () => {
    await render({ rows: [row()] });

    await click(button('メモ'));

    expect(onSelect).toHaveBeenCalledWith('notes');
    expect(document.activeElement).not.toBe(opener());
  });

  it('子フォルダの開閉では、ツリーを閉じない。', async () => {
    await render({ rows: [row({ hasChildren: true })] });
    await click(opener());

    await click(button('メモを開く'));

    expect(onToggle).toHaveBeenCalledWith('f1');
    expect(isHiddenWhenNarrow()).toBe(false);
  });

  it('「再試行」の後は、取り直した最初の行へ、失敗が続けば「再試行」へフォーカスを移す。', async () => {
    /** 「再試行」を押し、読み込み中を経て、結果の状態にする。 */
    const retry = async (result: Partial<OwnedFolderTreeProps>) => {
      button('再試行')?.focus();
      await click(button('再試行'));
      await render({ status: 'loading' });
      await render(result);
    };
    await render({ status: 'error' });

    await retry({ status: 'error' });
    expect(document.activeElement).toBe(button('再試行'));

    await retry({ rows: [row()], status: 'loaded' });
    expect(document.activeElement).toBe(button('メモ'));
  });
});
