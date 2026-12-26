// @vitest-environment happy-dom
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { DocumentListItem, FolderDetailResponse } from '@patto-md/shared';
import { describeFolderHover, FolderTree } from '../FolderTree';
import {
  applyDocuments,
  createFolderTree,
  flattenTree,
  type TreeFolder,
  type TreeRow,
} from '../../../../lib/folders/folderTree';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** テスト用のフォルダ。 */
function folder(id: string, overrides: Partial<TreeFolder> = {}): TreeFolder {
  return {
    id,
    slug: id,
    title: `フォルダ ${id}`,
    description: null,
    effectiveVisibility: 'public',
    acceptSubmissions: false,
    documentCount: 0,
    childCount: 0,
    ...overrides,
  };
}

/** テスト用の文書。 */
function document_(
  id: string,
  overrides: Partial<DocumentListItem> = {},
): DocumentListItem {
  return {
    id,
    title: `文書 ${id}`,
    description: null,
    expiresAt: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    attachmentCount: 0,
    ...overrides,
  } as DocumentListItem;
}

/** 根 > a(開) > [a1(閉), 文書 d1, さらに読み込む] と b(閉) の行。 */
function sampleRows(): TreeRow[] {
  return [
    {
      type: 'folder',
      key: 'f:root',
      depth: 0,
      folderId: 'root',
      folder: folder('root'),
      expanded: true,
      loading: false,
    },
    {
      type: 'folder',
      key: 'f:a',
      depth: 1,
      folderId: 'a',
      folder: folder('a'),
      expanded: true,
      loading: false,
    },
    {
      type: 'folder',
      key: 'f:a1',
      depth: 2,
      folderId: 'a1',
      folder: folder('a1'),
      expanded: false,
      loading: false,
    },
    {
      type: 'document',
      key: 'd:a:d1',
      depth: 2,
      folderId: 'a',
      document: document_('d1'),
    },
    {
      type: 'more',
      key: 'm:a',
      depth: 2,
      folderId: 'a',
      loading: false,
      errorMessage: null,
    },
    {
      type: 'folder',
      key: 'f:b',
      depth: 1,
      folderId: 'b',
      folder: folder('b'),
      expanded: false,
      loading: false,
    },
  ];
}

