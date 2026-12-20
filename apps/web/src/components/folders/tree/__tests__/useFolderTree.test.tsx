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
import type {
  DocumentListItem,
  DocumentListResponse,
  FolderChild,
  FolderDetailResponse,
} from '@patto-md/shared';
import { ProtectedFolderError } from '../../../../lib/api/client';
import {
  describeLoadError,
  useFolderTree,
  type FolderTreeLoaders,
  type UseFolderTreeResult,
} from '../useFolderTree';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** テスト用の子フォルダ。 */
function child(id: string, parentId: string): FolderChild {
  return {
    id,
    slug: id,
    title: `フォルダ ${id}`,
    description: null,
    parentId,
    depth: 1,
    visibility: 'public',
    effectiveVisibility: 'public',
    acceptSubmissions: false,
    documentCount: 0,
    createdAt: '2026-12-01T00:00:00.000Z',
    childCount: 0,
  };
}

/** テスト用の根のフォルダの応答。 */
function detailOf(id: string, children: FolderChild[]): FolderDetailResponse {
  return {
    id,
    slug: id,
    title: `フォルダ ${id}`,
    description: null,
    effectiveVisibility: 'public',
    acceptSubmissions: false,
    ancestors: [],
    children,
  } as unknown as FolderDetailResponse;
}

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
  return { items, page: pageNumber, limit: 10, hasNext };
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

