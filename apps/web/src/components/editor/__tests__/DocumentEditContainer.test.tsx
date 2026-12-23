// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  COLLAB_ACTIVE_MESSAGE,
  TOKEN_REJECTED_REASON,
  type DocumentResponse,
} from '@patto-md/shared';
import { DocumentEditContainer } from '../DocumentEditContainer';
import {
  DOCUMENT_TOKENS_STORAGE_KEY,
  getDocumentTokens,
  saveDocumentTokens,
} from '../../../lib/storage';
import {
  executeUpdatePipeline,
  UnresolvedImagesError,
} from '../../../lib/api/pipeline/update';
import { buildImageMarkdown } from '../../../lib/editor/imageMarkdown';
import { ApiError } from '../../../lib/api/client';
import { renderMarkdown } from '../../../lib/markdown';
import { renderAllMathBlocks } from '../../../lib/math';

// 描画、Mermaid、数式の描画は、本テストの検査対象外のため差し替える。
// 数式は、プレビューの要素に対して描画を呼ぶことだけを検査する。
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

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    window.localStorage.clear();
    vi.mocked(executeUpdatePipeline).mockClear();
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

  it('URL の `#edit_token` を取り込んでから権限を決め、編集画面を開く。', async () => {
    window.history.replaceState(null, '', `#edit_token=${EDIT_TOKEN}`);

    await act(async () => {
      root.render(
        <DocumentEditContainer
          initialDocument={maskedDocument}
          turnstileSiteKey=""
          apiBaseUrl={API_BASE_URL}
        />,
      );
    });

    expect(
      container.querySelector<HTMLTextAreaElement>('#markdown-editor-textarea')
        ?.value,
    ).toBe(unlockedDocument.content);
    expect(window.location.hash).toBe('');
  });

  it('再取得が済むまでは編集画面を表示せず、空の本文では保存できない。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    // 再取得を保留し、読み込み中の表示を観測する。
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise(() => {})));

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

  it('再取得中の表示は、読み込み中の状態として支援技術へ伝え、回転する印は読み上げの対象から外す。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise(() => {})));

    await act(async () => {
      root.render(
        <DocumentEditContainer
          initialDocument={maskedDocument}
          turnstileSiteKey=""
          apiBaseUrl={API_BASE_URL}
        />,
      );
    });

    const status = container.querySelector('[role="status"]');
    expect(status?.textContent).toContain('文書を読み込み中');
    expect(
      status?.querySelector('.animate-spin')?.getAttribute('aria-hidden'),
    ).toBe('true');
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
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new Error('network down')),
    );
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
    vi.stubGlobal('fetch', fetchMock);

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

  it('添付の「末尾に挿入」を押すと、画像の記法を本文の末尾に足す。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    vi.stubGlobal('fetch', createFetchMock());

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

    const insertButton = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button'),
    ).find((button) => button.textContent?.trim() === '末尾に挿入');
    expect(insertButton).toBeDefined();

    await act(async () => {
      insertButton!.click();
    });

    const textarea = container.querySelector<HTMLTextAreaElement>(
      '#markdown-editor-textarea',
    );
    expect(textarea?.value).toBe(
      '公開の本文\n\n![figure.png](/api/assets/key-a)\n',
    );
  });

  it('同じ名前の新しい画像を足すと、後の画像を改名し、「末尾に挿入」は改名後の名前で入れ、保存では別のファイルとして渡す。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    vi.stubGlobal('fetch', createFetchMock());

    await act(async () => {
      root.render(
        <DocumentEditContainer
          initialDocument={{
            ...unlockedDocument,
            visibility: 'public',
            content: '公開の本文',
            attachments: [],
          }}
          turnstileSiteKey=""
          apiBaseUrl={API_BASE_URL}
        />,
      );
    });

    const fileInput =
      container.querySelector<HTMLInputElement>('input[type="file"]');
    expect(fileInput).not.toBeNull();

    /** 指定の画像を、ファイル選択の操作で足す。 */
    const selectFiles = async (files: File[]) => {
      Object.defineProperty(fileInput!, 'files', {
        configurable: true,
        value: files,
      });
      await act(async () => {
        fileInput!.dispatchEvent(new Event('change', { bubbles: true }));
      });
    };

    await selectFiles([
      new File(['first'], 'image.png', { type: 'image/png' }),
    ]);
    await selectFiles([
      new File(['second'], 'image.png', { type: 'image/png' }),
    ]);

    const listedNames = Array.from(
      container.querySelectorAll('li span.font-mono'),
    ).map((element) => element.textContent);
    expect(listedNames).toEqual(['image.png', 'image-2.png']);

    const insertButtons = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button'),
    ).filter((button) => button.textContent?.trim() === '末尾に挿入');
    expect(insertButtons).toHaveLength(2);
    await act(async () => {
      insertButtons[1].click();
    });

    const textarea = container.querySelector<HTMLTextAreaElement>(
      '#markdown-editor-textarea',
    );
    expect(textarea?.value).toBe('公開の本文\n\n![image-2.png](image-2.png)\n');

    const saveButton = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button'),
    ).find((button) => button.textContent?.includes('保存'));
    expect(saveButton).toBeDefined();
    await act(async () => {
      saveButton!.click();
    });

    const params = vi.mocked(executeUpdatePipeline).mock.calls.at(-1)?.[0];
    expect(params?.newFiles?.map((file) => file.name)).toEqual([
      'image.png',
      'image-2.png',
    ]);
    expect(await params?.newFiles?.[1].text()).toBe('second');
  });

  it.each(['my [図] (1).png', ' a:b.png'])(
    '「末尾に挿入」した %s は、保存時に解決できる画像の記法 (`buildImageMarkdown`) として本文の末尾に入る。',
    async (fileName) => {
      saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
      vi.stubGlobal('fetch', createFetchMock());

      await act(async () => {
        root.render(
          <DocumentEditContainer
            initialDocument={{
              ...unlockedDocument,
              visibility: 'public',
              content: '本文',
              attachments: [],
            }}
            turnstileSiteKey=""
            apiBaseUrl={API_BASE_URL}
          />,
        );
      });

      const file = new File(['a'], fileName, { type: 'image/png' });
      const fileInput =
        container.querySelector<HTMLInputElement>('input[type="file"]');
      Object.defineProperty(fileInput!, 'files', {
        configurable: true,
        value: [file],
      });
      await act(async () => {
        fileInput!.dispatchEvent(new Event('change', { bubbles: true }));
      });

      const insertButton = Array.from(
        container.querySelectorAll<HTMLButtonElement>('button'),
      ).find((button) => button.textContent?.trim() === '末尾に挿入');
      await act(async () => {
        insertButton!.click();
      });

      // 保存時に解決できることは、更新の処理のテストで記法ごとに確かめている。
      expect(
        container.querySelector<HTMLTextAreaElement>(
          '#markdown-editor-textarea',
        )!.value,
      ).toBe(`本文\n\n${buildImageMarkdown(fileName)}\n`);
    },
  );

  it.each([
    [false, false],
    [true, true],
    [undefined, undefined],
  ])(
    'OGP 画像を設定できるか (%s) を、保存の処理へそのまま渡す。',
    async (allowed, expected) => {
      saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
      vi.stubGlobal('fetch', createFetchMock());

      await act(async () => {
        root.render(
          <DocumentEditContainer
            initialDocument={{
              ...unlockedDocument,
              visibility: 'public',
              content: '公開の本文',
              attachments: [],
              ogpImageAllowed: allowed,
            }}
            turnstileSiteKey=""
            apiBaseUrl={API_BASE_URL}
          />,
        );
      });
      const saveButton = Array.from(
        container.querySelectorAll<HTMLButtonElement>('button'),
      ).find((button) => button.textContent?.includes('保存'));
      await act(async () => {
        saveButton!.click();
      });

      const params = vi.mocked(executeUpdatePipeline).mock.calls.at(-1)?.[0];
      expect(params?.ogpImageAllowed).toBe(expected);
    },
  );

  it('未解決の画像で保存できなかった場合は、未解決のパスを示し、同意すると、そのパスに限って未解決のまま保存する。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    vi.stubGlobal('fetch', createFetchMock());
    vi.mocked(executeUpdatePipeline).mockRejectedValueOnce(
      new UnresolvedImagesError(['img/a.png', 'img/b.png']),
    );

    await act(async () => {
      root.render(
        <DocumentEditContainer
          initialDocument={{
            ...unlockedDocument,
            visibility: 'public',
            content: '![a](img/a.png)\n\n![b](img/b.png)\n',
          }}
          turnstileSiteKey=""
          apiBaseUrl={API_BASE_URL}
        />,
      );
    });

    const clickSave = async () => {
      const saveButton = Array.from(
        container.querySelectorAll<HTMLButtonElement>('button'),
      ).find((button) => button.textContent?.includes('保存'));
      await act(async () => {
        saveButton!.click();
      });
    };

    await clickSave();
    const list = container.querySelector('[data-unresolved-paths]');
    expect(
      Array.from(list?.querySelectorAll('li') ?? []).map(
        (item) => item.textContent,
      ),
    ).toEqual(['img/a.png', 'img/b.png']);

    const checkbox = container.querySelector<HTMLInputElement>(
      '#allow-unresolved-save',
    );
    expect(checkbox?.checked).toBe(false);
    await act(async () => {
      checkbox!.click();
    });

    expect(checkbox!.checked).toBe(true);
    expect(
      vi.mocked(executeUpdatePipeline).mock.calls.at(-1)?.[0]
        .allowedMissingPaths,
    ).toBeUndefined();

    // 同意の後に別の画像が未解決になった場合は、改めて同意を求める。
    vi.mocked(executeUpdatePipeline).mockRejectedValueOnce(
      new UnresolvedImagesError(['img/c.png']),
    );
    await clickSave();
    const params = vi.mocked(executeUpdatePipeline).mock.calls.at(-1)?.[0];
    expect(Array.from(params?.allowedMissingPaths ?? [])).toEqual([
      'img/a.png',
      'img/b.png',
    ]);
    expect(
      container.querySelector<HTMLInputElement>('#allow-unresolved-save')
        ?.checked,
    ).toBe(false);
    expect(
      container.querySelector('[data-unresolved-paths]')?.textContent,
    ).toBe('img/c.png');

    // 保存の前の入力チェックで止まった場合は、前回の一覧と同意を残さない。
    const titleInput = container.querySelector<HTMLInputElement>(
      '#document-title-input',
    );
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!;
      setValue.call(titleInput, '');
      titleInput!.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await clickSave();
    expect(container.textContent).toContain('タイトルを入力してください。');
    expect(container.querySelector('[data-unresolved-paths]')).toBeNull();
  });

  it('未解決のまま保存することへの同意を外すと、保存では未解決を許可しない。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    vi.stubGlobal('fetch', createFetchMock());
    vi.mocked(executeUpdatePipeline).mockRejectedValueOnce(
      new UnresolvedImagesError(['img/a.png']),
    );

    await act(async () => {
      root.render(
        <DocumentEditContainer
          initialDocument={{
            ...unlockedDocument,
            visibility: 'public',
            content: '![a](img/a.png)\n',
          }}
          turnstileSiteKey=""
          apiBaseUrl={API_BASE_URL}
        />,
      );
    });

    const clickSave = async () => {
      const saveButton = Array.from(
        container.querySelectorAll<HTMLButtonElement>('button'),
      ).find((button) => button.textContent?.includes('保存'));
      await act(async () => {
        saveButton!.click();
      });
    };

    await clickSave();
    const checkbox = container.querySelector<HTMLInputElement>(
      '#allow-unresolved-save',
    );
    await act(async () => {
      checkbox!.click();
    });
    await act(async () => {
      checkbox!.click();
    });
    expect(checkbox!.checked).toBe(false);

    vi.mocked(executeUpdatePipeline).mockRejectedValueOnce(
      new UnresolvedImagesError(['img/a.png']),
    );
    await clickSave();
    expect(
      vi.mocked(executeUpdatePipeline).mock.calls.at(-1)?.[0]
        .allowedMissingPaths,
    ).toBeUndefined();
  });

  it('同時編集中のため保存を断られた場合は、同時編集の画面へのリンクを出す。他の失敗では出さない。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    vi.stubGlobal('fetch', createFetchMock());
    vi.mocked(executeUpdatePipeline)
      .mockRejectedValueOnce(new ApiError(COLLAB_ACTIVE_MESSAGE, 409))
      .mockRejectedValueOnce(new Error('通信に失敗しました。'));

    await act(async () => {
      root.render(
        <DocumentEditContainer
          initialDocument={{ ...unlockedDocument, visibility: 'public' }}
          turnstileSiteKey=""
          apiBaseUrl={API_BASE_URL}
        />,
      );
    });
    const clickSave = async () => {
      const saveButton = Array.from(
        container.querySelectorAll<HTMLButtonElement>('button'),
      ).find((button) => button.textContent?.includes('保存'));
      await act(async () => {
        saveButton!.click();
      });
    };

    await clickSave();
    expect(container.textContent).toContain(COLLAB_ACTIVE_MESSAGE);
    expect(
      container.querySelector(`a[href="/p/${DOCUMENT_ID}/collab"]`)
        ?.textContent,
    ).toBe('同時編集の画面を開く');

    await clickSave();
    expect(container.textContent).toContain('通信に失敗しました。');
    expect(
      container.querySelector(`a[href="/p/${DOCUMENT_ID}/collab"]`),
    ).toBeNull();
  });

  it('未解決以外の理由で保存に失敗した場合は、前回の未解決の一覧と同意を消す。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    vi.stubGlobal('fetch', createFetchMock());
    vi.mocked(executeUpdatePipeline)
      .mockRejectedValueOnce(new UnresolvedImagesError(['img/a.png']))
      .mockRejectedValueOnce(new Error('通信に失敗しました。'));

    await act(async () => {
      root.render(
        <DocumentEditContainer
          initialDocument={{
            ...unlockedDocument,
            visibility: 'public',
            content: '![a](img/a.png)\n',
          }}
          turnstileSiteKey=""
          apiBaseUrl={API_BASE_URL}
        />,
      );
    });

    const clickSave = async () => {
      const saveButton = Array.from(
        container.querySelectorAll<HTMLButtonElement>('button'),
      ).find((button) => button.textContent?.includes('保存'));
      await act(async () => {
        saveButton!.click();
      });
    };

    await clickSave();
    await act(async () => {
      container
        .querySelector<HTMLInputElement>('#allow-unresolved-save')!
        .click();
    });
    await clickSave();
    expect(container.textContent).toContain('通信に失敗しました。');
    expect(container.querySelector('[data-unresolved-paths]')).toBeNull();

    // 同意も消えているため、次の保存では許可するパスを渡さない。
    await clickSave();
    expect(
      vi.mocked(executeUpdatePipeline).mock.calls.at(-1)?.[0]
        .allowedMissingPaths,
    ).toBeUndefined();
  });

  it('狭い画面では、「プレビュー」のタブを開くまで、本文を変換しない。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query) =>
        ({
          matches: query === '(max-width: 767px)',
          addEventListener: () => {},
          removeEventListener: () => {},
        }) as unknown as MediaQueryList,
    );
    vi.mocked(renderMarkdown).mockClear();
    const wait = () =>
      act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 200));
      });

    await act(async () => {
      root.render(
        <DocumentEditContainer
          initialDocument={{ ...unlockedDocument, visibility: 'public' }}
          turnstileSiteKey=""
          apiBaseUrl={API_BASE_URL}
        />,
      );
    });
    await wait();
    expect(renderMarkdown).not.toHaveBeenCalled();
    const pressed = () =>
      [
        ...container.querySelectorAll(
          '[role="group"][aria-label="表示の切り替え"] button',
        ),
      ].map((button) => button.getAttribute('aria-pressed'));
    expect(pressed()).toEqual(['true', 'false']);

    await act(async () => {
      [...container.querySelectorAll('button')]
        .find((button) => button.textContent === 'プレビュー')!
        .click();
    });
    await wait();

    expect(renderMarkdown).toHaveBeenCalledTimes(1);
    expect(pressed()).toEqual(['false', 'true']);
  });

  it('プレビューの HTML を更新すると、プレビューの中の数式を描画する。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    vi.mocked(renderMarkdown).mockResolvedValue({
      html: '<p><code class="math-inline math-source">x^2</code></p>',
    });
    vi.mocked(renderAllMathBlocks).mockClear();

    try {
      await act(async () => {
        root.render(
          <DocumentEditContainer
            initialDocument={{
              ...unlockedDocument,
              visibility: 'public',
              content: '$x^2$',
            }}
            turnstileSiteKey=""
            apiBaseUrl={API_BASE_URL}
          />,
        );
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 200));
      });
    } finally {
      vi.mocked(renderMarkdown).mockResolvedValue({ html: '' });
    }

    const renderedRoots = vi
      .mocked(renderAllMathBlocks)
      .mock.calls.map(([target]) => target as HTMLElement);
    expect(
      renderedRoots.some(
        (target) => target.querySelector('.math-source')?.textContent === 'x^2',
      ),
    ).toBe(true);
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

  it('保存中の進捗バーの塗りは、公開中の進捗バーと同じ長さと曲線 (ease-out) で伸び縮みする。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    // 保存を終わらせず、進捗バーを表示したままにする。
    vi.mocked(executeUpdatePipeline).mockImplementationOnce(
      () => new Promise(() => {}),
    );

    await act(async () => {
      root.render(
        <DocumentEditContainer
          initialDocument={{ ...unlockedDocument, visibility: 'public' }}
          turnstileSiteKey=""
          apiBaseUrl={API_BASE_URL}
        />,
      );
    });

    const saveButton = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.includes('更新を保存'),
    );
    await act(async () => {
      saveButton!.click();
    });

    const progressFill = Array.from(
      container.querySelectorAll<HTMLElement>('div'),
    ).find((element) => element.style.transform.startsWith('scaleX('));
    expect(progressFill).toBeDefined();
    expect(Array.from(progressFill!.classList)).toEqual(
      expect.arrayContaining([
        'transition-transform',
        'duration-300',
        'ease-out',
      ]),
    );
  });

  it('編集トークンが無く共同編集トークンだけを保持する場合は、共同編集トークンで再取得する。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { modifyToken: MODIFY_TOKEN });
    const fetchMock = createFetchMock(MODIFY_TOKEN);
    vi.stubGlobal('fetch', fetchMock);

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
    vi.stubGlobal('fetch', fetchMock);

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
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
        headers: new Headers(),
        json: async () => ({
          error: { message: 'ドキュメントが見つかりません。' },
        }),
      } as unknown as Response),
    );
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
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      root.render(
        <DocumentEditContainer
          initialDocument={maskedDocument}
          turnstileSiteKey=""
          apiBaseUrl={API_BASE_URL}
        />,
      );
    });

    // トークンが無い間は、文書を再取得せず、所有者の照会だけを送って入力画面を表示する。
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      `${API_BASE_URL}/api/documents/${DOCUMENT_ID}/ownership`,
    ]);
    fetchMock.mockClear();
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

/** 無効な編集トークン(形式は正しいが、APIが受理しない)。 */
const STALE_EDIT_TOKEN = `pt_edt_${'b'.repeat(43)}`;
/** 無効なトークンで更新した場合に、APIが返す認可エラーの文言。 */
const FORBIDDEN_MESSAGE = '操作を行う権限がありません。';
/** トークンの無効による断りを示す、APIのエラーの詳細。 */
const TOKEN_REJECTED_DETAILS = { reason: TOKEN_REJECTED_REASON };
/** 凍結された文書を更新した場合に、APIが返すエラーの文言。 */
const SUSPENDED_MESSAGE = '規約違反の通報により凍結されています。';

/** 保護されていない文書の初期データ。 */
const publicDocument: DocumentResponse = {
  ...unlockedDocument,
  visibility: 'public',
  content: '公開の本文',
};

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
        error: { message: 'このドキュメントはパスコードで保護されています。' },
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
      new ApiError('ドキュメント更新APIへの接続に失敗しました: down', 0),
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await renderContainer(publicDocument);

    await clickButton('更新を保存');

    expect(readStoredTokens().editToken).toBe(EDIT_TOKEN);
    expect(container.querySelector('#manual-token-input')).toBeNull();
  });
});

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
