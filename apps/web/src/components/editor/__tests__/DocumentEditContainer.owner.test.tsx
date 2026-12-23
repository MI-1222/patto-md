// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { DocumentResponse } from '@patto-md/shared';
import { DocumentEditContainer } from '../DocumentEditContainer';
import { saveDocumentTokens } from '../../../lib/storage';
import { executeUpdatePipeline } from '../../../lib/api/pipeline/update';
import { ApiError } from '../../../lib/api/client';
import {
  DOCUMENT_ID,
  EDIT_TOKEN,
  API_BASE_URL,
  unlockedDocument,
  maskedDocument,
  publicDocument,
  FORBIDDEN_MESSAGE,
  TOKEN_REJECTED_DETAILS,
} from '../../../test-utils/documentEdit';

// 描画、Mermaid、数式の描画は、本テストの検査対象外のため差し替える。
vi.mock('../../../lib/markdown', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('../../../lib/markdown')>();
  return {
    ...original,
    renderMarkdown: vi.fn().mockResolvedValue({ html: '' }),
  };
});
vi.mock('../../../lib/api/pipeline/update', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../../lib/api/pipeline/update')
  >()),
  executeUpdatePipeline: vi.fn().mockResolvedValue({}),
}));
vi.mock('../../../lib/mermaid', () => ({
  renderAllMermaidBlocks: vi.fn().mockResolvedValue(undefined),
  loadPele: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../../lib/math', () => ({
  renderAllMathBlocks: vi.fn().mockResolvedValue(undefined),
}));

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('DocumentEditContainer トークンを持たない所有者の編集', () => {
  let container: HTMLDivElement;
  let root: Root;

  /** 所有者の照会 API の URL。 */
  const OWNERSHIP_URL = `${API_BASE_URL}/api/documents/${DOCUMENT_ID}/ownership`;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    window.localStorage.clear();
    vi.mocked(executeUpdatePipeline).mockReset();
    vi.mocked(executeUpdatePipeline).mockResolvedValue({} as never);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await act(async () => {
      root.unmount();
    });
    container.remove();
    window.localStorage.clear();
  });

  /**
   * 所有者の照会と、保護文書の取得に応じる `fetch` を差し替える。
   *
   * @param ownership - 照会の応答。`isOwner` の値、またはステータスで返すエラー。
   * @param protectedBodyForSession - 資格情報付きの文書の取得に返す実体。
   */
  function mockApi(
    ownership: { isOwner: boolean } | { status: number },
    protectedBodyForSession: DocumentResponse = unlockedDocument,
  ) {
    const fetchMock = vi
      .fn()
      .mockImplementation((url: string, init?: RequestInit) => {
        if (url === OWNERSHIP_URL) {
          if ('status' in ownership) {
            return Promise.resolve({
              ok: false,
              status: ownership.status,
              json: async () => ({ error: { message: '障害です。' } }),
            } as unknown as Response);
          }
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ownership,
          } as unknown as Response);
        }
        const hasSession = init?.credentials === 'include';
        return Promise.resolve({
          ok: hasSession,
          status: hasSession ? 200 : 401,
          headers: new Headers(),
          json: async () =>
            hasSession
              ? protectedBodyForSession
              : { error: { message: '保護' }, document: maskedDocument },
        } as unknown as Response);
      });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  /** 編集コンテナを描画する。 */
  async function renderContainer(initialDocument: DocumentResponse) {
    await act(async () => {
      root.render(
        <DocumentEditContainer
          initialDocument={initialDocument}
          turnstileSiteKey=""
          apiBaseUrl={API_BASE_URL}
        />,
      );
    });
  }

  /** 表示中のボタンを、文言の一部で探して押す。 */
  async function clickButton(label: string) {
    const button = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes(label),
    );
    expect(button).toBeDefined();
    await act(async () => {
      button!.click();
    });
  }

  it('トークンを持たなくても、API が所有者と答えた場合は、編集画面を開く。', async () => {
    const fetchMock = mockApi({ isOwner: true });

    await renderContainer(publicDocument);

    expect(
      container.querySelector<HTMLTextAreaElement>('#markdown-editor-textarea')
        ?.value,
    ).toBe('公開の本文');
    expect(container.querySelector('#manual-token-input')).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith(
      OWNERSHIP_URL,
      expect.objectContaining({ credentials: 'include' }),
    );
  });

  it('API が所有者でないと答えた場合は、トークンの入力画面を表示する。', async () => {
    mockApi({ isOwner: false });

    await renderContainer(publicDocument);

    expect(container.querySelector('#markdown-editor-textarea')).toBeNull();
    expect(container.querySelector('#manual-token-input')).not.toBeNull();
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('トークンを保持している場合は、所有者を照会しない。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    const fetchMock = mockApi({ isOwner: true });

    await renderContainer(publicDocument);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(container.querySelector('#markdown-editor-textarea')).not.toBeNull();
  });

  it('照会が 5xx や通信の失敗に終わった場合は、所有者でないとは扱わず、確認に失敗した旨を示して、トークンを入力できるようにする。', async () => {
    mockApi({ status: 503 });

    await renderContainer(publicDocument);

    expect(container.querySelector('#markdown-editor-textarea')).toBeNull();
    expect(container.querySelector('#manual-token-input')).not.toBeNull();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      '所有者の確認に失敗',
    );
  });

  it('照会がレート制限の 429 で拒否された場合も、所有者でないとは扱わず、確認に失敗した旨を示す。', async () => {
    mockApi({ status: 429 });
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await renderContainer(publicDocument);

    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      '所有者の確認に失敗',
    );
  });

  it('保存済みのトークンが無効で破棄された場合は、所有者を照会し直し、所有者であれば編集中の本文を維持したまま編集を続けられる。', async () => {
    const staleToken = `pt_edt_${'z'.repeat(43)}`;
    saveDocumentTokens(DOCUMENT_ID, { editToken: staleToken });
    mockApi({ isOwner: true });
    vi.mocked(executeUpdatePipeline).mockRejectedValueOnce(
      new ApiError(FORBIDDEN_MESSAGE, 403, TOKEN_REJECTED_DETAILS),
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await renderContainer(publicDocument);

    await clickButton('更新を保存');

    expect(container.querySelector('#manual-token-input')).toBeNull();
    expect(
      container.querySelector<HTMLTextAreaElement>('#markdown-editor-textarea')
        ?.value,
    ).toBe('公開の本文');
    // 保存が行われなかったことと、次の操作を、編集画面で知らせる。
    expect(container.textContent).toContain('保存済みのトークンが無効でした');
    expect(container.textContent).toContain('もう一度保存してください');
    await clickButton('更新を保存');
    expect(
      vi.mocked(executeUpdatePipeline).mock.calls.at(-1)![0].token,
    ).toBeUndefined();
  });

  it('保護文書の本文が、所有者のセッションでも伏せられたままの場合は、セッションが認可されなかったとして、トークンの入力画面へ戻す。', async () => {
    mockApi({ isOwner: true }, maskedDocument);
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await renderContainer(maskedDocument);

    expect(container.querySelector('#manual-token-input')).not.toBeNull();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'ログイン中のアカウント',
    );
  });

  it('所有者として保存するときは、トークンを渡さず、セッションに認可を任せる。', async () => {
    mockApi({ isOwner: true });
    await renderContainer(publicDocument);

    await clickButton('更新を保存');

    expect(executeUpdatePipeline).toHaveBeenCalledTimes(1);
    expect(
      vi.mocked(executeUpdatePipeline).mock.calls[0][0].token,
    ).toBeUndefined();
  });

  it('所有者としての保存が権限なしの403で失敗した場合は、編集中の本文を維持したまま、トークンの入力画面へ戻す。', async () => {
    mockApi({ isOwner: true });
    vi.mocked(executeUpdatePipeline).mockRejectedValue(
      new ApiError(FORBIDDEN_MESSAGE, 403, TOKEN_REJECTED_DETAILS),
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await renderContainer(publicDocument);

    await clickButton('更新を保存');

    expect(container.querySelector('#manual-token-input')).not.toBeNull();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'ログイン中のアカウント',
    );
  });

  it('保護文書は、所有者のセッションの Cookie を付けて本文を再取得し、編集画面を開く。', async () => {
    const fetchMock = mockApi({ isOwner: true });

    await renderContainer(maskedDocument);

    expect(
      container.querySelector<HTMLTextAreaElement>('#markdown-editor-textarea')
        ?.value,
    ).toBe(unlockedDocument.content);
    const documentCall = fetchMock.mock.calls.find(
      ([url]) => url === `${API_BASE_URL}/api/documents/${DOCUMENT_ID}`,
    );
    expect(documentCall?.[1]).toMatchObject({ credentials: 'include' });
    expect(
      (documentCall?.[1] as RequestInit).headers as Record<string, string>,
    ).not.toHaveProperty('Authorization');
  });
});