describe('フォルダのツリーの読み込み(`useFolderTree`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let latest: UseFolderTreeResult;
  let loadFolder: Mock<FolderTreeLoaders['loadFolder']>;
  let loadDocuments: Mock<FolderTreeLoaders['loadDocuments']>;

  /** フックの結果を `latest` に保つ部品。 */
  function Harness({
    detail,
    tag,
    alwaysLoadId,
  }: {
    detail: FolderDetailResponse;
    tag: string;
    alwaysLoadId?: string;
  }) {
    latest = useFolderTree({
      detail,
      tag,
      alwaysLoadId,
      loaders: {
        loadFolder: (slug) => loadFolder(slug),
        loadDocuments: (slug, pageNumber, limit, tagValue) =>
          loadDocuments(slug, pageNumber, limit, tagValue),
      },
    });
    return null;
  }

  /** 描画し、非同期の読み込みを流し切る。 */
  async function render(
    detail: FolderDetailResponse,
    tag = '',
    alwaysLoadId?: string,
  ) {
    await act(async () => {
      root.render(
        <Harness detail={detail} tag={tag} alwaysLoadId={alwaysLoadId} />,
      );
    });
  }

  /** 保留中の Promise を流す。 */
  async function flush() {
    await act(async () => {
      await Promise.resolve();
    });
  }

  beforeEach(() => {
    container = window.document.createElement('div');
    window.document.body.appendChild(container);
    root = createRoot(container);
    loadFolder = vi.fn<FolderTreeLoaders['loadFolder']>();
    loadDocuments = vi.fn<FolderTreeLoaders['loadDocuments']>();
    loadDocuments.mockResolvedValue(page([], 1, false));
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('根の文書の最初のページを、10 件の指定で読み込む。', async () => {
    loadDocuments.mockResolvedValue(page([doc('d1')], 1, true));
    await render(detailOf('r', [child('a', 'r')]));
    expect(loadDocuments).toHaveBeenCalledTimes(1);
    expect(loadDocuments).toHaveBeenCalledWith('r', 1, 10, '');
    expect(loadFolder).not.toHaveBeenCalled();
    expect(latest.state.entries.r.documents.map((d) => d.id)).toEqual(['d1']);
  });

  it('フォルダを開いたときだけ、子フォルダと文書を読み込み、閉じて開き直しても取り直さない。', async () => {
    loadFolder.mockResolvedValue(detailOf('a', [child('a1', 'a')]));
    await render(detailOf('r', [child('a', 'r')]));
    expect(loadFolder).not.toHaveBeenCalled();

    await act(async () => latest.toggle('a'));
    expect(loadFolder).toHaveBeenCalledTimes(1);
    expect(loadFolder).toHaveBeenCalledWith('a');
    expect(loadDocuments).toHaveBeenCalledWith('a', 1, 10, '');
    expect(latest.state.entries.a.childIds).toEqual(['a1']);

    await act(async () => latest.toggle('a'));
    await act(async () => latest.toggle('a'));
    expect(loadFolder).toHaveBeenCalledTimes(1);
    expect(loadDocuments).toHaveBeenCalledTimes(2);
  });

  it('続きを読み込むと、次のページを足す。', async () => {
    loadDocuments.mockResolvedValueOnce(page([doc('d1')], 1, true));
    await render(detailOf('r', []));
    loadDocuments.mockResolvedValueOnce(page([doc('d2')], 2, false));
    await act(async () => latest.loadMore('r'));
    expect(loadDocuments).toHaveBeenLastCalledWith('r', 2, 10, '');
    expect(latest.state.entries.r.documents.map((d) => d.id)).toEqual([
      'd1',
      'd2',
    ]);
    expect(latest.state.entries.r.hasMoreDocuments).toBe(false);
  });

  it('続きの読み込みを続けて 2 回求めても、同じページを重ねて取得しない。', async () => {
    loadDocuments.mockResolvedValueOnce(page([doc('d1')], 1, true));
    await render(detailOf('r', []));
    loadDocuments.mockClear();
    loadDocuments.mockResolvedValue(page([doc('d2')], 2, false));
    await act(async () => {
      latest.loadMore('r');
      latest.loadMore('r');
    });
    expect(loadDocuments).toHaveBeenCalledTimes(1);
  });

  it('続きが無いときは、続きを読み込まない。', async () => {
    await render(detailOf('r', []));
    loadDocuments.mockClear();
    await act(async () => latest.loadMore('r'));
    expect(loadDocuments).not.toHaveBeenCalled();
  });

  it('失敗した読み込みは自動で繰り返さず、再試行を求めたときだけ読み込み直す。', async () => {
    loadDocuments.mockRejectedValueOnce(new Error('通信に失敗しました。'));
    await render(detailOf('r', []));
    await flush();
    expect(loadDocuments).toHaveBeenCalledTimes(1);
    expect(latest.state.entries.r.documentsStatus).toBe('error');
    expect(latest.state.entries.r.documentsError).toBe('通信に失敗しました。');

    loadDocuments.mockResolvedValueOnce(page([doc('d1')], 1, false));
    await act(async () => latest.retry('r'));
    expect(loadDocuments).toHaveBeenCalledTimes(2);
    expect(latest.state.entries.r.documentsStatus).toBe('loaded');
  });

  it('続きの読み込みの失敗は、続きの失敗として持ち、最初のページを巻き込まない。', async () => {
    loadDocuments.mockResolvedValueOnce(page([doc('d1')], 1, true));
    await render(detailOf('r', []));
    loadDocuments.mockRejectedValueOnce(new Error('続きを取れません。'));
    await act(async () => latest.loadMore('r'));
    expect(latest.state.entries.r.moreError).toBe('続きを取れません。');
    expect(latest.state.entries.r.documentsStatus).toBe('loaded');
    expect(latest.state.entries.r.documents).toHaveLength(1);
  });

  it('子フォルダの読み込みに失敗しても、再試行で読み込み直せる。', async () => {
    loadFolder.mockRejectedValueOnce(new Error('見つかりません。'));
    await render(detailOf('r', [child('a', 'r')]));
    await act(async () => latest.toggle('a'));
    loadFolder.mockResolvedValueOnce(detailOf('a', [child('a1', 'a')]));
    await act(async () => latest.retry('a'));
    expect(loadFolder).toHaveBeenCalledTimes(2);
    expect(latest.state.entries.a.childrenStatus).toBe('loaded');
    expect(latest.state.entries.a.childIds).toEqual(['a1']);
  });

  it('続きの読み込みに失敗しても、続きを求め直して読み込める。', async () => {
    loadDocuments.mockResolvedValueOnce(page([doc('d1')], 1, true));
    await render(detailOf('r', []));
    loadDocuments.mockRejectedValueOnce(new Error('続きを取れません。'));
    await act(async () => latest.loadMore('r'));
    loadDocuments.mockResolvedValueOnce(page([doc('d2')], 2, false));
    await act(async () => latest.loadMore('r'));
    expect(loadDocuments).toHaveBeenLastCalledWith('r', 2, 10, '');
    expect(latest.state.entries.r.moreError).toBeNull();
    expect(latest.state.entries.r.documents.map((d) => d.id)).toEqual([
      'd1',
      'd2',
    ]);
  });

  it('子フォルダの読み込みの失敗を、子フォルダの失敗として持つ。', async () => {
    loadFolder.mockRejectedValueOnce(new Error('見つかりません。'));
    await render(detailOf('r', [child('a', 'r')]));
    await act(async () => latest.toggle('a'));
    expect(latest.state.entries.a.childrenStatus).toBe('error');
    expect(latest.state.entries.a.childrenError).toBe('見つかりません。');
  });

  it('絞り込みのタグが変わると、文書だけを取り直し、子フォルダは取り直さない。', async () => {
    loadFolder.mockResolvedValue(detailOf('a', []));
    await render(detailOf('r', [child('a', 'r')]));
    await act(async () => latest.toggle('a'));
    loadDocuments.mockClear();
    loadFolder.mockClear();

    await render(detailOf('r', [child('a', 'r')]), 'go');
    expect(loadFolder).not.toHaveBeenCalled();
    expect(
      loadDocuments.mock.calls.map((call) => [call[0], call[3]]).sort(),
    ).toEqual([
      ['a', 'go'],
      ['r', 'go'],
    ]);
  });

  it('絞り込みが変わる前の応答は、あとから届いても捨てる。', async () => {
    const stale = deferred<DocumentListResponse>();
    loadDocuments.mockReturnValueOnce(stale.promise);
    await render(detailOf('r', []));

    loadDocuments.mockResolvedValueOnce(page([doc('new')], 1, false));
    await render(detailOf('r', []), 'go');
    expect(latest.state.entries.r.documents.map((d) => d.id)).toEqual(['new']);

    await act(async () => {
      stale.resolve(page([doc('old')], 1, false));
    });
    expect(latest.state.entries.r.documents.map((d) => d.id)).toEqual(['new']);
  });

  it('絞り込みが変わる前の失敗も、あとから届いても捨てる。', async () => {
    const stale = deferred<DocumentListResponse>();
    loadDocuments.mockReturnValueOnce(stale.promise);
    await render(detailOf('r', []));
    loadDocuments.mockResolvedValueOnce(page([doc('new')], 1, false));
    await render(detailOf('r', []), 'go');

    await act(async () => {
      stale.reject(new Error('古い取得の失敗。'));
    });
    expect(latest.state.entries.r.documentsStatus).toBe('loaded');
    expect(latest.state.entries.r.documentsError).toBeNull();
  });

  it('閉じたフォルダでも、読み込みの対象に指定すれば、中身を読み込む。', async () => {
    loadFolder.mockResolvedValue(detailOf('a', []));
    await render(detailOf('r', [child('a', 'r')]), '', 'a');
    expect(latest.state.expanded.has('a')).toBe(false);
    expect(loadFolder).toHaveBeenCalledWith('a');
    expect(loadDocuments).toHaveBeenCalledWith('a', 1, 10, '');
    expect(latest.state.entries.a.documentsStatus).toBe('loaded');
  });

  it('読み込みの対象に指定したフォルダが閉じていても、絞り込みの変更で取り直す。', async () => {
    loadFolder.mockResolvedValue(detailOf('a', []));
    await render(detailOf('r', [child('a', 'r')]), '', 'a');
    loadDocuments.mockClear();
    await render(detailOf('r', [child('a', 'r')]), 'go', 'a');
    expect(
      loadDocuments.mock.calls.map((call) => [call[0], call[3]]).sort(),
    ).toEqual([
      ['a', 'go'],
      ['r', 'go'],
    ]);
  });

  it('失敗したフォルダは、閉じていても再試行で読み込み直せる。', async () => {
    loadFolder.mockRejectedValueOnce(new Error('見つかりません。'));
    await render(detailOf('r', [child('a', 'r')]));
    await act(async () => latest.toggle('a'));
    await act(async () => latest.toggle('a'));
    expect(latest.state.expanded.has('a')).toBe(false);
    loadFolder.mockResolvedValueOnce(detailOf('a', []));
    await act(async () => latest.retry('a'));
    expect(loadFolder).toHaveBeenCalledTimes(2);
    expect(latest.state.entries.a.childrenStatus).toBe('loaded');
  });

  it('`expand` は閉じたフォルダを開き、開いていれば何もしない。', async () => {
    loadFolder.mockResolvedValue(detailOf('a', []));
    await render(detailOf('r', [child('a', 'r')]));
    await act(async () => latest.expand('a'));
    await act(async () => latest.expand('a'));
    expect(latest.state.expanded.has('a')).toBe(true);
    expect(loadFolder).toHaveBeenCalledTimes(1);
  });

  describe('読み込みの失敗の文言(`describeLoadError`)', () => {
    it('保護されたフォルダなら、パスコードが要る旨を返す。', () => {
      const error = new ProtectedFolderError({
        id: 'x',
        slug: 'x',
        title: 'x',
        isProtected: true,
      });
      expect(describeLoadError(error, '失敗。')).toContain('パスコードで保護');
    });

    it('通常の例外なら、その理由を返し、理由が無ければ代わりの文言を返す。', () => {
      expect(describeLoadError(new Error('理由'), '失敗。')).toBe('理由');
      expect(describeLoadError(new Error(''), '失敗。')).toBe('失敗。');
      expect(describeLoadError('文字列', '失敗。')).toBe('失敗。');
    });
  });
});
