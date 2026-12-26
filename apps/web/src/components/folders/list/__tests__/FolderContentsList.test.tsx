// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { DocumentListItem } from '@patto-md/shared';
import {
  FolderContentsList,
  type FolderContentsListProps,
} from '../FolderContentsList';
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

describe('フォルダの中身の一覧 (`FolderContentsList`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let props: FolderContentsListProps;

  beforeEach(() => {
    container = window.document.createElement('div');
    window.document.body.appendChild(container);
    root = createRoot(container);
    props = {
      folders: [],
      documents: [],
      currentFolderSlug: 'f',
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
  function render(overrides: Partial<FolderContentsListProps> = {}) {
    props = { ...props, ...overrides };
    act(() => {
      root.render(<FolderContentsList {...props} />);
    });
  }

  /** 文字列でボタンを探す。 */
  function button(text: string): HTMLButtonElement | undefined {
    return [...container.querySelectorAll('button')].find(
      (b) => b.textContent === text,
    );
  }

  /** 一覧の行。 */
  const rows = () => [...container.querySelectorAll('li')];

  it('子フォルダを先に、文書を後に並べる。', () => {
    render({ folders: [folder('a')], documents: [doc('d1')] });
    expect(rows().map((row) => row.textContent)).toEqual([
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
    expect(rows()[0].textContent).toContain('t1t2t3');
    expect(rows()[0].textContent).not.toContain('t4');
    expect(rows()[0].textContent).toContain('ほか 2 件');
  });

  it('期限を表示し、24 時間未満なら強調する。', () => {
    const soon = new Date(Date.now() + 3 * 3600 * 1000).toISOString();
    render({ documents: [doc('d1', { expiresAt: soon }), doc('d2')] });
    const expiryOf = (row: Element, pattern: RegExp) =>
      [...row.querySelectorAll('span')].find((span) =>
        pattern.test(span.textContent ?? ''),
      );
    expect(expiryOf(rows()[0], /^残り [23]時間$/)?.className).toContain(
      'text-warning',
    );
    expect(expiryOf(rows()[1], /^無期限$/)?.className).not.toContain(
      'text-warning',
    );
  });

  it('抜粋と子フォルダの説明と件数を、ホバーしなくても読める形で出す。', () => {
    render({
      folders: [folder('a')],
      documents: [doc('d1', { description: '概要' })],
    });
    expect(rows()[0].querySelector('p')?.textContent).toBe('説明');
    expect(rows()[0].textContent).toContain('文書 2 件');
    expect(rows()[1].querySelector('p')?.textContent).toBe('概要');
    expect(
      rows().flatMap((row) => [...row.querySelectorAll('[title]')]),
    ).toEqual([...container.querySelectorAll('time')]);
  });

  it('作成の日時を、行の中に出す。', () => {
    render({ documents: [doc('d1')] });
    const time = rows()[0].querySelector('time');
    expect(time?.getAttribute('dateTime')).toBe('2026-12-01T09:00:00.000Z');
    expect(time?.textContent).not.toBe('');
  });

  it('別のフォルダの文書には、行のリンクより前面に、所属フォルダのリンクを添える。', () => {
    render({
      documents: [
        doc('d1', { folder: { id: 'x', slug: 'other', title: '資料' } }),
      ],
    });
    const link = container.querySelector('a[href="/f/other"]');
    expect(link?.textContent).toBe('資料');
    expect(link?.classList).toContain('relative');
    expect(link?.classList).toContain('z-10');
  });

  it('表示中のフォルダの文書には、所属フォルダを添えない。', () => {
    render({
      documents: [doc('d1', { folder: { id: 'x', slug: 'f', title: '資料' } })],
    });
    expect(container.querySelector('a[href="/f/f"]')).toBeNull();
    expect(rows()[0].textContent).not.toContain('資料');
  });

  it.each([true, false])(
    '子フォルダの投稿の受付が %s のとき、「投稿受付中」の有無を合わせる。',
    (acceptSubmissions) => {
      render({ folders: [{ ...folder('a'), acceptSubmissions }] });
      expect(rows()[0].textContent?.includes('投稿受付中')).toBe(
        acceptSubmissions,
      );
    },
  );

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
    act(() => button('再試行')?.click());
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
    expect(button('再試行')).toBeDefined();
  });

  it('最初のページが読み込めていないときは、続きのボタンを出さない。', () => {
    render({ status: 'loading', hasMore: true });
    expect(button('さらに読み込む')).toBeUndefined();
  });

  describe('読み込みのボタンを押した後のフォーカス', () => {
    /** ボタンにフォーカスを置いてから押す。 */
    const press = (text: string) => {
      const target = button(text)!;
      target.focus();
      act(() => target.click());
    };

    it('続きを読み込めたら、足した最初の行へ移す。', () => {
      render({ documents: [doc('d1')], hasMore: true });
      press('さらに読み込む');
      render({ isLoadingMore: true });
      render({
        documents: [doc('d1'), doc('d2'), doc('d3')],
        isLoadingMore: false,
      });
      expect(document.activeElement?.textContent).toBe('文書 d2');
    });

    it('最初のページの再試行に失敗したら「再試行」へ、成功したら最初の行へ移す。', () => {
      render({ status: 'error', errorMessage: '取れません。' });
      press('再試行');
      render({ status: 'loading' });
      render({ status: 'error' });
      expect(document.activeElement).toBe(button('再試行'));

      press('再試行');
      render({ status: 'loading' });
      render({ status: 'loaded', documents: [doc('d1')] });
      expect(document.activeElement?.textContent).toBe('文書 d1');
    });

    it('待つ間に利用者が別の要素へ移っていれば、奪わない。', () => {
      render({ documents: [doc('d1')], hasMore: true });
      press('さらに読み込む');
      render({ isLoadingMore: true });
      const row = container.querySelector<HTMLElement>('li a')!;
      row.focus();
      render({ documents: [doc('d1'), doc('d2')], isLoadingMore: false });
      expect(document.activeElement).toBe(row);
    });
  });
});
