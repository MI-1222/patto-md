// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { DocumentResponse } from '@patto-md/shared';
import { DocumentEditContainer } from '../DocumentEditContainer';
import { saveDocumentTokens } from '../../../lib/storage';
import { executeUpdatePipeline } from '../../../lib/api/update';

// 描画とMermaidの読み込みは、本テストの検査対象外のため差し替える。
vi.mock('../../../lib/markdown', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('../../../lib/markdown')>();
  return {
    ...original,
    renderMarkdown: vi.fn().mockResolvedValue({ html: '' }),
  };
});
vi.mock('../../../lib/api/update', () => ({
  executeUpdatePipeline: vi.fn().mockResolvedValue({}),
}));
vi.mock('../../../lib/mermaid', () => ({
  renderAllMermaidBlocks: vi.fn().mockResolvedValue(undefined),
  loadPele: vi.fn().mockResolvedValue(undefined),
}));

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** テスト用のドキュメントID。 */
const DOCUMENT_ID = 'AbCdEf123456';
/** テスト用の編集トークン。 */
const EDIT_TOKEN = `pt_edt_${'a'.repeat(43)}`;
/** テスト用の共同編集トークン。 */
const MODIFY_TOKEN = `pt_mod_${'c'.repeat(43)}`;
/** テスト用のAPIベースURL。 */
const API_BASE_URL = 'http://localhost:8787';

/** 認可後に API が返す、保護文書の実体。 */
const unlockedDocument: DocumentResponse = {
  id: DOCUMENT_ID,
  title: '保護された文書',
  content: '# 保護された本文\n\n![図](/api/assets/key-a)\n',
  visibility: 'protected',
  isProtected: false,
  status: 'published',
  ownerUserId: null,
  ownerProvider: null,
  expiresAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  attachments: [
    {
      id: 'att-1',
      fileName: 'figure.png',
      fileSize: 2048,
      mimeType: 'image/png',
      r2Key: 'key-a',
    },
  ],
};

/** SSR が未認可で受け取る、本文と添付を伏せた保護文書。 */
const maskedDocument: DocumentResponse = {
  ...unlockedDocument,
  content: '',
  isProtected: true,
  attachments: [],
};

/**
 * `GET /api/documents/:id` の応答を返す `fetch` のモックを作る。
 * 受理するトークンが Bearer で付いた場合だけ実体を返し、それ以外は 401 で伏せた文書を返す。
 *
 * @param acceptedToken - 認可を通すトークン。
 */
function createFetchMock(
  acceptedToken: string = EDIT_TOKEN,
): ReturnType<typeof vi.fn> {
  return vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    if (headers.Authorization === `Bearer ${acceptedToken}`) {
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => unlockedDocument,
      } as unknown as Response);
    }
    return Promise.resolve({
      ok: false,
      status: 401,
      headers: new Headers(),
      json: async () => ({
        error: { message: 'このドキュメントはパスコードで保護されています。' },
        document: maskedDocument,
      }),
    } as unknown as Response);
  });
}

