// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { DocumentListItem } from '@patto-md/shared';
import {
  describeDocumentHover,
  FolderContentsTable,
  type FolderContentsTableProps,
} from '../FolderContentsTable';
import type { TreeFolder } from '../../../../lib/folders/folderTree';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** テスト用のフォルダ。 */
function folder(id: string): TreeFolder {
  return {
    id,
    slug: id,
    title: `フォルダ ${id}`,
    description: '説明',
    effectiveVisibility: 'public',
    acceptSubmissions: false,
    documentCount: 2,
    childCount: 0,
  };
}

/** テスト用の文書。 */
function doc(
  id: string,
  overrides: Partial<DocumentListItem> = {},
): DocumentListItem {
  return {
    id,
    title: `文書 ${id}`,
    description: null,
    expiresAt: null,
    createdAt: '2026-12-01T09:00:00.000Z',
    attachmentCount: 0,
    ...overrides,
  } as DocumentListItem;
}

describe('フォルダの中身の表(`FolderContentsTable`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let props: FolderContentsTableProps;

  beforeEach(() => {
    container = window.document.createElement('div');
    window.document.body.appendChild(container);
    root = createRoot(container);
    props = {
      folders: [],
      documents: [],
      status: 'loaded',
      errorMessage: null,
      hasMore: false,
      isLoadingMore: false,
      moreErrorMessage: null,
      isFiltered: false,
      onSelectFolder: vi.fn(),
      onRetry: vi.fn(),
      onLoadMore: vi.fn(),
    };
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  /** 描画する。 */
  function render(overrides: Partial<FolderContentsTableProps> = {}) {
    props = { ...props, ...overrides };
    act(() => {
      root.render(<FolderContentsTable {...props} />);
    });
  }

  /** 文字列でボタンを探す。 */
  function button(text: string): HTMLButtonElement | undefined {
    return [...container.querySelectorAll('button')].find(
      (b) => b.textContent === text,
    );
  }

  it('列見出しは、タイトル、タグ、期限の 3 つ。', () => {
    render();
    expect(
      [...container.querySelectorAll('th')].map((th) => th.textContent),
    ).toEqual(['タイトル', 'タグ', '期限']);
  });

  it('子フォルダを先に、文書を後に並べる。', () => {
    render({ folders: [folder('a')], documents: [doc('d1')] });
    const rows = [...container.querySelectorAll('tbody tr')];
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining('フォルダ a'),
      expect.stringContaining('文書 d1'),
    ]);
  });

  it('子フォルダの行を押すと、そのフォルダを選ぶ。', () => {
    render({ folders: [folder('a')] });
    act(() => button('フォルダ a')?.click());
    expect(props.onSelectFolder).toHaveBeenCalledWith('a');
  });

  it('文書の行は、文書のページへのリンクにする。', () => {
    render({ documents: [doc('d 1')] });
    expect(container.querySelector('a')?.getAttribute('href')).toBe('/p/d%201');
  });

  it('タグは先頭の 3 件を出し、2 件以上が隠れるときは「ほか N 件」を添える。', () => {
    render({
      documents: [doc('d1', { tags: ['t1', 't2', 't3', 't4', 't5'] })],
    });
    const cell = container.querySelectorAll('tbody tr td')[1];
    expect(cell.textContent).toContain('t1t2t3');
    expect(cell.textContent).not.toContain('t4');
    expect(cell.textContent).toContain('ほか 2 件');
  });

  it('期限を表示し、24 時間未満なら強調する。', () => {
    const soon = new Date(Date.now() + 3 * 3600 * 1000).toISOString();
    render({ documents: [doc('d1', { expiresAt: soon }), doc('d2')] });
    const cells = [...container.querySelectorAll('tbody tr td:last-child')];
    expect(cells[0].textContent).toMatch(/^残り [23]時間$/);
    expect(cells[0].className).toContain('text-amber-300');
    expect(cells[1].textContent).toBe('無期限');
    expect(cells[1].className).not.toContain('text-amber-300');
  });

  it('文書の行の title に、説明、フォルダ、作成日を出す。', () => {
    const document = doc('d1', {
      description: '概要',
      folder: { id: 'f', slug: 'f', title: '資料' },
    });
    expect(describeDocumentHover(document)).toBe(
      '文書 d1\n概要\nフォルダ: 資料\n作成: 2026-12-01',
    );
    expect(describeDocumentHover(doc('d2'))).toBe('文書 d2\n作成: 2026-12-01');
  });

  it('読み込み中は、読み込み中の表示を出し、空の表示は出さない。', () => {
    render({ status: 'loading' });
    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      '読み込み中です。',
    );
    expect(container.textContent).not.toContain('空です');
  });

  it('読み込みに失敗したときは、理由と再試行を出す。', () => {
    render({ status: 'error', errorMessage: '取得に失敗しました。' });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      '取得に失敗しました。',
    );
    act(() => button('もう一度読み込む')?.click());
    expect(props.onRetry).toHaveBeenCalledTimes(1);
  });

  it('中身が無ければ空の表示を出し、絞り込み中は文言を変える。', () => {
    render();
    expect(container.textContent).toContain('このフォルダは空です。');
    render({ isFiltered: true });
    expect(container.textContent).toContain(
      '絞り込みの条件に一致する文書はありません。',
    );
  });

  it('絞り込み中は、子フォルダがあっても、一致する文書が無ければ空の表示を出す。', () => {
    render({ folders: [folder('a')], isFiltered: true });
    expect(container.textContent).toContain(
      '絞り込みの条件に一致する文書はありません。',
    );
  });

  it('行の title に、フォルダと文書の説明を付ける。', () => {
    render({
      folders: [folder('a')],
      documents: [doc('d1', { description: '概要' })],
    });
    const rows = container.querySelectorAll('tbody tr');
    expect(rows[0].getAttribute('title')).toBe('フォルダ a\n説明\n文書 2 件');
    expect(rows[1].getAttribute('title')).toBe(
      '文書 d1\n概要\n作成: 2026-12-01',
    );
  });

  it('子フォルダだけがあるときは、空の表示を出さない。', () => {
    render({ folders: [folder('a')] });
    expect(container.textContent).not.toContain('空です');
  });

  it('続きがあれば「さらに読み込む」を出し、押すと続きを読み込む。', () => {
    render({ documents: [doc('d1')], hasMore: true });
    act(() => button('さらに読み込む')?.click());
    expect(props.onLoadMore).toHaveBeenCalledTimes(1);
  });

  it('続きの読み込み中は押せず、失敗したときは理由とともに再試行を出す。', () => {
    render({ documents: [doc('d1')], hasMore: true, isLoadingMore: true });
    expect(button('読み込み中...')?.disabled).toBe(true);
    render({ isLoadingMore: false, moreErrorMessage: '続きを取れません。' });
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      '続きを取れません。',
    );
    expect(button('もう一度読み込む')).toBeDefined();
  });

  it('最初のページが読み込めていないときは、続きのボタンを出さない。', () => {
    render({ status: 'loading', hasMore: true });
    expect(button('さらに読み込む')).toBeUndefined();
  });
});
