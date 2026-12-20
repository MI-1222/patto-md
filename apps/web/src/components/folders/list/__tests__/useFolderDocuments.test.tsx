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
import type { DocumentListItem, DocumentListResponse } from '@patto-md/shared';
import {
  useFolderDocuments,
  type FolderDocumentsLoader,
  type UseFolderDocumentsResult,
} from '../useFolderDocuments';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** テスト用の文書。 */
function doc(id: string): DocumentListItem {
  return {
    id,
    title: `文書 ${id}`,
    description: null,
    expiresAt: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    attachmentCount: 0,
  } as DocumentListItem;
}

/** 文書の一覧の応答。 */
function page(
  items: DocumentListItem[],
  pageNumber: number,
  hasNext: boolean,
): DocumentListResponse {
  return { items, page: pageNumber, limit: 20, hasNext };
}

/** 解決を外から操作できる Promise。 */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('子孫をまとめた文書の取得(`useFolderDocuments`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let latest: UseFolderDocumentsResult;
  /** 描画のたびの戻り値。1 回の描画だけ見える状態を調べるために持つ。 */
  let snapshots: UseFolderDocumentsResult[];
  let load: Mock<FolderDocumentsLoader>;

  /** フックの結果を `latest` に保つ部品。 */
  function Harness(props: {
    enabled: boolean;
    slug: string;
    tag: string;
    query: string;
    descendants: boolean;
  }) {
    latest = useFolderDocuments({ ...props, load: (...args) => load(...args) });
    snapshots.push(latest);
    return null;
  }

  /** 描画する。 */
  async function render(
    props: {
      enabled?: boolean;
      slug?: string;
      tag?: string;
      query?: string;
      descendants?: boolean;
    } = {},
  ) {
    await act(async () => {
      root.render(
        <Harness
          enabled={props.enabled ?? true}
          slug={props.slug ?? 'r'}
          tag={props.tag ?? ''}
          query={props.query ?? ''}
          descendants={props.descendants ?? true}
        />,
      );
    });
  }

  beforeEach(() => {
    container = window.document.createElement('div');
    window.document.body.appendChild(container);
    root = createRoot(container);
    snapshots = [];
    load = vi.fn<FolderDocumentsLoader>();
    load.mockResolvedValue(page([], 1, false));
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('有効になったら、子孫を含めて 20 件の指定で最初のページを取得する。', async () => {
    load.mockResolvedValue(page([doc('d1')], 1, true));
    await render({ tag: 'go' });
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith('r', 1, 20, 'go', true, '');
    expect(latest.status).toBe('loaded');
    expect(latest.items.map((d) => d.id)).toEqual(['d1']);
    expect(latest.hasMore).toBe(true);
  });

  it('無効の間は、何も取得しない。', async () => {
    await render({ enabled: false });
    expect(load).not.toHaveBeenCalled();
    expect(latest.status).toBe('loading');
  });

  it('続きを読み込むと、重複を除いて足す。', async () => {
    load.mockResolvedValueOnce(page([doc('d1')], 1, true));
    await render();
    load.mockResolvedValueOnce(page([doc('d1'), doc('d2')], 2, false));
    await act(async () => latest.loadMore());
    expect(load).toHaveBeenLastCalledWith('r', 2, 20, '', true, '');
    expect(latest.items.map((d) => d.id)).toEqual(['d1', 'd2']);
    expect(latest.hasMore).toBe(false);
  });

  it('続きの読み込みを続けて 2 回求めても、重ねて取得しない。', async () => {
    load.mockResolvedValueOnce(page([doc('d1')], 1, true));
    await render();
    load.mockClear();
    load.mockResolvedValue(page([doc('d2')], 2, false));
    await act(async () => {
      latest.loadMore();
      latest.loadMore();
    });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('続きが無いときは、続きを取得しない。', async () => {
    await render();
    load.mockClear();
    await act(async () => latest.loadMore());
    expect(load).not.toHaveBeenCalled();
  });

  it('続きの読み込みに失敗しても、読み込み済みの文書を保ち、続きを求め直せる。', async () => {
    load.mockResolvedValueOnce(page([doc('d1')], 1, true));
    await render();
    load.mockRejectedValueOnce(new Error('続きを取れません。'));
    await act(async () => latest.loadMore());
    expect(latest.moreErrorMessage).toBe('続きを取れません。');
    expect(latest.status).toBe('loaded');
    expect(latest.items).toHaveLength(1);

    load.mockResolvedValueOnce(page([doc('d2')], 2, false));
    await act(async () => latest.loadMore());
    expect(latest.moreErrorMessage).toBeNull();
    expect(latest.items.map((d) => d.id)).toEqual(['d1', 'd2']);
  });

  it('最初のページの失敗は理由を持ち、再試行で読み込み直せる。', async () => {
    load.mockRejectedValueOnce(new Error('取れません。'));
    await render();
    expect(latest.status).toBe('error');
    expect(latest.errorMessage).toBe('取れません。');

    load.mockResolvedValueOnce(page([doc('d1')], 1, false));
    await act(async () => latest.retry());
    expect(latest.status).toBe('loaded');
    expect(latest.items).toHaveLength(1);
  });

  it('対象が変わったら、読み込み済みの文書を捨てて取り直す。', async () => {
    load.mockResolvedValueOnce(page([doc('old')], 1, false));
    await render();
    load.mockResolvedValueOnce(page([doc('new')], 1, false));
    await render({ tag: 'go' });
    expect(load).toHaveBeenLastCalledWith('r', 1, 20, 'go', true, '');
    expect(latest.items.map((d) => d.id)).toEqual(['new']);
  });

  it('フォルダが変わったら、そのフォルダの文書を取り直す。', async () => {
    load.mockResolvedValueOnce(page([doc('old')], 1, false));
    await render({ slug: 'a' });
    load.mockResolvedValueOnce(page([doc('new')], 1, false));
    await render({ slug: 'b' });
    expect(load).toHaveBeenLastCalledWith('b', 1, 20, '', true, '');
    expect(latest.items.map((d) => d.id)).toEqual(['new']);
  });

  it('検索語と、子孫を含めない指定を、取得の関数へ渡す。続きの取得にも引き継ぐ。', async () => {
    load.mockResolvedValueOnce(page([doc('d1')], 1, true));
    await render({ query: '設計', descendants: false });
    expect(load).toHaveBeenLastCalledWith('r', 1, 20, '', false, '設計');
    load.mockResolvedValueOnce(page([doc('d2')], 2, false));
    await act(async () => latest.loadMore());
    expect(load).toHaveBeenLastCalledWith('r', 2, 20, '', false, '設計');
  });

  it('検索語か子孫の指定が変わったら、読み込み済みの結果を捨てて取り直す。', async () => {
    load.mockResolvedValueOnce(page([doc('old')], 1, false));
    await render({ query: 'a' });
    load.mockResolvedValueOnce(page([doc('byQuery')], 1, false));
    await render({ query: 'b' });
    expect(load).toHaveBeenLastCalledWith('r', 1, 20, '', true, 'b');
    expect(latest.items.map((d) => d.id)).toEqual(['byQuery']);
    load.mockResolvedValueOnce(page([doc('byScope')], 1, false));
    await render({ query: 'b', descendants: false });
    expect(load).toHaveBeenLastCalledWith('r', 1, 20, '', false, 'b');
    expect(latest.items.map((d) => d.id)).toEqual(['byScope']);
  });

  it('対象が変わる前の応答は、成功も失敗も、あとから届いても捨てる。', async () => {
    const staleOk = deferred<DocumentListResponse>();
    load.mockReturnValueOnce(staleOk.promise);
    await render();
    load.mockResolvedValueOnce(page([doc('new')], 1, false));
    await render({ tag: 'go' });
    await act(async () => staleOk.resolve(page([doc('old')], 1, false)));
    expect(latest.items.map((d) => d.id)).toEqual(['new']);

    const staleNg = deferred<DocumentListResponse>();
    load.mockReturnValueOnce(staleNg.promise);
    await render({ tag: 'rust' });
    load.mockResolvedValueOnce(page([doc('newer')], 1, false));
    await render({ tag: 'ruby' });
    await act(async () => staleNg.reject(new Error('古い失敗。')));
    expect(latest.status).toBe('loaded');
    expect(latest.items.map((d) => d.id)).toEqual(['newer']);
  });

  it('続きの読み込み中に対象が変わったら、続きの応答を捨てる。', async () => {
    load.mockResolvedValueOnce(page([doc('d1')], 1, true));
    await render();
    const staleMore = deferred<DocumentListResponse>();
    load.mockReturnValueOnce(staleMore.promise);
    act(() => latest.loadMore());
    load.mockResolvedValueOnce(page([doc('new')], 1, false));
    await render({ tag: 'go' });
    await act(async () => staleMore.resolve(page([doc('late')], 2, false)));
    expect(latest.items.map((d) => d.id)).toEqual(['new']);
    expect(latest.isLoadingMore).toBe(false);
  });

  it('対象が変わった直後の描画で、前の対象の文書を見せない。', async () => {
    load.mockResolvedValueOnce(page([doc('old')], 1, false));
    await render();
    snapshots.length = 0;
    load.mockResolvedValueOnce(page([doc('new')], 1, false));
    await render({ tag: 'go' });
    expect(snapshots.length).toBeGreaterThan(0);
    for (const snapshot of snapshots) {
      expect(snapshot.items.map((d) => d.id)).not.toContain('old');
    }
  });

  it('検索語や子孫の指定が変わった直後の描画でも、前の対象の文書を見せない。', async () => {
    load.mockResolvedValueOnce(page([doc('old')], 1, false));
    await render({ query: 'a', descendants: true });
    for (const change of [
      { query: 'b', descendants: true },
      { query: 'b', descendants: false },
    ]) {
      snapshots.length = 0;
      load.mockResolvedValueOnce(page([doc('new')], 1, false));
      await render(change);
      expect(snapshots.length).toBeGreaterThan(0);
      for (const snapshot of snapshots) {
        expect(snapshot.items.map((d) => d.id)).not.toContain('old');
      }
      load.mockResolvedValueOnce(page([doc('old')], 1, false));
      await render({ query: 'a', descendants: true });
    }
  });

  it('無効の間は、続きの取得も再試行もしない。', async () => {
    load.mockResolvedValueOnce(page([doc('d1')], 1, true));
    await render();
    await render({ enabled: false });
    load.mockClear();
    await act(async () => latest.loadMore());
    await act(async () => latest.retry());
    expect(load).not.toHaveBeenCalled();
  });

  it('続きの読み込み中に無効にしたら、状態を初期に戻す。', async () => {
    load.mockResolvedValueOnce(page([doc('d1')], 1, true));
    await render();
    load.mockReturnValueOnce(deferred<DocumentListResponse>().promise);
    act(() => latest.loadMore());
    await render({ enabled: false });
    expect(latest.isLoadingMore).toBe(false);
    expect(latest.items).toEqual([]);
    expect(latest.status).toBe('loading');
  });

  it('無効にしたあとに届いた応答は、捨てる。', async () => {
    const pending = deferred<DocumentListResponse>();
    load.mockReturnValueOnce(pending.promise);
    await render();
    await render({ enabled: false });
    await act(async () => pending.resolve(page([doc('late')], 1, false)));
    expect(latest.items).toEqual([]);
  });
});
