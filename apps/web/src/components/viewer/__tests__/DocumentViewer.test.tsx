// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { DocumentResponse } from '@patto-md/shared';
import { ApiError } from '../../../lib/api/client';
import {
  VIEWER_BODY_CLASS,
  VIEWER_CONTAINER_CLASS,
  VIEWER_FOOTER_CLASS,
} from '../../../lib/viewer/viewerLayout';

const fetchDocumentMock = vi.fn();
vi.mock('../../../lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/api/client')>()),
  fetchDocument: (...args: unknown[]) => fetchDocumentMock(...args),
}));

const mountBrowserRenderMock = vi.fn();
vi.mock(
  '../../../lib/viewer/browserRenderedArticle',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('../../../lib/viewer/browserRenderedArticle')
    >()),
    mountBrowserRender: (...args: unknown[]) => mountBrowserRenderMock(...args),
  }),
);

const getPasscodeViewTokenMock = vi.fn<(id: string) => string | null>();
const getFolderPasscodeViewTokenMock = vi.fn<(id: string) => string | null>();
vi.mock('../../../lib/storage/tokens', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/storage/tokens')>()),
  getPasscodeViewToken: (id: string) => getPasscodeViewTokenMock(id),
  getFolderPasscodeViewToken: (id: string) =>
    getFolderPasscodeViewTokenMock(id),
}));

const initRenderedArticleMock = vi.fn<(article: HTMLElement) => () => void>();
vi.mock('../../../lib/viewer/renderedArticle', () => ({
  initRenderedArticle: (article: HTMLElement) =>
    initRenderedArticleMock(article),
}));

// 周辺の island は、渡された値だけを確かめられる代わりの部品にする。
vi.mock('../DocumentActionBar', () => ({
  DocumentActionBar: (props: Record<string, unknown>) => (
    <div data-testid="action-bar">{JSON.stringify(props)}</div>
  ),
}));
vi.mock('../../../lib/session/useDocumentEditAccess', () => ({
  useDocumentEditAccess: () => ({
    isResolved: true,
    canEdit: false,
    editToken: null,
  }),
}));
vi.mock('../../revisions/DocumentViewTabs', () => ({
  DocumentViewTabs: (props: { bodyContainerId: string; enabled: boolean }) => (
    <div data-testid="tabs" data-revisions={String(props.enabled)}>
      {props.bodyContainerId}
    </div>
  ),
}));
vi.mock('../DocumentOutline', () => ({
  DocumentOutline: () => <div data-testid="outline" />,
}));

vi.mock('../ReportModal', () => ({
  ReportModal: (props: { documentId: string }) => (
    <div data-testid="report">{props.documentId}</div>
  ),
}));
vi.mock('../PasscodeUnlockCard', () => ({
  PasscodeUnlockCard: (props: { documentId: string }) => (
    <div data-testid="passcode-card">{props.documentId}</div>
  ),
}));
vi.mock('../FolderUnlockCard', () => ({
  FolderUnlockCard: (props: { folderSlug: string }) => (
    <div data-testid="folder-card">{props.folderSlug}</div>
  ),
}));

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

import { saveDocumentTokens } from '../../../lib/storage';
import { PUBLISHED_MARKER_STORAGE_KEY } from '../../../lib/publish/publishedMarker';
import { buildSourceHtml, DocumentViewer } from '../DocumentViewer';

/** テスト用の文書の ID。 */
const DOCUMENT_ID = 'doc123456789';

/** 公開の文書の応答を作る。 */
function createDocument(
  overrides: Partial<DocumentResponse> = {},
): DocumentResponse {
  return {
    id: DOCUMENT_ID,
    title: '検査の題名',
    content: '# 見出し\n\n本文',
    visibility: 'public',
    status: 'published',
    ownerUserId: null,
    ownerProvider: null,
    expiresAt: null,
    createdAt: '2026-12-17T00:00:00.000Z',
    updatedAt: '2026-12-17T00:00:00.000Z',
    attachments: [],
    ...overrides,
  } as DocumentResponse;
}

