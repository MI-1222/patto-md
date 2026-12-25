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
  clickOperation,
  findMenuTrigger,
  openMenu,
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
    // zip の項目を出すかの判定は、解析のライブラリを読み込んでから非同期に決まる。決まるまで待つ。
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
  }

  /** `title` 属性でボタンを探す。 */
  const findButtonByTitle = (title: string): HTMLButtonElement | null =>
    container.querySelector<HTMLButtonElement>(`button[title="${title}"]`);

  /** 「ダウンロード」のボタンを探す。 */
  const findDownloadTrigger = () => findMenuTrigger(container, 'ダウンロード')!;

  /** 「ダウンロード」のメニューを開き、`title` が一致する項目を押す。 */
  const clickDownloadItem = async (title: string): Promise<void> => {
    await openMenu(container, 'ダウンロード');
    await act(async () => {
      findButtonByTitle(title)?.click();
    });
  };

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

  it('本文が参照する添付がある文書の「ダウンロード」には、zip と .md の 2 つの保存の項目を出す。', async () => {
    await renderBar(MARKDOWN_WITH_IMAGES, ATTACHMENTS);
    await openMenu(container, 'ダウンロード');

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
    '$name文書には、zipの項目を出さず、.mdの保存の項目だけを出す。',
    async ({ markdown, attachments }) => {
      await renderBar(markdown, attachments);
      await openMenu(container, 'ダウンロード');

      expect(findButtonByTitle(ARCHIVE_TITLE)).toBeNull();
      expect(findButtonByTitle(MARKDOWN_TITLE)).not.toBeNull();
    },
  );

  it('zip の項目を選ぶと、画像を同梱した zip を保存し、完了を通知する。', async () => {
    await renderBar(MARKDOWN_WITH_IMAGES, ATTACHMENTS);

    await clickDownloadItem(ARCHIVE_TITLE);
    await waitForSave();

    expect(savedFileNames()).toEqual(['見出し.zip']);
    expect(savedBlobs()[0].type).toBe('application/zip');
    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      '見出し.zip を保存しました。',
    );
  });

  it('.md の項目を選ぶと、画像の参照を API の絶対 URL にした Markdown を保存し、完了を通知する。', async () => {
    (window as unknown as { __PATTO_API_URL__?: string }).__PATTO_API_URL__ =
      'https://api.example.test';
    await renderBar(MARKDOWN_WITH_IMAGES, ATTACHMENTS);

    await clickDownloadItem(MARKDOWN_TITLE);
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

    await clickDownloadItem(ARCHIVE_TITLE);
    await waitForSave();

    expect(savedFileNames()).toEqual(['見出し.zip']);
    const message = container.querySelector('[role="status"]')?.textContent;
    expect(message).toContain('見出し.zip を保存しました。');
    expect(message).toContain('画像 1 件を取得できませんでした');
    expect(message).toContain('元のまま残しています');
    // 作成が終わると、「ダウンロード」のボタンは元の文言に戻る。
    expect(getVisibleLabel(findDownloadTrigger())).toBe('ダウンロード');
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

    await clickDownloadItem(ARCHIVE_TITLE);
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
      message: 'zipのダウンロードに失敗しました',
    },
    {
      name: '.md',
      title: MARKDOWN_TITLE,
      message: 'Markdownのダウンロードに失敗しました',
    },
  ])(
    '$nameの保存に失敗した場合は、失敗を通知し、再び選べるようにする。',
    async ({ title, message }) => {
      vi.mocked(URL.createObjectURL).mockImplementation(() => {
        throw new Error('failed');
      });
      await renderBar(MARKDOWN_WITH_IMAGES, ATTACHMENTS);

      await clickDownloadItem(title);
      await act(async () => {
        await vi.waitFor(() =>
          expect(
            container.querySelector('[role="status"]')?.textContent,
          ).toContain(message),
        );
      });

      expect(savedFileNames()).toEqual([]);
      expect(findDownloadTrigger().getAttribute('aria-busy')).toBe('false');
      await openMenu(container, 'ダウンロード');
      expect(findButtonByTitle(ARCHIVE_TITLE)?.disabled).toBe(false);
      expect(findButtonByTitle(MARKDOWN_TITLE)?.disabled).toBe(false);
    },
  );

  it('zip の作成中は、どちらの保存の項目も選べず、「ダウンロード」のボタンに作成中を示す。', async () => {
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

    await clickDownloadItem(ARCHIVE_TITLE);

    const trigger = findDownloadTrigger();
    expect(trigger.getAttribute('aria-busy')).toBe('true');
    expect(getVisibleLabel(trigger)).toBe('作成中...');
    // 狭い画面では文言を隠して行の幅を保ち、作成中は通知の領域に示す。
    expect(trigger.querySelector('span')?.classList).toContain('max-sm:hidden');
    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      'zipを作成中...',
    );
    await openMenu(container, 'ダウンロード');
    expect(findButtonByTitle(ARCHIVE_TITLE)?.disabled).toBe(true);
    expect(findButtonByTitle(MARKDOWN_TITLE)?.disabled).toBe(true);

    releaseFetch();
    await waitForSave();

    expect(findButtonByTitle(ARCHIVE_TITLE)?.disabled).toBe(false);
    expect(findButtonByTitle(MARKDOWN_TITLE)?.disabled).toBe(false);
  });

  it('.md の保存の実行中も、どちらの保存の項目も選べず、「ダウンロード」のボタンに実行中を示す。', async () => {
    await renderBar(MARKDOWN_WITH_IMAGES, ATTACHMENTS);
    await openMenu(container, 'ダウンロード');

    // 同期の act にして、動的 import の完了前の状態を観測する。
    act(() => {
      findButtonByTitle(MARKDOWN_TITLE)?.click();
    });
    act(() => {
      findDownloadTrigger().click();
    });

    expect(findDownloadTrigger().getAttribute('aria-busy')).toBe('true');
    expect(findButtonByTitle(ARCHIVE_TITLE)?.disabled).toBe(true);
    expect(findButtonByTitle(MARKDOWN_TITLE)?.disabled).toBe(true);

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

  /** 「ダウンロード」のメニューから印刷を選ぶ。 */
  const selectPrint = () => clickOperation(container, '印刷 / PDF');

  it('「印刷 / PDF」を押すと、ページの題名を文書の題名にして印刷を開く。', async () => {
    const titlesDuringPrint: string[] = [];
    const print = vi.fn(() => {
      titlesDuringPrint.push(document.title);
    });
    vi.stubGlobal('print', print);
    await renderBar();

    await selectPrint();

    expect(print).toHaveBeenCalledTimes(1);
    expect(titlesDuringPrint).toEqual(['設計メモ']);
  });

  it('操作のバーは、印刷の紙面には出さない。', async () => {
    await renderBar();

    const bar = findMenuTrigger(container, 'ダウンロード')?.closest(
      '.print\\:hidden',
    );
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

    await selectPrint();

    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      '印刷を開けませんでした。',
    );
  });
});
