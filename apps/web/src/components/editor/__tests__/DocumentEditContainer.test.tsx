// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { COLLAB_ACTIVE_MESSAGE } from '@patto-md/shared';
import { DocumentEditContainer } from '../DocumentEditContainer';
import { saveDocumentTokens } from '../../../lib/storage';
import {
  executeUpdatePipeline,
  UnreferencedImagesError,
  UnresolvedImagesError,
} from '../../../lib/api/pipeline/update';
import { buildImageMarkdown } from '../../../lib/editor/imageMarkdown';
import { ApiError } from '../../../lib/api/client';
import { renderMarkdown } from '../../../lib/markdown';
import { renderAllMathBlocks } from '../../../lib/math';
import {
  DOCUMENT_ID,
  EDIT_TOKEN,
  MODIFY_TOKEN,
  API_BASE_URL,
  unlockedDocument,
  maskedDocument,
  createFetchMock,
} from '../../../test-utils/documentEdit';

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
    expect(container.textContent).toContain(
      '保存済みのトークンが無効だったため',
    );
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

  /** 公開の文書の編集画面を描画し、新しい画像を足して、保存を押す。 */
  async function addImageAndSave(file: File) {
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

    const fileInput =
      container.querySelector<HTMLInputElement>('input[type="file"]');
    Object.defineProperty(fileInput!, 'files', {
      configurable: true,
      value: [file],
    });
    await act(async () => {
      fileInput!.dispatchEvent(new Event('change', { bubbles: true }));
    });

    const saveButton = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button'),
    ).find((button) => button.textContent?.includes('更新を保存'));
    await act(async () => {
      saveButton!.click();
    });
  }

  it('30MB を超える新しい画像があっても、大きさは画面で判定せず、保存の処理に任せる。', async () => {
    const file = new File(['a'], 'huge.png', { type: 'image/png' });
    Object.defineProperty(file, 'size', { value: 31 * 1024 * 1024 });

    await addImageAndSave(file);

    expect(executeUpdatePipeline).toHaveBeenCalledTimes(1);
  });

  it('本文から参照していない画像で保存できなかった場合は、ファイル名と対処の方法を示す。', async () => {
    vi.mocked(executeUpdatePipeline).mockRejectedValueOnce(
      new UnreferencedImagesError(['unused.png']),
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await addImageAndSave(new File(['a'], 'unused.png', { type: 'image/png' }));

    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain('unused.png');
    expect(alert?.textContent).toContain('末尾に挿入');
  });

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

  it('保存のボタンを固定した行に置き、保存に失敗した表示は見える位置まで移す。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    vi.stubGlobal('fetch', createFetchMock());
    vi.mocked(executeUpdatePipeline).mockRejectedValueOnce(
      new Error('通信に失敗しました。'),
    );
    const scrolled: Element[] = [];
    vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(
      function (this: HTMLElement) {
        scrolled.push(this);
      },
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
    const saveButton = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[data-edit-bar] button'),
    ).find((button) => button.textContent?.includes('保存'));
    expect(scrolled).toEqual([]);

    await act(async () => {
      saveButton!.click();
    });

    expect(scrolled).toHaveLength(1);
    expect(scrolled[0]?.textContent).toContain('通信に失敗しました。');
    expect([
      ...container.querySelector('[data-edit-bar]')!.classList,
    ]).toContain('sm:sticky');
    expect([
      ...container.querySelector('[data-edit-actions]')!.classList,
    ]).toContain('max-sm:sticky');

    // 題名を空にすると、保存の処理を始めずにエラーになる。表示があるままでも、もう一度移す。
    const titleInput = container.querySelector<HTMLInputElement>(
      '#document-title-input',
    )!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )?.set?.call(titleInput, '');
      titleInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      saveButton!.click();
    });
    await act(async () => {
      saveButton!.click();
    });

    expect(scrolled).toHaveLength(3);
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

  it('プレビューは、本文の入力欄の高さにそろえ、非表示で高さが 0 の間は直前の値を保つ。', async () => {
    const observed: { target: Element; notify: () => void }[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private readonly callback: () => void) {}
        observe(target: Element) {
          observed.push({ target, notify: this.callback });
        }
        disconnect() {}
      },
    );
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    await act(async () => {
      root.render(
        <DocumentEditContainer
          initialDocument={{ ...unlockedDocument, visibility: 'public' }}
          turnstileSiteKey=""
          apiBaseUrl={API_BASE_URL}
        />,
      );
    });
    const textarea = container.querySelector<HTMLTextAreaElement>(
      '#markdown-editor-textarea',
    )!;
    const preview = container.querySelector<HTMLElement>(
      '[role="region"][aria-label="プレビュー"]',
    )!;
    const resize = async (height: number) => {
      Object.defineProperty(textarea, 'offsetHeight', {
        configurable: true,
        value: height,
      });
      await act(async () => {
        observed
          .filter((entry) => entry.target === textarea)
          .forEach((entry) => entry.notify());
      });
    };

    await resize(640);
    expect(preview.style.getPropertyValue('--editor-height')).toBe('640px');
    expect([...preview.classList]).toEqual(
      expect.arrayContaining([
        'md:h-(--editor-height,31.25rem)',
        // 最小の高さが残ると、入力欄より高くなる。
        'md:min-h-0',
        'md:overflow-y-auto',
      ]),
    );
    // 長い本文は中をスクロールするため、キーボードでも届くようにする。
    expect(preview.tabIndex).toBe(0);

    await resize(0);
    expect(preview.style.getPropertyValue('--editor-height')).toBe('640px');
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
    const bar = progressFill!.closest('[role="progressbar"]');
    expect(bar?.getAttribute('aria-label')).toBe('更新の進捗');
    expect(bar?.getAttribute('aria-valuemin')).toBe('0');
    expect(bar?.getAttribute('aria-valuemax')).toBe('100');
    expect(progressFill!.style.transform).toBe(
      `scaleX(${Number(bar?.getAttribute('aria-valuenow')) / 100})`,
    );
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
          error: { message: '文書が見つかりません。' },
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
    expect(container.textContent).toContain('文書が見つかりません。');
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
