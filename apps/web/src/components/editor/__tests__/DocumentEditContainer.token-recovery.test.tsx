// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { DocumentResponse } from '@patto-md/shared';
import { DocumentEditContainer } from '../DocumentEditContainer';
import {
  DOCUMENT_TOKENS_STORAGE_KEY,
  getDocumentTokens,
  saveDocumentTokens,
} from '../../../lib/storage';
import { executeUpdatePipeline } from '../../../lib/api/pipeline/update';
import { ApiError } from '../../../lib/api/client';
import {
  DOCUMENT_ID,
  EDIT_TOKEN,
  MODIFY_TOKEN,
  API_BASE_URL,
  unlockedDocument,
  maskedDocument,
  createFetchMock,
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

/** 無効な編集トークン(形式は正しいが、APIが受理しない)。 */
const STALE_EDIT_TOKEN = `pt_edt_${'b'.repeat(43)}`;

/** 凍結された文書を更新した場合に、APIが返すエラーの文言。 */
const SUSPENDED_MESSAGE = '規約違反の通報により凍結されています。';

describe('DocumentEditContainer 無効なトークンからの復旧', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    window.localStorage.clear();
    vi.mocked(executeUpdatePipeline).mockReset();
    vi.mocked(executeUpdatePipeline).mockResolvedValue({} as never);
    vi.stubGlobal('fetch', createFetchMock());
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await act(async () => {
      root.unmount();
    });
    container.remove();
    window.localStorage.clear();
  });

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

  /** 手動入力欄へトークンを入力して、適用ボタンを押す。 */
  async function applyManualToken(token: string) {
    const input = container.querySelector<HTMLInputElement>(
      '#manual-token-input',
    );
    expect(input).not.toBeNull();
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!;
      setValue.call(input, token);
      input!.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await clickButton('トークンを適用');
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

  /** 本文の入力欄へ値を設定する。 */
  async function typeMarkdown(value: string) {
    const textarea = container.querySelector<HTMLTextAreaElement>(
      '#markdown-editor-textarea',
    );
    expect(textarea).not.toBeNull();
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        'value',
      )!.set!;
      setValue.call(textarea, value);
      textarea!.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  /** 保存済みの編集トークンと共同編集トークンの組を返す。 */
  function readStoredTokens() {
    const tokens = getDocumentTokens(DOCUMENT_ID);
    return {
      editToken: tokens?.editToken,
      modifyToken: tokens?.modifyToken,
    };
  }

  it('保護文書の再取得で無効な編集トークンと判明した場合は、保存済みのトークンを破棄して手動入力の画面へ戻す。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: STALE_EDIT_TOKEN });

    await renderContainer(maskedDocument);

    expect(readStoredTokens()).toEqual({
      editToken: undefined,
      modifyToken: undefined,
    });
    expect(container.querySelector('#manual-token-input')).not.toBeNull();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      '無効',
    );
  });

  it('破棄した後に有効な共同編集トークンを入力すると、古い編集トークンに邪魔されずに本文を再取得して編集画面を開く。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: STALE_EDIT_TOKEN });
    const fetchMock = createFetchMock(MODIFY_TOKEN);
    vi.stubGlobal('fetch', fetchMock);
    await renderContainer(maskedDocument);

    await applyManualToken(MODIFY_TOKEN);

    const textarea = container.querySelector<HTMLTextAreaElement>(
      '#markdown-editor-textarea',
    );
    expect(textarea?.value).toBe(unlockedDocument.content);
    expect(readStoredTokens()).toEqual({
      editToken: undefined,
      modifyToken: MODIFY_TOKEN,
    });
    const lastCall = fetchMock.mock.calls.at(-1) as [string, RequestInit];
    expect((lastCall[1].headers as Record<string, string>).Authorization).toBe(
      `Bearer ${MODIFY_TOKEN}`,
    );
  });

  it('保護文書で手動入力したトークンが無効な場合は、保存せずにエラーを表示して入力画面に留まる。', async () => {
    await renderContainer(maskedDocument);

    await applyManualToken(STALE_EDIT_TOKEN);

    expect(readStoredTokens()).toEqual({
      editToken: undefined,
      modifyToken: undefined,
    });
    expect(window.localStorage.getItem(DOCUMENT_TOKENS_STORAGE_KEY)).toBeNull();
    expect(container.querySelector('#manual-token-input')).not.toBeNull();
    expect(container.textContent).toContain('無効');
  });

  it('手動入力の照合は、入力したトークンを Bearer で付け、Cookie などの資格情報は送らずに GET する。', async () => {
    const fetchMock = createFetchMock();
    vi.stubGlobal('fetch', fetchMock);
    await renderContainer(maskedDocument);
    // 表示の時点で送る所有者の照会は、照合の検査の対象から外す。
    fetchMock.mockClear();

    await applyManualToken(EDIT_TOKEN);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API_BASE_URL}/api/documents/${DOCUMENT_ID}`);
    expect(init.method).toBe('GET');
    expect((init.headers as Record<string, string>).Authorization).toBe(
      `Bearer ${EDIT_TOKEN}`,
    );
    // 閲覧用の Cookie やオーナーのセッションで認可され、無効なトークンが通るのを防ぐ。
    expect(init.credentials).toBe('omit');
  });

  it('保護文書の再取得も、Cookie などの資格情報は送らずに GET する。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    const fetchMock = createFetchMock();
    vi.stubGlobal('fetch', fetchMock);

    await renderContainer(maskedDocument);

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.credentials).toBe('omit');
  });

  it('手動入力の照合が通信エラーで失敗した場合は、保存せずにエラーを表示して入力画面に留まる。', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new Error('network down')),
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await renderContainer(maskedDocument);

    await applyManualToken(EDIT_TOKEN);

    expect(readStoredTokens()).toEqual({
      editToken: undefined,
      modifyToken: undefined,
    });
    expect(container.querySelector('#manual-token-input')).not.toBeNull();
    expect(container.textContent).toContain('network down');
    // 失敗の後は、再度入力して適用できる。
    const applyButton = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.includes('トークンを適用'),
    ) as HTMLButtonElement;
    expect(applyButton.disabled).toBe(false);
  });

  it('保護文書で手動入力したトークンの照合で取得した文書を、そのまま編集の初期状態にし、同じ取得を繰り返さない。', async () => {
    const fetchMock = createFetchMock();
    vi.stubGlobal('fetch', fetchMock);
    await renderContainer(maskedDocument);
    fetchMock.mockClear();

    await applyManualToken(EDIT_TOKEN);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const textarea = container.querySelector<HTMLTextAreaElement>(
      '#markdown-editor-textarea',
    );
    expect(textarea?.value).toBe(unlockedDocument.content);
    expect(container.textContent).toContain('figure.png');
  });

  it('本文を取得済みの保護文書で保存が権限なしの403になった場合は、入力し直したトークンを照合し、編集中の内容を維持する。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    const fetchMock = createFetchMock();
    vi.stubGlobal('fetch', fetchMock);
    vi.mocked(executeUpdatePipeline).mockRejectedValue(
      new ApiError(FORBIDDEN_MESSAGE, 403, TOKEN_REJECTED_DETAILS),
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await renderContainer(maskedDocument);
    await typeMarkdown('編集中の本文');
    await clickButton('更新を保存');
    expect(container.querySelector('#manual-token-input')).not.toBeNull();
    fetchMock.mockClear();

    // 無効なトークンは、照合で弾かれて保存されない。
    await applyManualToken(STALE_EDIT_TOKEN);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(readStoredTokens().editToken).toBeUndefined();
    expect(container.querySelector('#manual-token-input')).not.toBeNull();

    // 有効なトークンは、再取得した本文で編集中の内容を上書きせずに適用される。
    await applyManualToken(EDIT_TOKEN);
    expect(readStoredTokens().editToken).toBe(EDIT_TOKEN);
    const textarea = container.querySelector<HTMLTextAreaElement>(
      '#markdown-editor-textarea',
    );
    expect(textarea?.value).toBe('編集中の本文');
  });

  it('保護されていない文書で手動入力する場合は、トークンを API で照合しない。', async () => {
    const fetchMock = createFetchMock();
    vi.stubGlobal('fetch', fetchMock);
    await renderContainer(publicDocument);
    fetchMock.mockClear();

    await applyManualToken(EDIT_TOKEN);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(readStoredTokens().editToken).toBe(EDIT_TOKEN);
  });

  it('保存の失敗で手動入力の画面へ戻した場合は、前回入力したトークンを入力欄に残さない。', async () => {
    vi.mocked(executeUpdatePipeline).mockRejectedValue(
      new ApiError(FORBIDDEN_MESSAGE, 403, TOKEN_REJECTED_DETAILS),
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await renderContainer(publicDocument);
    await applyManualToken(STALE_EDIT_TOKEN);

    await clickButton('更新を保存');

    const input = container.querySelector<HTMLInputElement>(
      '#manual-token-input',
    );
    expect(input).not.toBeNull();
    expect(input!.value).toBe('');
  });

  it('手動入力のトークンを照合している間は、前回のエラー表示を消し、適用ボタンを無効にする。', async () => {
    const maskedResponse = {
      ok: false,
      status: 401,
      headers: new Headers(),
      json: async () => ({
        error: { message: 'この文書はパスコードで保護されています。' },
        document: maskedDocument,
      }),
    } as unknown as Response;
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        // 1 回目は、表示の時点で送る所有者の照会への応答である。
        .mockResolvedValueOnce(maskedResponse)
        .mockResolvedValueOnce(maskedResponse)
        .mockReturnValueOnce(new Promise(() => {})),
    );
    await renderContainer(maskedDocument);
    await applyManualToken(STALE_EDIT_TOKEN);
    expect(container.textContent).toContain('無効');

    await applyManualToken(EDIT_TOKEN);

    expect(container.textContent).not.toContain('無効');
    const applyButton = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.includes('照合中'),
    ) as HTMLButtonElement | undefined;
    expect(applyButton?.disabled).toBe(true);
  });

  it('保存済みの共同編集トークンは、手動入力した編集トークンで置き換える。', async () => {
    await renderContainer(publicDocument);
    saveDocumentTokens(DOCUMENT_ID, { modifyToken: MODIFY_TOKEN });

    await applyManualToken(EDIT_TOKEN);

    expect(readStoredTokens()).toEqual({
      editToken: EDIT_TOKEN,
      modifyToken: undefined,
    });
  });

  it('保存では、API が返した文書の有効期限の種類を、作成日時と有効期限からの推定より優先して渡す。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    await renderContainer({
      ...publicDocument,
      // 作成の 6 日後の期限は、日時だけでは `7days` と推定される延長後の文書を表す。
      expiresAt: '2026-01-07T00:00:00.000Z',
      expiration: '1day',
      attachments: [],
    });

    await clickButton('更新を保存');

    const params = vi.mocked(executeUpdatePipeline).mock.calls.at(-1)![0];
    expect(params.expiration).toBe('1day');
  });

  it('保存済みの両方のトークンは、手動入力した1つのトークンだけに置き換える。', async () => {
    await renderContainer(publicDocument);
    saveDocumentTokens(DOCUMENT_ID, {
      editToken: STALE_EDIT_TOKEN,
      modifyToken: MODIFY_TOKEN,
    });

    await applyManualToken(EDIT_TOKEN);

    expect(readStoredTokens()).toEqual({
      editToken: EDIT_TOKEN,
      modifyToken: undefined,
    });
  });

  it('手動入力したトークンは、保存済みの別の種類のトークンを置き換える。', async () => {
    await renderContainer(publicDocument);
    // 別のタブなどで、古い編集トークンが保存された状況を作る。
    saveDocumentTokens(DOCUMENT_ID, { editToken: STALE_EDIT_TOKEN });

    await applyManualToken(MODIFY_TOKEN);

    expect(readStoredTokens()).toEqual({
      editToken: undefined,
      modifyToken: MODIFY_TOKEN,
    });
  });

  it('保存が権限なしの403で失敗した場合は、保存済みのトークンを破棄して手動入力の画面へ戻し、編集中の本文を維持する。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: STALE_EDIT_TOKEN });
    vi.mocked(executeUpdatePipeline).mockRejectedValue(
      new ApiError(FORBIDDEN_MESSAGE, 403, TOKEN_REJECTED_DETAILS),
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await renderContainer(publicDocument);
    await typeMarkdown('編集中の本文');

    await clickButton('更新を保存');

    expect(readStoredTokens()).toEqual({
      editToken: undefined,
      modifyToken: undefined,
    });
    expect(container.querySelector('#manual-token-input')).not.toBeNull();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      '無効',
    );

    // 非保護の文書は照合できないため、入力した形式が正しいトークンをそのまま適用する。
    await applyManualToken(EDIT_TOKEN);
    const textarea = container.querySelector<HTMLTextAreaElement>(
      '#markdown-editor-textarea',
    );
    expect(textarea?.value).toBe('編集中の本文');

    // 入力し直したトークンで、編集中の本文を保存できる。
    vi.mocked(executeUpdatePipeline).mockResolvedValue({} as never);
    await clickButton('更新を保存');
    const params = vi.mocked(executeUpdatePipeline).mock.calls.at(-1)![0];
    expect(params.token).toBe(EDIT_TOKEN);
    expect(params.markdownContent).toBe('編集中の本文');
  });

  it('保存の失敗で手動入力の画面へ戻した場合は、トークンの入力欄へフォーカスを移し、破棄の案内を入力欄の説明として結び付ける。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: STALE_EDIT_TOKEN });
    vi.mocked(executeUpdatePipeline).mockRejectedValue(
      new ApiError(FORBIDDEN_MESSAGE, 403, TOKEN_REJECTED_DETAILS),
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await renderContainer(publicDocument);
    await typeMarkdown('編集中の本文');

    await clickButton('更新を保存');

    const input = container.querySelector<HTMLInputElement>(
      '#manual-token-input',
    );
    expect(input).not.toBeNull();
    expect(document.activeElement).toBe(input);
    const notice = container.querySelector('[role="alert"]');
    expect(notice?.id).toBeTruthy();
    expect(input!.getAttribute('aria-describedby')?.split(' ')).toContain(
      notice!.id,
    );
  });

  it('手動入力のトークンの照合エラーは、入力欄の説明として結び付け、入力欄を不正な状態として示す。', async () => {
    await renderContainer(maskedDocument);
    const input = container.querySelector<HTMLInputElement>(
      '#manual-token-input',
    );
    expect(input?.getAttribute('aria-invalid')).not.toBe('true');

    await applyManualToken(STALE_EDIT_TOKEN);

    const describedIds =
      input!.getAttribute('aria-describedby')?.split(' ') ?? [];
    const descriptions = describedIds.map(
      (id) => document.getElementById(id)?.textContent ?? '',
    );
    expect(descriptions).toContain(
      '入力されたトークンは、この文書では無効です。',
    );
    expect(input!.getAttribute('aria-invalid')).toBe('true');
    // 直してもう一度適用できるように、入力欄へ戻す。
    expect(document.activeElement).toBe(input);
  });

  it('入力欄でEnterを押してもトークンを適用し、編集画面では本文の入力欄へフォーカスを移す。', async () => {
    await renderContainer(publicDocument);
    const input = container.querySelector<HTMLInputElement>(
      '#manual-token-input',
    )!;
    input.focus();
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!.call(input, EDIT_TOKEN);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });

    // Enterは、フォームの送信として届く。
    await act(async () => {
      input.form!.requestSubmit();
    });

    const textarea = container.querySelector('#markdown-editor-textarea');
    expect(textarea).not.toBeNull();
    expect(document.activeElement).toBe(textarea);
  });

  it('保存が別の理由の403で失敗した場合も、有効なトークンを破棄せず、編集画面でエラーを表示する。', async () => {
    const otherMessage = '公開範囲とパスコードを変更する権限がありません。';
    saveDocumentTokens(DOCUMENT_ID, { modifyToken: MODIFY_TOKEN });
    vi.mocked(executeUpdatePipeline).mockRejectedValue(
      new ApiError(otherMessage, 403),
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await renderContainer(publicDocument);

    await clickButton('更新を保存');

    expect(readStoredTokens().modifyToken).toBe(MODIFY_TOKEN);
    expect(container.querySelector('#manual-token-input')).toBeNull();
    expect(container.textContent).toContain(otherMessage);
  });

  it('保存が401で失敗した場合も、保存済みのトークンを破棄して手動入力の画面へ戻す。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: STALE_EDIT_TOKEN });
    vi.mocked(executeUpdatePipeline).mockRejectedValue(
      new ApiError('無効な認証トークン形式です。', 401, TOKEN_REJECTED_DETAILS),
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await renderContainer(publicDocument);

    await clickButton('更新を保存');

    expect(readStoredTokens().editToken).toBeUndefined();
    expect(container.querySelector('#manual-token-input')).not.toBeNull();
  });

  it('保存が、トークンの未指定を示す401で失敗した場合も、保存済みのトークンを破棄して手動入力の画面へ戻す。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: STALE_EDIT_TOKEN });
    vi.mocked(executeUpdatePipeline).mockRejectedValue(
      new ApiError(
        '認証トークンが指定されていません。',
        401,
        TOKEN_REJECTED_DETAILS,
      ),
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await renderContainer(publicDocument);

    await clickButton('更新を保存');

    expect(readStoredTokens().editToken).toBeUndefined();
    expect(container.querySelector('#manual-token-input')).not.toBeNull();
  });

  it('保存が、トークンの無効を示す理由の無い、同じ文言の403で失敗した場合は、保存済みのトークンを破棄しない。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    vi.mocked(executeUpdatePipeline).mockRejectedValue(
      new ApiError(FORBIDDEN_MESSAGE, 403),
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await renderContainer(publicDocument);

    await clickButton('更新を保存');

    expect(readStoredTokens().editToken).toBe(EDIT_TOKEN);
    expect(container.querySelector('#manual-token-input')).toBeNull();
  });

  it('保存の途中のストレージへの転送が401で失敗した場合は、有効なトークンを破棄せず、編集画面でエラーを表示する。', async () => {
    const storageMessage = 'ストレージへのアップロードに失敗しました(401)。';
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    vi.mocked(executeUpdatePipeline).mockRejectedValue(
      new ApiError(storageMessage, 401),
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await renderContainer(publicDocument);

    await clickButton('更新を保存');

    expect(readStoredTokens().editToken).toBe(EDIT_TOKEN);
    expect(container.querySelector('#manual-token-input')).toBeNull();
    expect(container.textContent).toContain(storageMessage);
  });

  it('保存が凍結による403で失敗した場合は、有効なトークンを破棄せず、編集画面でエラーを表示する。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    vi.mocked(executeUpdatePipeline).mockRejectedValue(
      new ApiError(SUSPENDED_MESSAGE, 403),
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await renderContainer(publicDocument);

    await clickButton('更新を保存');

    expect(readStoredTokens().editToken).toBe(EDIT_TOKEN);
    expect(container.querySelector('#manual-token-input')).toBeNull();
    expect(container.textContent).toContain(SUSPENDED_MESSAGE);
  });

  it('保存が通信エラーで失敗した場合は、保存済みのトークンを破棄しない。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    vi.mocked(executeUpdatePipeline).mockRejectedValue(
      new ApiError('文書更新APIへの接続に失敗しました: down', 0),
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await renderContainer(publicDocument);

    await clickButton('更新を保存');

    expect(readStoredTokens().editToken).toBe(EDIT_TOKEN);
    expect(container.querySelector('#manual-token-input')).toBeNull();
  });
});