describe('文書の閲覧画面', () => {
  let container: HTMLDivElement;
  let root: Root;

  /** 描画して、取得の完了まで待つ。 */
  async function renderViewer(): Promise<void> {
    await act(async () => {
      root.render(<DocumentViewer />);
    });
  }

  beforeEach(() => {
    window.history.replaceState(null, '', `/p/${DOCUMENT_ID}`);
    mountBrowserRenderMock.mockResolvedValue(true);
    initRenderedArticleMock.mockReturnValue(() => undefined);
    getPasscodeViewTokenMock.mockReturnValue(null);
    getFolderPasscodeViewTokenMock.mockReturnValue(null);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.clearAllMocks();
  });

  it('取得の前は、読み込み中の案内を表示。', async () => {
    fetchDocumentMock.mockReturnValue(new Promise(() => undefined));

    await renderViewer();

    expect(container.textContent).toContain('文書を読み込んでいます。');
    expect(container.querySelector('a[href="/"]')).toBeNull();
  });

  it('現在のパスの文書を、保護の応答も受け取る形で、認証情報つきで取得。', async () => {
    fetchDocumentMock.mockResolvedValue({
      document: createDocument(),
      cacheControl: null,
    });

    await renderViewer();

    const [id, , , options] = fetchDocumentMock.mock.calls[0];
    expect(id).toBe(DOCUMENT_ID);
    expect(options).toEqual({
      allowMasked: true,
      includeCredentials: true,
      token: null,
    });
  });

  it('公開の文書は、題名と周辺の画面を表示し、本文の描画を始める。', async () => {
    fetchDocumentMock.mockResolvedValue({
      document: createDocument(),
      cacheControl: null,
    });

    await renderViewer();

    expect(container.querySelector('h1')?.textContent).toBe('検査の題名');
    // 公開直後の案内を閉じたときの、フォーカスの移し先にする。
    expect(container.querySelector('h1')?.getAttribute('tabindex')).toBe('-1');
    expect(container.querySelector('[data-testid="report"]')?.textContent).toBe(
      DOCUMENT_ID,
    );
    expect(container.querySelector('[data-testid="tabs"]')?.textContent).toBe(
      'document-body',
    );
    expect(mountBrowserRenderMock).toHaveBeenCalledTimes(1);
    const article = mountBrowserRenderMock.mock.calls[0][0] as HTMLElement;
    expect(article.matches('article')).toBe(true);
    expect(container.querySelector('#document-body')?.contains(article)).toBe(
      true,
    );
  });

  it('区切りの無い長い題名を、カードの幅で折り返す。', async () => {
    fetchDocumentMock.mockResolvedValue({
      document: createDocument(),
      cacheControl: null,
    });

    await renderViewer();

    expect(container.querySelector('h1')?.classList).toContain('wrap-anywhere');
  });

  it('本文の描画に成功したら、行番号などの機能を取り付ける。', async () => {
    fetchDocumentMock.mockResolvedValue({
      document: createDocument(),
      cacheControl: null,
    });

    await renderViewer();

    expect(initRenderedArticleMock).toHaveBeenCalledTimes(1);
  });

  it('本文の描画に失敗したら、機能を取り付けず、原文を残す。', async () => {
    mountBrowserRenderMock.mockResolvedValue(false);
    fetchDocumentMock.mockResolvedValue({
      document: createDocument(),
      cacheControl: null,
    });

    await renderViewer();

    expect(initRenderedArticleMock).not.toHaveBeenCalled();
    expect(container.querySelector('pre')?.textContent).toContain('# 見出し');
  });

  it('原文は HTML として解釈しない。', async () => {
    fetchDocumentMock.mockResolvedValue({
      document: createDocument({ content: '<script>alert(1)</script>' }),
      cacheControl: null,
    });

    await renderViewer();

    expect(container.querySelector('article script')).toBeNull();
    expect(container.querySelector('pre')?.textContent).toContain(
      '<script>alert(1)</script>',
    );
  });

  it('原文の HTML は、特殊文字をエスケープし、`<pre>` の読み捨てる先頭の改行の分を足して作る。', () => {
    const html = buildSourceHtml('\n<b>&');

    // `<pre>` は開始タグの直後の改行を 1 つ読み捨てるため、本文の先頭の改行を保つには、もう 1 つ要る。
    expect(html).toContain('>\n\n&lt;b&gt;&amp;</pre>');
    expect(html).not.toContain('<b>');
  });

  it('公開の印がある文書は、公開直後の案内を出して、印を消す。', async () => {
    window.sessionStorage.setItem(PUBLISHED_MARKER_STORAGE_KEY, DOCUMENT_ID);
    fetchDocumentMock.mockResolvedValue({
      document: createDocument(),
      cacheControl: null,
    });

    await renderViewer();

    expect(container.textContent).toContain('公開しました');
    expect(
      window.sessionStorage.getItem(PUBLISHED_MARKER_STORAGE_KEY),
    ).toBeNull();
  });

  it.each([
    [null, true],
    ['user-1', false],
  ])(
    '所有者が %s の文書は、公開直後の案内に管理用URLのコピーを出すかを %s にする。',
    async (ownerUserId, hasAdminUrl) => {
      window.sessionStorage.setItem(PUBLISHED_MARKER_STORAGE_KEY, DOCUMENT_ID);
      saveDocumentTokens(DOCUMENT_ID, {
        editToken: 'pt_edt_0123456789abcdef0123456789abcdef0123456789a',
      });
      fetchDocumentMock.mockResolvedValue({
        document: createDocument({ ownerUserId }),
        cacheControl: null,
      });

      await renderViewer();

      expect(container.textContent?.includes('管理用URLをコピー')).toBe(
        hasAdminUrl,
      );
      window.localStorage.clear();
    },
  );

  it('パスコード保護の文書の解錠の画面では、公開の印を残す。', async () => {
    window.sessionStorage.setItem(PUBLISHED_MARKER_STORAGE_KEY, DOCUMENT_ID);
    fetchDocumentMock.mockResolvedValue({
      document: createDocument({ isProtected: true, content: '' }),
      cacheControl: null,
    });

    await renderViewer();

    expect(container.textContent).not.toContain('公開しました');
    expect(window.sessionStorage.getItem(PUBLISHED_MARKER_STORAGE_KEY)).toBe(
      DOCUMENT_ID,
    );
    window.sessionStorage.clear();
  });

  it('パスコード保護の文書は、解錠の画面を表示し、本文は描画しない。', async () => {
    fetchDocumentMock.mockResolvedValue({
      document: createDocument({ isProtected: true, content: '' }),
      cacheControl: null,
    });

    await renderViewer();

    expect(
      container.querySelector('[data-testid="passcode-card"]')?.textContent,
    ).toBe(DOCUMENT_ID);
    expect(container.querySelector('article')).toBeNull();
    expect(mountBrowserRenderMock).not.toHaveBeenCalled();
  });

  it('パスコード保護のフォルダの文書は、フォルダの解錠の画面を表示。', async () => {
    fetchDocumentMock.mockResolvedValue({
      document: createDocument({ isProtected: true, content: '' }),
      cacheControl: null,
      protectedFolder: { id: 'folder-1', slug: 'folder-slug', title: '資料' },
    });

    await renderViewer();

    expect(
      container.querySelector('[data-testid="folder-card"]')?.textContent,
    ).toBe('folder-slug');
    expect(container.querySelector('[data-testid="passcode-card"]')).toBeNull();
  });

  it('操作バーへ、文書の情報と原文を渡す。', async () => {
    fetchDocumentMock.mockResolvedValue({
      document: createDocument({
        tags: ['tag-a'],
        attachments: [
          {
            id: 'att-1',
            fileName: 'a.png',
            fileSize: 10,
            mimeType: 'image/png',
            r2Key: 'exp-7d/uploads/doc/a.png',
          },
        ],
      }),
      cacheControl: null,
    });

    await renderViewer();

    const props = JSON.parse(
      container.querySelector('[data-testid="action-bar"]')?.textContent ?? '',
    );
    expect(props.documentId).toBe(DOCUMENT_ID);
    expect(props.rawMarkdown).toBe('# 見出し\n\n本文');
    expect(props.tags).toEqual(['tag-a']);
    expect(props.attachments).toEqual([
      {
        fileName: 'a.png',
        r2Key: 'exp-7d/uploads/doc/a.png',
        mimeType: 'image/png',
      },
    ]);
  });

  it('タブへ、本文の要素の ID と、履歴の保存の設定を渡す。', async () => {
    fetchDocumentMock.mockResolvedValue({
      document: createDocument({ revisionsEnabled: true }),
      cacheControl: null,
    });

    await renderViewer();

    const tabs = container.querySelector('[data-testid="tabs"]');
    expect(tabs?.textContent).toBe('document-body');
    expect(tabs?.getAttribute('data-revisions')).toBe('true');
  });

  it('配置は、サーバーで描画する閲覧ページと同じクラスにする。', async () => {
    fetchDocumentMock.mockResolvedValue({
      document: createDocument(),
      cacheControl: null,
    });

    await renderViewer();

    const body = container.querySelector('#document-body');
    expect(body?.className).toBe(VIEWER_BODY_CLASS);
    expect(body?.parentElement?.className).toBe(VIEWER_CONTAINER_CLASS);
    expect(body?.nextElementSibling?.className).toBe(VIEWER_FOOTER_CLASS);
    // 目次は、本文の前に置く。
    expect(body?.previousElementSibling?.getAttribute('data-testid')).toBe(
      'outline',
    );
    // 「本文の後へ」のリンクの移動先。
    const skip = container.querySelector('a[href="#PattoMd-after-body"]');
    expect(skip).not.toBeNull();
    expect(body?.nextElementSibling?.id).toBe('PattoMd-after-body');
    expect(body?.nextElementSibling?.getAttribute('tabindex')).toBe('-1');
    // 読み物の幅の制限は画面向けで、印刷では 896px まで使う。
    expect(VIEWER_CONTAINER_CLASS.split(' ')).toEqual(
      expect.arrayContaining(['max-w-[43rem]', 'print:max-w-4xl']),
    );
  });

  it('所属のフォルダへの入口を表示。', async () => {
    fetchDocumentMock.mockResolvedValue({
      document: createDocument({
        folder: { id: 'folder-1', slug: 'folder-slug', title: '資料' },
      }),
      cacheControl: null,
    });

    await renderViewer();

    const link = container.querySelector('header a');
    expect(link?.textContent).toBe('資料');
    expect(link?.getAttribute('href')).toContain('folder-slug');
  });

  it('保護の文書にも、通報の入口を表示。', async () => {
    fetchDocumentMock.mockResolvedValue({
      document: createDocument({ isProtected: true, content: '' }),
      cacheControl: null,
    });

    await renderViewer();

    expect(container.querySelector('[data-testid="report"]')?.textContent).toBe(
      DOCUMENT_ID,
    );
  });

  it('本文を差し替えた後に再描画しても、描画した本文を壊さない。', async () => {
    mountBrowserRenderMock.mockImplementation(async (article: HTMLElement) => {
      article.innerHTML = '<p id="rendered">描画済み</p>';
      return true;
    });
    fetchDocumentMock.mockResolvedValue({
      document: createDocument(),
      cacheControl: null,
    });
    await renderViewer();

    await act(async () => {
      root.render(<DocumentViewer />);
    });

    expect(container.querySelector('article #rendered')?.textContent).toBe(
      '描画済み',
    );
    expect(mountBrowserRenderMock).toHaveBeenCalledTimes(1);
  });

  it('描画の後に画面を閉じると、取り付けた機能を取り外す。', async () => {
    const cleanup = vi.fn();
    initRenderedArticleMock.mockReturnValue(cleanup);
    fetchDocumentMock.mockResolvedValue({
      document: createDocument(),
      cacheControl: null,
    });
    await renderViewer();

    await act(async () => {
      root.unmount();
    });

    expect(cleanup).toHaveBeenCalledTimes(1);
    root = createRoot(container);
  });

  it('描画が終わる前に画面を閉じると、機能を取り付けない。', async () => {
    let finishRender: (isMounted: boolean) => void = () => undefined;
    mountBrowserRenderMock.mockReturnValue(
      new Promise<boolean>((resolve) => {
        finishRender = resolve;
      }),
    );
    fetchDocumentMock.mockResolvedValue({
      document: createDocument(),
      cacheControl: null,
    });
    await renderViewer();

    await act(async () => {
      root.unmount();
    });
    await act(async () => {
      finishRender(true);
    });

    expect(initRenderedArticleMock).not.toHaveBeenCalled();
    root = createRoot(container);
  });

  it('文書の閲覧トークンを持つ場合は、`Authorization` で渡して取得。', async () => {
    getPasscodeViewTokenMock.mockReturnValue('doc-view-token');
    fetchDocumentMock.mockResolvedValue({
      document: createDocument(),
      cacheControl: null,
    });

    await renderViewer();

    expect(getPasscodeViewTokenMock).toHaveBeenCalledWith(DOCUMENT_ID);
    expect(fetchDocumentMock.mock.calls[0][3].token).toBe('doc-view-token');
  });

  it('保護のフォルダが原因で断られ、フォルダの閲覧トークンを持つ場合は、そのトークンで取得し直す。', async () => {
    getFolderPasscodeViewTokenMock.mockReturnValue('folder-view-token');
    fetchDocumentMock
      .mockResolvedValueOnce({
        document: createDocument({ isProtected: true, content: '' }),
        cacheControl: null,
        protectedFolder: { id: 'folder-1', slug: 'folder-slug', title: '資料' },
      })
      .mockResolvedValueOnce({
        document: createDocument(),
        cacheControl: null,
      });

    await renderViewer();

    expect(getFolderPasscodeViewTokenMock).toHaveBeenCalledWith('folder-1');
    expect(fetchDocumentMock).toHaveBeenCalledTimes(2);
    expect(fetchDocumentMock.mock.calls[1][3].token).toBe('folder-view-token');
    expect(container.querySelector('h1')?.textContent).toBe('検査の題名');
  });

  it('保護を継承するフォルダでは、境界のフォルダの ID でトークンを探して取得し直す。', async () => {
    getFolderPasscodeViewTokenMock.mockImplementation((id) =>
      id === 'parent-root' ? 'parent-token' : null,
    );
    fetchDocumentMock
      .mockResolvedValueOnce({
        document: createDocument({ isProtected: true, content: '' }),
        cacheControl: null,
        protectedFolder: {
          id: 'child-1',
          slug: 'child-slug',
          title: '子',
          accessRootId: 'parent-root',
        },
      })
      .mockResolvedValueOnce({
        document: createDocument(),
        cacheControl: null,
      });

    await renderViewer();

    expect(getFolderPasscodeViewTokenMock).toHaveBeenCalledWith('parent-root');
    expect(fetchDocumentMock.mock.calls[1][3].token).toBe('parent-token');
  });

  it('保護のフォルダの閲覧トークンが無い場合は、取得し直さずに解錠の画面を表示。', async () => {
    fetchDocumentMock.mockResolvedValue({
      document: createDocument({ isProtected: true, content: '' }),
      cacheControl: null,
      protectedFolder: { id: 'folder-1', slug: 'folder-slug', title: '資料' },
    });

    await renderViewer();

    expect(fetchDocumentMock).toHaveBeenCalledTimes(1);
    expect(
      container.querySelector('[data-testid="folder-card"]'),
    ).not.toBeNull();
  });

  it('パスの ID が不正な場合と、`/p/` 以外のパスでは、API を呼ばずに見つからない案内を表示。', async () => {
    for (const path of ['/p/..%2Fadmin', `/f/${DOCUMENT_ID}`]) {
      window.history.replaceState(null, '', path);
      container.innerHTML = '';
      root.unmount();
      root = createRoot(container);

      await renderViewer();

      expect(fetchDocumentMock, path).not.toHaveBeenCalled();
      expect(container.textContent, path).toContain('文書が見つかりません。');
    }
  });

  it('文書が見つからない場合は、見つからない案内を表示。', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    fetchDocumentMock.mockRejectedValue(new ApiError('見つかりません。', 404));

    await renderViewer();

    expect(container.textContent).toContain('文書が見つかりません。');
    expect(container.querySelector('a[href="/"]')).not.toBeNull();
    expect(container.querySelector('button')).toBeNull();
  });

  it('取得に失敗した場合は、失敗の案内を表示。', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    fetchDocumentMock.mockRejectedValue(new ApiError('失敗しました。', 500));

    await renderViewer();

    expect(container.textContent).toContain('文書の取得に失敗しました。');
    expect(container.querySelector('a[href="/"]')).not.toBeNull();
  });

  it('取得の失敗の後に「再試行」を押すと、状況の文へフォーカスを移して取得し直す。', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    fetchDocumentMock.mockRejectedValueOnce(
      new ApiError('失敗しました。', 500),
    );
    let resolveDocument: (value: unknown) => void = () => undefined;
    fetchDocumentMock.mockReturnValueOnce(
      new Promise((resolve) => (resolveDocument = resolve)),
    );
    await renderViewer();
    const retry = container.querySelector('button')!;
    expect(retry.textContent).toBe('再試行');
    retry.focus();

    await act(async () => retry.click());

    expect(document.activeElement?.textContent).toBe(
      '文書を読み込んでいます。',
    );

    await act(async () =>
      resolveDocument({ document: createDocument(), cacheControl: null }),
    );
    expect(container.querySelector('h1')?.textContent).toBe('検査の題名');
  });
});
