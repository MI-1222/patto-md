// @vitest-environment happy-dom
import {
  describe,
  it,
  expect,
  beforeAll,
  beforeEach,
  afterEach,
  vi,
} from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { DocumentActionBar } from '../DocumentActionBar';
import { getApiBaseUrl } from '../../../lib/api/client';
import {
  DOCUMENT_ID,
  getVisibleLabel,
} from '../../../test-utils/documentActionBar';

// 自分のフォルダの取得は、実際の API に接続させず、テストごとに決める。
const fetchOwnedFolders = vi.fn(async () => [] as { id: string }[]);
vi.mock('../../../lib/api/folderAdmin', () => ({
  fetchOwnedFolders: () => fetchOwnedFolders(),
}));

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// 遅延読み込みのモーダルを先に読み込み、テストの実行順や単独実行に結果が左右されないようにする。
beforeAll(async () => {
  await Promise.all([
    import('../../documentActions/DocumentOrganizeModal'),
    import('../../documentActions/DocumentRenewModal'),
    import('../../documentActions/DocumentDeleteModal'),
  ]);
});

describe('DocumentActionBar のダウンロード', () => {
  let container: HTMLDivElement;
  let root: Root;

  /** 画像を 2 つ参照する本文。 */
  const MARKDOWN_WITH_IMAGES =
    '# 見出し\n\n![a](/api/assets/exp-7d/u1/a.png)\n\n![b](/api/assets/exp-7d/u2/b.png)\n';

  /** 本文が参照する添付。 */
  const ATTACHMENTS = [
    { fileName: 'a.png', r2Key: 'exp-7d/u1/a.png', mimeType: 'image/png' },
    { fileName: 'b.png', r2Key: 'exp-7d/u2/b.png', mimeType: 'image/png' },
  ];

  /** 保存のために押されたダウンロードのリンクの `download` 属性。 */
  const savedFileNames = (): string[] =>
    vi
      .mocked(HTMLAnchorElement.prototype.click)
      .mock.contexts.map((context) => (context as HTMLAnchorElement).download);

  /** 保存のために作られた Blob。 */
  const savedBlobs = (): Blob[] =>
    vi.mocked(URL.createObjectURL).mock.calls.map(([blob]) => blob as Blob);

  /**
   * 部品を描画する。
   *
   * @param markdown - 本文。
   * @param attachments - 添付。
   */
  async function renderBar(
    markdown: string,
    attachments: typeof ATTACHMENTS,
  ): Promise<void> {
    await act(async () => {
      root.render(
        <DocumentActionBar
          documentId={DOCUMENT_ID}
          title="見出し"
          rawMarkdown={markdown}
          attachments={attachments}
          expiresAt={null}
          createdAt="2026-12-01T00:00:00.000Z"
        />,
      );
    });
    // zip のボタンを出すかの判定は、解析のライブラリを読み込んでから非同期に決まる。決まるまで待つ。
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
  }

  /** `title` 属性でボタンを探す。 */
  const findButtonByTitle = (title: string): HTMLButtonElement | null =>
    container.querySelector<HTMLButtonElement>(`button[title="${title}"]`);

  const ARCHIVE_TITLE = '画像を同梱したzipを保存';
  const MARKDOWN_TITLE = 'Markdownだけを保存 (画像はhttpsのURLで参照)';

  /** 保存のリンクが押されるまで待つ。zip の作成は、画像の取得と圧縮のため非同期に続く。 */
  const waitForSave = (count = 1) =>
    act(async () => {
      await vi.waitFor(() =>
        expect(
          vi.mocked(HTMLAnchorElement.prototype.click).mock.calls.length,
        ).toBeGreaterThanOrEqual(count),
      );
    });

  beforeAll(async () => {
    // 遅延して読み込むモジュールを先に読み込み、テストの時間を読み込みに使わない。
    await import('../../../lib/download/archive');
  });

  beforeEach(() => {
    window.localStorage.clear();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url.includes('/api/assets/')
          ? new Response(new Uint8Array([1, 2, 3]))
          : new Response(null, { status: 401 }),
      ),
    );
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:sample');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    window.localStorage.clear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete (window as unknown as { __PATTO_API_URL__?: string })
      .__PATTO_API_URL__;
  });

  it('本文が参照する添付がある文書には、zip と .md の 2 つの保存のボタンを出す。', async () => {
    await renderBar(MARKDOWN_WITH_IMAGES, ATTACHMENTS);

    expect(findButtonByTitle(ARCHIVE_TITLE)).not.toBeNull();
    expect(findButtonByTitle(MARKDOWN_TITLE)).not.toBeNull();
  });

  it.each([
    { name: '添付が無い', markdown: MARKDOWN_WITH_IMAGES, attachments: [] },
    {
      name: '本文が添付を参照しない',
      markdown: '# 見出し',
      attachments: ATTACHMENTS,
    },
  ])(
    '$name文書には、zipのボタンを出さず、.mdの保存のボタンだけを出す。',
    async ({ markdown, attachments }) => {
      await renderBar(markdown, attachments);

      expect(findButtonByTitle(ARCHIVE_TITLE)).toBeNull();
      expect(findButtonByTitle(MARKDOWN_TITLE)).not.toBeNull();
    },
  );

  it('zip のボタンを押すと、画像を同梱した zip を保存し、完了を通知する。', async () => {
    await renderBar(MARKDOWN_WITH_IMAGES, ATTACHMENTS);

    await act(async () => {
      findButtonByTitle(ARCHIVE_TITLE)?.click();
    });
    await waitForSave();

    expect(savedFileNames()).toEqual(['見出し.zip']);
    expect(savedBlobs()[0].type).toBe('application/zip');
    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      '見出し.zip を保存しました。',
    );
  });

  it('.md のボタンを押すと、画像の参照を API の絶対 URL にした Markdown を保存し、完了を通知する。', async () => {
    (window as unknown as { __PATTO_API_URL__?: string }).__PATTO_API_URL__ =
      'https://api.example.test';
    await renderBar(MARKDOWN_WITH_IMAGES, ATTACHMENTS);

    await act(async () => {
      findButtonByTitle(MARKDOWN_TITLE)?.click();
    });
    await waitForSave();

    expect(savedFileNames()).toEqual(['見出し.md']);
    expect(savedBlobs()[0].type).toBe('text/markdown;charset=utf-8');
    const text = await savedBlobs()[0].text();
    expect(text).toContain(
      '![a](https://api.example.test/api/assets/exp-7d/u1/a.png)',
    );
    expect(text).not.toContain('](/api/assets/');
    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      '見出し.md を保存しました。',
    );
  });

  it('画像の一部を取得できなかった場合は、取得できた画像だけを同梱し、件数を通知する。', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.endsWith('/b.png')) {
          return new Response('', { status: 404 });
        }
        return url.includes('/api/assets/')
          ? new Response(new Uint8Array([1]))
          : new Response(null, { status: 401 });
      }),
    );
    await renderBar(MARKDOWN_WITH_IMAGES, ATTACHMENTS);

    await act(async () => {
      findButtonByTitle(ARCHIVE_TITLE)?.click();
    });
    await waitForSave();

    expect(savedFileNames()).toEqual(['見出し.zip']);
    const message = container.querySelector('[role="status"]')?.textContent;
    expect(message).toContain('見出し.zip を保存しました。');
    expect(message).toContain('画像 1 件を取得できませんでした');
    expect(message).toContain('元のまま残しています');
    // 失敗を含む通知では、ボタンを「保存完了」の表示にしない。
    expect(getVisibleLabel(findButtonByTitle(ARCHIVE_TITLE))).toBe('zip保存');
  });

  it('画像をすべて取得できなかった場合は、Markdown だけを保存したことを通知する。', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url.includes('/api/assets/')
          ? new Response('', { status: 404 })
          : new Response(null, { status: 401 }),
      ),
    );
    await renderBar(MARKDOWN_WITH_IMAGES, ATTACHMENTS);

    await act(async () => {
      findButtonByTitle(ARCHIVE_TITLE)?.click();
    });
    await waitForSave();

    expect(savedFileNames()).toEqual(['見出し.md']);
    // 同梱できなかった画像の参照は、API の絶対 URL にする。
    expect(await savedBlobs()[0].text()).toContain(
      `![a](${getApiBaseUrl()}/api/assets/exp-7d/u1/a.png)`,
    );
    const message = container.querySelector('[role="status"]')?.textContent;
    expect(message).toContain('Markdownだけを保存しました');
    expect(message).not.toContain('元のまま残しています');
    expect(message).not.toContain('見出し.md を保存しました');
  });

  it.each([
    {
      name: 'zip',
      title: ARCHIVE_TITLE,
      label: 'zip保存',
      message: 'zipのダウンロードに失敗しました',
    },
    {
      name: '.md',
      title: MARKDOWN_TITLE,
      label: '.md保存',
      message: 'Markdownのダウンロードに失敗しました',
    },
  ])(
    '$nameの保存に失敗した場合は、失敗を通知し、ボタンを「保存完了」の表示にせず、再び押せるようにする。',
    async ({ title, label, message }) => {
      vi.mocked(URL.createObjectURL).mockImplementation(() => {
        throw new Error('failed');
      });
      await renderBar(MARKDOWN_WITH_IMAGES, ATTACHMENTS);

      await act(async () => {
        findButtonByTitle(title)?.click();
      });
      await act(async () => {
        await vi.waitFor(() =>
          expect(
            container.querySelector('[role="status"]')?.textContent,
          ).toContain(message),
        );
      });

      expect(savedFileNames()).toEqual([]);
      expect(getVisibleLabel(findButtonByTitle(title))).toBe(label);
      expect(findButtonByTitle(ARCHIVE_TITLE)?.disabled).toBe(false);
      expect(findButtonByTitle(MARKDOWN_TITLE)?.disabled).toBe(false);
    },
  );

  it('保存の実行中は、どちらの保存のボタンも押せず、zip のボタンに作成中を示す。', async () => {
    let releaseFetch: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('/api/assets/')) {
          await gate;
          return new Response(new Uint8Array([1]));
        }
        return new Response(null, { status: 401 });
      }),
    );
    await renderBar(MARKDOWN_WITH_IMAGES, ATTACHMENTS);

    await act(async () => {
      findButtonByTitle(ARCHIVE_TITLE)?.click();
    });

    expect(findButtonByTitle(ARCHIVE_TITLE)?.disabled).toBe(true);
    expect(findButtonByTitle(MARKDOWN_TITLE)?.disabled).toBe(true);
    expect(findButtonByTitle(ARCHIVE_TITLE)?.getAttribute('aria-busy')).toBe(
      'true',
    );
    expect(getVisibleLabel(findButtonByTitle(ARCHIVE_TITLE))).toBe('作成中...');

    releaseFetch();
    await waitForSave();

    expect(findButtonByTitle(ARCHIVE_TITLE)?.disabled).toBe(false);
    expect(findButtonByTitle(MARKDOWN_TITLE)?.disabled).toBe(false);
  });

  it('.md の保存の実行中も、どちらの保存のボタンも押せず、.md のボタンに実行中を示す。', async () => {
    await renderBar(MARKDOWN_WITH_IMAGES, ATTACHMENTS);

    // 同期の act にして、動的 import の完了前の状態を観測する。
    act(() => {
      findButtonByTitle(MARKDOWN_TITLE)?.click();
    });

    expect(findButtonByTitle(ARCHIVE_TITLE)?.disabled).toBe(true);
    expect(findButtonByTitle(MARKDOWN_TITLE)?.disabled).toBe(true);
    expect(findButtonByTitle(MARKDOWN_TITLE)?.getAttribute('aria-busy')).toBe(
      'true',
    );

    await waitForSave();

    expect(findButtonByTitle(ARCHIVE_TITLE)?.disabled).toBe(false);
    expect(findButtonByTitle(MARKDOWN_TITLE)?.disabled).toBe(false);
  });
});