describe('フォルダの階層ツリー(`FolderTree`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let handlers: {
    onToggleFolder: Mock<(id: string) => void>;
    onSelectFolder: Mock<(id: string) => void>;
    onOpenDocument: Mock<(document: DocumentListItem) => void>;
    onLoadMore: Mock<(id: string) => void>;
    onRetry: Mock<(id: string) => void>;
  };

  beforeEach(() => {
    container = window.document.createElement('div');
    window.document.body.appendChild(container);
    root = createRoot(container);
    handlers = {
      onToggleFolder: vi.fn<(id: string) => void>(),
      onSelectFolder: vi.fn<(id: string) => void>(),
      onOpenDocument: vi.fn<(document: DocumentListItem) => void>(),
      onLoadMore: vi.fn<(id: string) => void>(),
      onRetry: vi.fn<(id: string) => void>(),
    };
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  /** 描画する。 */
  function render(rows: TreeRow[], selectedFolderId = 'root') {
    act(() => {
      root.render(
        <FolderTree
          rows={rows}
          selectedFolderId={selectedFolderId}
          {...handlers}
        />,
      );
    });
  }

  /** 行を、キーで探す。 */
  function item(key: string): HTMLElement {
    const element = container.querySelector<HTMLElement>(
      `[data-tree-key="${key}"]`,
    );
    if (!element) throw new Error(`行 ${key} が見つかりません。`);
    return element;
  }

  /** 行のキー操作を送る。 */
  function press(key: string, target: HTMLElement) {
    act(() => {
      target.focus();
      target.dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
      );
    });
  }

  it('行に、階層の深さ、開閉、選択の状態が付く。', () => {
    render(sampleRows(), 'a');
    const tree = container.querySelector('[role="tree"]');
    expect(tree?.getAttribute('aria-label')).toBe('フォルダの階層');
    expect(item('f:root').getAttribute('aria-level')).toBe('1');
    expect(item('f:a1').getAttribute('aria-level')).toBe('3');
    expect(item('f:a').getAttribute('aria-expanded')).toBe('true');
    expect(item('f:b').getAttribute('aria-expanded')).toBe('false');
    expect(item('f:a').getAttribute('aria-selected')).toBe('true');
    expect(item('f:root').getAttribute('aria-selected')).toBe('false');
    expect(item('d:a:d1').hasAttribute('aria-expanded')).toBe(false);
  });

  it('キーボードで入る行は、最初の 1 行だけが tabIndex 0 になる。', () => {
    render(sampleRows());
    const zero = container.querySelectorAll('[role="treeitem"][tabindex="0"]');
    expect(zero).toHaveLength(1);
    expect(zero[0].getAttribute('data-tree-key')).toBe('f:root');
  });

  it('フォルダの行を押すと選び、矢印を押すと開閉だけを行う。', () => {
    render(sampleRows());
    act(() => item('f:b').click());
    expect(handlers.onSelectFolder).toHaveBeenCalledWith('b');
    expect(handlers.onToggleFolder).not.toHaveBeenCalled();

    handlers.onSelectFolder.mockClear();
    const arrow = item('f:b').querySelector<HTMLButtonElement>('button');
    act(() => arrow?.click());
    expect(handlers.onToggleFolder).toHaveBeenCalledWith('b');
    expect(handlers.onSelectFolder).not.toHaveBeenCalled();
  });

  it('文書の行を押すと、その文書を開く。', () => {
    render(sampleRows());
    act(() => item('d:a:d1').click());
    expect(handlers.onOpenDocument).toHaveBeenCalledTimes(1);
    expect(handlers.onOpenDocument.mock.calls[0][0].id).toBe('d1');
  });

  it('下キーで次の行へ移り、移った行が tabIndex 0 とフォーカスを持つ。', () => {
    render(sampleRows());
    press('ArrowDown', item('f:root'));
    expect(item('f:a').getAttribute('tabindex')).toBe('0');
    expect(item('f:root').getAttribute('tabindex')).toBe('-1');
    expect(window.document.activeElement).toBe(item('f:a'));
  });

  it('右キーで閉じたフォルダを開き、左キーで開いたフォルダを閉じる。', () => {
    render(sampleRows());
    press('ArrowRight', item('f:b'));
    expect(handlers.onToggleFolder).toHaveBeenCalledWith('b');
    handlers.onToggleFolder.mockClear();
    press('ArrowLeft', item('f:a'));
    expect(handlers.onToggleFolder).toHaveBeenCalledWith('a');
  });

  it('Enter でフォルダを選び、文書を開く。', () => {
    render(sampleRows());
    press('Enter', item('f:a'));
    expect(handlers.onSelectFolder).toHaveBeenCalledWith('a');
    press('Enter', item('d:a:d1'));
    expect(handlers.onOpenDocument).toHaveBeenCalledTimes(1);
  });

  it('矢印の button に起きたキー操作は、ツリーの移動として扱わない。', () => {
    render(sampleRows());
    const arrow = item('f:a').querySelector<HTMLButtonElement>('button')!;
    act(() => {
      arrow.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'ArrowDown',
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(item('f:root').getAttribute('tabindex')).toBe('0');
  });

  it('同じ行へ移る操作では、あとの描画でフォーカスが勝手に移らない。', () => {
    render(sampleRows());
    press('Home', item('f:root'));
    press('Home', item('f:root'));
    act(() => item('f:b').focus());
    render(
      sampleRows().map((row) =>
        row.key === 'f:a1' ? { ...row, expanded: true } : row,
      ),
    );
    expect(window.document.activeElement).toBe(item('f:b'));
  });

  it.each(['altKey', 'ctrlKey', 'metaKey'] as const)(
    '%s を押したキー操作は、ツリーの操作として扱わない。',
    (modifier) => {
      render(sampleRows());
      const target = item('f:a');
      const event = new KeyboardEvent('keydown', {
        key: 'ArrowLeft',
        [modifier]: true,
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        target.focus();
        target.dispatchEvent(event);
      });
      expect(event.defaultPrevented).toBe(false);
      expect(handlers.onToggleFolder).not.toHaveBeenCalled();
    },
  );

  it('クリックなどでフォーカスが移った行が、キーボードで入る行(tabIndex 0)になる。', () => {
    render(sampleRows());
    expect(item('f:root').getAttribute('tabindex')).toBe('0');
    act(() => item('f:b').focus());
    expect(item('f:b').getAttribute('tabindex')).toBe('0');
    expect(item('f:root').getAttribute('tabindex')).toBe('-1');
  });

  it('フォーカスが移った行から上キーを押すと、1 つ前の行へ移る。', () => {
    render(sampleRows());
    press('ArrowDown', item('f:root'));
    act(() => item('f:b').focus());
    press('ArrowUp', item('f:b'));
    expect(window.document.activeElement).toBe(item('d:a:d1'));
  });

  it('Home と空白で、先頭へ移り、行を選ぶ。', () => {
    render(sampleRows());
    press('End', item('f:root'));
    press('Home', item('f:b'));
    expect(window.document.activeElement).toBe(item('f:root'));
    press(' ', item('f:a'));
    expect(handlers.onSelectFolder).toHaveBeenCalledWith('a');
  });

  it('矢印の button を押すと、フォーカスがその行へ移り、キー操作を続けられる。', () => {
    render(sampleRows());
    const arrow = item('f:a').querySelector<HTMLButtonElement>('button')!;
    act(() => arrow.click());
    expect(window.document.activeElement).toBe(item('f:a'));
    expect(item('f:a').getAttribute('tabindex')).toBe('0');
  });

  it('`flattenTree` が作る行を、そのまま描画できる。', () => {
    const state = createFolderTree({
      id: 'root',
      slug: 'root',
      title: '根',
      description: null,
      parentId: null,
      depth: 0,
      visibility: 'public',
      effectiveVisibility: 'public',
      acceptSubmissions: false,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      isProtected: false,
      ancestors: [],
      children: [],
    } as unknown as FolderDetailResponse);
    const withDocs = applyDocuments(
      state,
      'root',
      [document_('d1')],
      true,
      false,
    );
    render(flattenTree(withDocs), 'root');
    expect(item('f:root').getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelectorAll('[role="treeitem"]')).toHaveLength(2);
    expect(
      [...container.querySelectorAll('button')].some(
        (b) => b.textContent === 'さらに読み込む',
      ),
    ).toBe(true);
  });

  it('フォーカスの行が消えたら、先頭の行へ戻る。', () => {
    render(sampleRows());
    press('End', item('f:root'));
    expect(item('f:b').getAttribute('tabindex')).toBe('0');
    render(sampleRows().filter((row) => row.key !== 'f:b'));
    expect(item('f:root').getAttribute('tabindex')).toBe('0');
  });

  it('「さらに読み込む」を押すと、そのフォルダの続きを読み込む。', () => {
    render(sampleRows());
    const button = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === 'さらに読み込む',
    );
    act(() => button?.click());
    expect(handlers.onLoadMore).toHaveBeenCalledWith('a');
  });

  it('続きの読み込みに失敗したときは、理由を role=alert で出し、ボタンを「再試行」にする。', () => {
    const rows = sampleRows().map((row) =>
      row.type === 'more'
        ? { ...row, errorMessage: '続きの読み込みに失敗しました。' }
        : row,
    );
    render(rows);
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      '続きの読み込みに失敗しました。',
    );
    expect(
      [...container.querySelectorAll('button')].some(
        (b) => b.textContent === '再試行',
      ),
    ).toBe(true);
  });

  it('続きの読み込み中は、ボタンを押せない。', () => {
    const rows = sampleRows().map((row) =>
      row.type === 'more' ? { ...row, loading: true } : row,
    );
    render(rows);
    const button = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === '読み込み中...',
    );
    expect(button?.disabled).toBe(true);
  });

  it('注記の行を出し、失敗した注記からは再試行できる。', () => {
    render([
      {
        type: 'folder',
        key: 'f:root',
        depth: 0,
        folderId: 'root',
        folder: folder('root'),
        expanded: true,
        loading: false,
      },
      {
        type: 'note',
        key: 'n:root:empty',
        depth: 1,
        folderId: 'x',
        note: 'empty',
        message: null,
      },
      {
        type: 'note',
        key: 'n:root:loading',
        depth: 1,
        folderId: 'y',
        note: 'loading',
        message: null,
      },
      {
        type: 'note',
        key: 'n:root:error',
        depth: 1,
        folderId: 'z',
        note: 'error',
        message: '子フォルダの読み込みに失敗しました。',
      },
    ]);
    expect(container.textContent).toContain('空のフォルダです。');
    expect(container.textContent).toContain('読み込み中です。');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      '子フォルダの読み込みに失敗しました。',
    );
    const retry = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === '再試行',
    );
    act(() => retry?.click());
    expect(handlers.onRetry).toHaveBeenCalledWith('z');
  });

  it('注記の行と「さらに読み込む」の行は、キーボードの移動の対象にならない。', () => {
    render(sampleRows());
    expect(container.querySelectorAll('[role="treeitem"]')).toHaveLength(5);
    press('ArrowDown', item('d:a:d1'));
    expect(item('f:b').getAttribute('tabindex')).toBe('0');
  });

  it('フォルダの行の title に、説明、件数、投稿受付の状態を出す。', () => {
    render([
      {
        type: 'folder',
        key: 'f:root',
        depth: 0,
        folderId: 'root',
        expanded: true,
        loading: false,
        folder: folder('root', {
          description: '説明文',
          documentCount: 3,
          childCount: 2,
          acceptSubmissions: true,
        }),
      },
    ]);
    expect(item('f:root').getAttribute('title')).toBe(
      'フォルダ root\n説明文\n文書 3 件 ・ 子フォルダ 2 件\n投稿受付中',
    );
  });

  describe('フォルダの説明(`describeFolderHover`)', () => {
    it('文書が 0 件で子フォルダも無いフォルダは、名前と文書の件数だけを返す。', () => {
      expect(describeFolderHover(folder('r'))).toBe('フォルダ r\n文書 0 件');
    });
  });

  it('「再試行」の後は、取り直した行へ、失敗が続けば「再試行」へフォーカスを移す。', () => {
    /** 根と、その下の注記か文書の行。 */
    const rowsWith = (row: Partial<TreeRow>): TreeRow[] => [
      {
        type: 'folder',
        key: 'f:root',
        depth: 0,
        folderId: 'root',
        folder: folder('root'),
        expanded: true,
        loading: false,
      },
      { depth: 1, folderId: 'root', ...row } as TreeRow,
    ];
    const note = (kind: 'error' | 'loading') =>
      rowsWith({ type: 'note', key: 'n:root', note: kind, message: null });
    const retryButton = () =>
      [...container.querySelectorAll('button')].find(
        (b) => b.textContent === '再試行',
      );
    /** 「再試行」を押し、読み込み中を経て、結果の行にする。 */
    const retry = (result: TreeRow[]) => {
      retryButton()?.focus();
      act(() => retryButton()?.click());
      render(note('loading'));
      render(result);
    };
    render(note('error'));

    retry(note('error'));
    expect(document.activeElement).toBe(retryButton());

    retry(
      rowsWith({ type: 'document', key: 'd:d1', document: document_('d1') }),
    );
    expect(document.activeElement?.getAttribute('data-tree-key')).toBe('d:d1');
  });

  it('「さらに読み込む」の後は、足した最初の行へフォーカスを移す。', () => {
    /** 根の下の文書と、続きの行。 */
    const rowsWith = (ids: string[], loading: boolean) =>
      [
        {
          type: 'folder',
          key: 'f:root',
          depth: 0,
          folderId: 'root',
          folder: folder('root'),
          expanded: true,
          loading: false,
        },
        ...ids.map((id) => ({
          type: 'document',
          key: `d:${id}`,
          depth: 1,
          folderId: 'root',
          document: document_(id),
        })),
        {
          type: 'more',
          key: 'm:root',
          depth: 1,
          folderId: 'root',
          loading,
          errorMessage: null,
        },
      ] as TreeRow[];
    render(rowsWith(['d1'], false));
    const more = container.querySelector<HTMLElement>('[data-tree-load]')!;
    more.focus();
    act(() => more.click());
    render(rowsWith(['d1'], true));
    render(rowsWith(['d1', 'd2'], false));
    expect(document.activeElement?.getAttribute('data-tree-key')).toBe('d:d2');
  });
});