describe('DocumentEditContainer 保護文書の編集', () => {
  let container: HTMLDivElement;
  let root: Root;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    window.localStorage.clear();
    vi.mocked(executeUpdatePipeline).mockClear();
    globalThis.fetch = createFetchMock() as unknown as typeof fetch;
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await act(async () => {
      root.unmount();
    });
    container.remove();
    globalThis.fetch = originalFetch;
    window.localStorage.clear();
  });

  it('伏せた状態で初期化された保護文書でも、編集トークンで再取得した本文と添付で編集画面を開く。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });

    await act(async () => {
      root.render(
        <DocumentEditContainer
          initialDocument={maskedDocument}
          turnstileSiteKey=""
          apiBaseUrl={API_BASE_URL}
        />,
      );
    });

    const textarea = container.querySelector<HTMLTextAreaElement>(
      '#markdown-editor-textarea',
    );
    expect(textarea?.value).toBe(unlockedDocument.content);
    expect(container.textContent).toContain('figure.png');
  });

  it('再取得が済むまでは編集画面を表示せず、空の本文では保存できない。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    // 再取得を保留し、読み込み中の表示を観測する。
    globalThis.fetch = vi
      .fn()
      .mockReturnValue(new Promise(() => {})) as unknown as typeof fetch;

    await act(async () => {
      root.render(
        <DocumentEditContainer
          initialDocument={maskedDocument}
          turnstileSiteKey=""
          apiBaseUrl={API_BASE_URL}
        />,
      );
    });

    expect(container.querySelector('#markdown-editor-textarea')).toBeNull();
    expect(container.textContent).not.toContain('更新を保存');
    expect(container.textContent).toContain('文書を読み込み中');
  });

  it('編集トークンが無効で再取得できない場合は、エラーを表示して編集画面を表示しない。', async () => {
    const invalidToken = `pt_edt_${'b'.repeat(43)}`;
    saveDocumentTokens(DOCUMENT_ID, { editToken: invalidToken });

    await act(async () => {
      root.render(
        <DocumentEditContainer
          initialDocument={maskedDocument}
          turnstileSiteKey=""
          apiBaseUrl={API_BASE_URL}
        />,
      );
    });

    expect(container.querySelector('#markdown-editor-textarea')).toBeNull();
    expect(container.textContent).toContain('編集トークンが無効');
    expect(container.textContent).not.toContain('更新を保存');
  });

  it('再取得に失敗した場合は、通信エラーの内容を表示して編集画面を表示しない。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    globalThis.fetch = vi
      .fn()
      .mockRejectedValue(new Error('network down')) as unknown as typeof fetch;
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await act(async () => {
      root.render(
        <DocumentEditContainer
          initialDocument={maskedDocument}
          turnstileSiteKey=""
          apiBaseUrl={API_BASE_URL}
        />,
      );
    });

    expect(container.querySelector('#markdown-editor-textarea')).toBeNull();
    expect(container.textContent).toContain('network down');
  });

  it('保護されていない文書は、再取得せずにサーバーが渡した内容で編集画面を開く。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    const fetchMock = createFetchMock();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await act(async () => {
      root.render(
        <DocumentEditContainer
          initialDocument={{
            ...unlockedDocument,
            visibility: 'public',
            content: '公開の本文',
          }}
          turnstileSiteKey=""
          apiBaseUrl={API_BASE_URL}
        />,
      );
    });

    const textarea = container.querySelector<HTMLTextAreaElement>(
      '#markdown-editor-textarea',
    );
    expect(textarea?.value).toBe('公開の本文');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('再取得した文書は未保存の変更とみなさず、保存すると本文と添付を維持して更新する。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });

    await act(async () => {
      root.render(
        <DocumentEditContainer
          initialDocument={maskedDocument}
          turnstileSiteKey=""
          apiBaseUrl={API_BASE_URL}
        />,
      );
    });

    // 何も編集していない状態では、ページ離脱の警告を出さない。
    const unloadEvent = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unloadEvent);
    expect(unloadEvent.defaultPrevented).toBe(false);

    const saveButton = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.includes('更新を保存'),
    );
    expect(saveButton).toBeDefined();

    await act(async () => {
      saveButton!.click();
    });

    expect(executeUpdatePipeline).toHaveBeenCalledTimes(1);
    const params = vi.mocked(executeUpdatePipeline).mock.calls[0][0];
    expect(params.title).toBe(unlockedDocument.title);
    expect(params.markdownContent).toBe(unlockedDocument.content);
    expect(params.existingAttachments).toEqual(unlockedDocument.attachments);
    expect(params.token).toBe(EDIT_TOKEN);
  });

  it('編集トークンが無く共同編集トークンだけを保持する場合は、共同編集トークンで再取得する。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { modifyToken: MODIFY_TOKEN });
    const fetchMock = createFetchMock(MODIFY_TOKEN);
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await act(async () => {
      root.render(
        <DocumentEditContainer
          initialDocument={maskedDocument}
          turnstileSiteKey=""
          apiBaseUrl={API_BASE_URL}
        />,
      );
    });

    const textarea = container.querySelector<HTMLTextAreaElement>(
      '#markdown-editor-textarea',
    );
    expect(textarea?.value).toBe(unlockedDocument.content);
  });

  it('再取得は、指定したAPIの文書の取得先へ、トークンを Bearer で付けて GET する。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    const fetchMock = createFetchMock();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await act(async () => {
      root.render(
        <DocumentEditContainer
          initialDocument={maskedDocument}
          turnstileSiteKey=""
          apiBaseUrl={API_BASE_URL}
        />,
      );
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API_BASE_URL}/api/documents/${DOCUMENT_ID}`);
    expect(init.method).toBe('GET');
    expect((init.headers as Record<string, string>).Authorization).toBe(
      `Bearer ${EDIT_TOKEN}`,
    );
  });

  it('文書が見つからない場合は、APIのエラーメッセージを表示して編集画面を表示しない。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      headers: new Headers(),
      json: async () => ({
        error: { message: 'ドキュメントが見つかりません。' },
      }),
    } as unknown as Response) as unknown as typeof fetch;
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await act(async () => {
      root.render(
        <DocumentEditContainer
          initialDocument={maskedDocument}
          turnstileSiteKey=""
          apiBaseUrl={API_BASE_URL}
        />,
      );
    });

    expect(container.querySelector('#markdown-editor-textarea')).toBeNull();
    expect(container.textContent).toContain('ドキュメントが見つかりません。');
  });

  it('トークンを手動入力して適用した後に、再取得した本文と添付で編集画面を開く。', async () => {
    const fetchMock = createFetchMock();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await act(async () => {
      root.render(
        <DocumentEditContainer
          initialDocument={maskedDocument}
          turnstileSiteKey=""
          apiBaseUrl={API_BASE_URL}
        />,
      );
    });

    // トークンが無い間は、再取得せずに入力画面を表示する。
    expect(fetchMock).not.toHaveBeenCalled();
    const input = container.querySelector<HTMLInputElement>(
      '#manual-token-input',
    );
    expect(input).not.toBeNull();

    await act(async () => {
      // 制御コンポーネントへ値を渡すため、ネイティブの setter を介して入力イベントを送る。
      const setValue = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!;
      setValue.call(input, EDIT_TOKEN);
      input!.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const applyButton = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.includes('トークンを適用'),
    );
    await act(async () => {
      applyButton!.click();
    });

    const textarea = container.querySelector<HTMLTextAreaElement>(
      '#markdown-editor-textarea',
    );
    expect(textarea?.value).toBe(unlockedDocument.content);
    expect(container.textContent).toContain('figure.png');
  });
});