describe('DocumentActionBar の印刷', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    window.localStorage.clear();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 401 })),
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    window.localStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** 操作のバーを描画する。 */
  async function renderBar(): Promise<void> {
    await act(async () => {
      root.render(
        <DocumentActionBar
          documentId={DOCUMENT_ID}
          title="設計メモ"
          rawMarkdown="# 設計メモ"
          attachments={[]}
          expiresAt={null}
          createdAt="2026-12-01T00:00:00.000Z"
        />,
      );
    });
  }

  /** 印刷のボタンを探す。 */
  const findPrintButton = (): HTMLButtonElement | null =>
    container.querySelector<HTMLButtonElement>(
      'button[title="印刷、またはPDFとして保存"]',
    );

  it('「印刷 / PDF」を押すと、ページの題名を文書の題名にして印刷を開く。', async () => {
    const titlesDuringPrint: string[] = [];
    const print = vi.fn(() => {
      titlesDuringPrint.push(document.title);
    });
    vi.stubGlobal('print', print);
    await renderBar();

    const button = findPrintButton();
    expect(button).not.toBeNull();
    await act(async () => button?.click());

    expect(print).toHaveBeenCalledTimes(1);
    expect(titlesDuringPrint).toEqual(['設計メモ']);
  });

  it('操作のバーは、印刷の紙面には出さない。', async () => {
    await renderBar();

    const bar = findPrintButton()?.closest('.print\\:hidden');
    expect(bar).not.toBeNull();
  });

  it('印刷が失敗しても、画面は壊れず、失敗を知らせる。', async () => {
    vi.stubGlobal(
      'print',
      vi.fn(() => {
        throw new Error('印刷に失敗。');
      }),
    );
    await renderBar();

    await act(async () => findPrintButton()?.click());

    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      '印刷を開けませんでした。',
    );
  });
});
