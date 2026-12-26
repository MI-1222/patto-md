// @vitest-environment happy-dom
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { DocumentListItem } from '@patto-md/shared';
import { strFromU8, unzipSync } from 'fflate';
import { DocumentRow } from '../DocumentRow';
import { DocumentList, DocumentListSkeleton } from '../DocumentList';
import { findFontSizeClass } from '../../../test-utils/fontSize';
import {
  fetchDocument,
  getApiBaseUrl,
  ProtectedDocumentError,
} from '../../../lib/api';
import {
  saveDocumentTokens,
  savePasscodeViewToken,
} from '../../../lib/storage';

vi.mock('../../../lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/api')>()),
  fetchDocument: vi.fn().mockResolvedValue({
    document: { content: '# 本文' },
  }),
}));

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** チェックのアイコン (`CheckIcon`) の `path` の `d` 属性。 */
const CHECK_ICON_PATH = 'M20 6 9 17l-5-5';

/** 描画に使う文書の一覧の項目。 */
const sampleDocument: DocumentListItem = {
  id: 'abc123',
  title: 'サンプル',
  description: null,
  expiresAt: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  attachmentCount: 0,
};

describe('文書の行の完了のアイコン (`DocumentRow`)', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeAll(async () => {
    // ダウンロードで遅延して読み込むモジュールを先に読み込み、テストの時間を読み込みに使わない。
    await import('../../../lib/download/archive');
  });

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    vi.stubGlobal('navigator', {
      ...navigator,
      clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:sample');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /**
   * 「⋯」の開閉のボタンを返す。
   *
   * @returns 開閉のボタン。
   */
  const findTrigger = () => {
    const button = container.querySelector<HTMLButtonElement>(
      'button[aria-label="その他の操作"]',
    );
    if (!button) throw new Error('「⋯」のボタンが見つかりません。');
    return button;
  };

  /**
   * メニューを開き、指定の項目を選ぶ。
   *
   * @param label - 項目の表示名。
   */
  const selectMenuItem = async (label: string) => {
    await act(async () => {
      findTrigger().click();
    });
    const item = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    ).find((element) => element.textContent === label);
    if (!item) throw new Error(`項目「${label}」が見つかりません。`);
    await act(async () => {
      item.click();
    });
  };

  /**
   * ボタンの中の、完了と既定のアイコンを包む層を返す。
   *
   * @param button - 対象のボタン。
   * @returns チェックのアイコンの層 (`done`) と、既定のアイコンの層 (`idle`)。
   */
  const findIconLayers = (button: HTMLButtonElement) => {
    const layers = Array.from(button.querySelectorAll('svg')).map(
      (svg) => svg.parentElement as HTMLElement,
    );
    const done = layers.find((layer) =>
      layer.querySelector(`path[d="${CHECK_ICON_PATH}"]`),
    );
    const idle = layers.find((layer) => layer !== done);
    if (!done || !idle) throw new Error('アイコンの層が 2 つ見つかりません。');
    return { done, idle };
  };

  const buttonCases = [
    { name: 'URLのコピー', label: 'URLをコピー' },
    { name: 'Markdownのコピー', label: 'Markdownをコピー' },
    { name: 'Markdownのダウンロード', label: 'Markdownをダウンロード' },
  ];

  it('「⋯」のボタンは、完了前から両方のアイコンを置き、チェックの側を透明にする。', async () => {
    await act(async () => {
      root.render(<DocumentRow document={sampleDocument} />);
    });

    const { done, idle } = findIconLayers(findTrigger());

    expect(done.classList.contains('opacity-0')).toBe(true);
    expect(idle.classList.contains('opacity-100')).toBe(true);
  });

  it.each(buttonCases)(
    '$nameが完了すると、「⋯」のボタンの同じ要素のまま不透明度を入れ替え、2 秒後に戻す。',
    async ({ label }) => {
      await act(async () => {
        root.render(<DocumentRow document={sampleDocument} />);
      });
      const button = findTrigger();
      const { done, idle } = findIconLayers(button);

      vi.useFakeTimers();
      await selectMenuItem(label);

      expect(findIconLayers(button)).toEqual({ done, idle });
      expect(done.classList.contains('opacity-100')).toBe(true);
      expect(idle.classList.contains('opacity-0')).toBe(true);
      expect(button.title).toContain('完了');

      await act(async () => {
        vi.advanceTimersByTime(2000);
      });

      expect(done.classList.contains('opacity-0')).toBe(true);
      expect(idle.classList.contains('opacity-100')).toBe(true);
      expect(button.title).toBe('その他の操作');
    },
  );

  it('完了の表示中に操作をやり直すと、やり直した時点から 2 秒間表示する。', async () => {
    await act(async () => {
      root.render(<DocumentRow document={sampleDocument} />);
    });
    const button = findTrigger();

    vi.useFakeTimers();
    await selectMenuItem('URLをコピー');
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    await selectMenuItem('URLをコピー');
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });

    expect(button.title).toBe('コピー完了');

    await act(async () => {
      vi.advanceTimersByTime(500);
    });

    expect(button.title).toBe('その他の操作');
  });

  /**
   * 層のクラスのうち、拡大縮小とぼかしのものを返す。
   *
   * @param layer - アイコンの層。
   * @returns `scale-` か `blur-` で始まるクラス (変種の接頭辞を含む)。
   */
  const findTransformOrFilterClasses = (layer: HTMLElement) =>
    Array.from(layer.classList).filter(
      (name) => /(^|:)scale-/.test(name) || /(^|:)blur-/.test(name),
    );

  /**
   * 隠す側の層にだけ、`motion-safe:` 付きの拡大縮小とぼかしがあることを検査する。
   *
   * @param hidden - 隠れているはずの層。
   * @param shown - 表示されているはずの層。
   */
  const expectMotionOnlyOnHiddenLayer = (
    hidden: HTMLElement,
    shown: HTMLElement,
  ) => {
    const hiddenClasses = findTransformOrFilterClasses(hidden);
    expect(hiddenClasses.length).toBeGreaterThan(0);
    expect(hiddenClasses.every((name) => name.startsWith('motion-safe:'))).toBe(
      true,
    );
    expect(findTransformOrFilterClasses(shown)).toEqual([]);
  };

  it('「⋯」のボタンは、完了の前後とも、隠す側にだけ動きを減らす設定で付かない拡大縮小とぼかしを付ける。', async () => {
    await act(async () => {
      root.render(<DocumentRow document={sampleDocument} />);
    });
    const button = findTrigger();
    const { done, idle } = findIconLayers(button);

    expectMotionOnlyOnHiddenLayer(done, idle);

    await selectMenuItem('URLをコピー');

    expectMotionOnlyOnHiddenLayer(idle, done);
  });

  it('「⋯」のボタンは、2 つの層をグリッドの同じセルに重ね、どちらにも遷移を指定する。', async () => {
    await act(async () => {
      root.render(<DocumentRow document={sampleDocument} />);
    });

    const { done, idle } = findIconLayers(findTrigger());

    expect(done.parentElement).toBe(idle.parentElement);
    expect(done.parentElement?.classList.contains('grid')).toBe(true);
    for (const layer of [done, idle]) {
      expect(layer.classList.contains('col-start-1')).toBe(true);
      expect(layer.classList.contains('row-start-1')).toBe(true);
      expect(
        Array.from(layer.classList).some((name) =>
          name.startsWith('transition-['),
        ),
      ).toBe(true);
    }
  });

  it.each([
    {
      name: 'クリップボードへの書き込みに失敗したURLのコピー',
      label: 'URLをコピー',
      failure: 'clipboard',
    },
    {
      name: '本文の取得に失敗したMarkdownのコピー',
      label: 'Markdownをコピー',
      failure: 'fetch',
    },
    {
      name: '本文の取得に失敗したMarkdownのダウンロード',
      label: 'Markdownをダウンロード',
      failure: 'fetch',
    },
  ])(
    '$nameでは、チェックの側を透明のまま残す。',
    async ({ label, failure }) => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      if (failure === 'clipboard') {
        vi.stubGlobal('navigator', {
          ...navigator,
          clipboard: {
            writeText: vi.fn().mockRejectedValue(new Error('denied')),
          },
        });
      } else {
        vi.mocked(fetchDocument).mockRejectedValueOnce(new Error('failed'));
      }
      await act(async () => {
        root.render(<DocumentRow document={sampleDocument} />);
      });

      await selectMenuItem(label);

      const { done, idle } = findIconLayers(findTrigger());
      expect(done.classList.contains('opacity-0')).toBe(true);
      expect(idle.classList.contains('opacity-100')).toBe(true);
    },
  );
});

describe('文書の行の Markdown の取得 (`DocumentRow`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  const writeText = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    window.localStorage.clear();
    writeText.mockClear();
    vi.mocked(fetchDocument).mockReset();
    vi.mocked(fetchDocument).mockResolvedValue({
      document: { content: '# 本文' },
    } as never);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:sample');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    window.localStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** トークンの保存に使える形式 (12 文字の英数字) の ID を持つ文書。 */
  const VALID_ID_DOCUMENT: DocumentListItem = {
    ...sampleDocument,
    id: 'AbCdEf123456',
  };

  /** 「⋯」のボタンの `title` を返す。完了すると「…完了」になる。 */
  const findTriggerTitle = () =>
    container.querySelector<HTMLButtonElement>(
      'button[aria-label="その他の操作"]',
    )?.title ?? '';

  /** メニューを開き、指定の表示名の項目を返す。 */
  const openMenuItem = async (label: string) => {
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>('button[aria-label="その他の操作"]')!
        .click();
    });
    const item = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    ).find((element) => element.textContent === label);
    if (!item) throw new Error(`項目「${label}」が見つかりません。`);
    return item;
  };

  /** メニューを開き、指定の表示名の項目を選ぶ。 */
  const selectItem = async (label: string) => {
    const item = await openMenuItem(label);
    await act(async () => {
      item.click();
    });
  };

  /** 文書の行を描画し、指定の表示名のメニューの項目を選ぶ。 */
  const renderAndClick = async (label: string) => {
    await act(async () => {
      root.render(<DocumentRow document={VALID_ID_DOCUMENT} isMine />);
    });
    await selectItem(label);
  };

  /** 本文が伏せられたままの応答として、取得を失敗させる。 */
  const rejectAsMasked = () =>
    vi.mocked(fetchDocument).mockRejectedValue(
      new ProtectedDocumentError({
        id: VALID_ID_DOCUMENT.id,
        isProtected: true,
      } as never),
    );

  it.each(['Markdownをコピー', 'Markdownをダウンロード'])(
    '保護文書で本文が伏せられたままの場合、「%s」は成功にせず、パスコードが必要な旨を知らせる。',
    async (label) => {
      rejectAsMasked();

      await renderAndClick(label);

      expect(writeText).not.toHaveBeenCalled();
      expect(URL.createObjectURL).not.toHaveBeenCalled();
      const alert = container.querySelector('[role="alert"]');
      expect(alert?.textContent).toContain('パスコード');
      expect(findTriggerTitle()).not.toContain('完了');
    },
  );

  it.each([
    ['URLをコピー', 'URLをコピーしました。'],
    ['Markdownをコピー', 'Markdownをコピーしました。'],
    ['Markdownをダウンロード', 'Markdownをダウンロードしました。'],
  ])(
    '「%s」が完了すると、完了の文言を呼び出し側へ知らせる。',
    async (label, message) => {
      const onComplete = vi.fn();
      await act(async () => {
        root.render(
          <DocumentRow document={VALID_ID_DOCUMENT} onComplete={onComplete} />,
        );
      });

      await selectItem(label);

      await vi.waitFor(() => expect(onComplete).toHaveBeenCalledWith(message));
      expect(container.querySelector('[role="alert"]')).toBeNull();
    },
  );

  it.each([
    [
      'URLをコピー',
      'URLのコピーに失敗しました。ブラウザのクリップボードの権限をご確認ください。',
    ],
    [
      'Markdownをコピー',
      'Markdownのコピーに失敗しました。ブラウザのクリップボードの権限をご確認いただくか、ダウンロードをご利用ください。',
    ],
  ])(
    '「%s」でクリップボードへ書き込めないと、行に失敗を出し、完了は知らせない。',
    async (label, message) => {
      writeText.mockRejectedValueOnce(new Error('denied'));
      const onComplete = vi.fn();
      await act(async () => {
        root.render(
          <DocumentRow document={VALID_ID_DOCUMENT} onComplete={onComplete} />,
        );
      });

      await selectItem(label);

      expect(container.querySelector('[role="alert"]')?.textContent).toBe(
        message,
      );
      expect(onComplete).not.toHaveBeenCalled();
    },
  );

  it.each([
    [
      'Markdownをコピー',
      'Markdownのコピーに失敗しました。時間をおいて、もう一度お試しください。',
    ],
    [
      'Markdownをダウンロード',
      'ダウンロードに失敗しました。時間をおいて、もう一度お試しください。',
    ],
  ])(
    '「%s」で本文を取得できないと、時間をおく案内を出し、完了は知らせない。',
    async (label, message) => {
      vi.mocked(fetchDocument).mockRejectedValueOnce(new Error('offline'));
      const onComplete = vi.fn();
      await act(async () => {
        root.render(
          <DocumentRow document={VALID_ID_DOCUMENT} onComplete={onComplete} />,
        );
      });

      await selectItem(label);

      await vi.waitFor(() =>
        expect(container.querySelector('[role="alert"]')?.textContent).toBe(
          message,
        ),
      );
      expect(onComplete).not.toHaveBeenCalled();
    },
  );

  it.each(['Markdownをコピー', 'Markdownをダウンロード'])(
    '保護文書の本文が伏せられた場合、「%s」は完了を知らせない。',
    async (label) => {
      rejectAsMasked();
      const onComplete = vi.fn();
      await act(async () => {
        root.render(
          <DocumentRow document={VALID_ID_DOCUMENT} onComplete={onComplete} />,
        );
      });

      await selectItem(label);

      await vi.waitFor(() =>
        expect(container.querySelector('[role="alert"]')).not.toBeNull(),
      );
      expect(onComplete).not.toHaveBeenCalled();
    },
  );

  it('コピーの失敗の案内は、次の操作が成功すると消える。', async () => {
    writeText.mockRejectedValueOnce(new Error('denied'));
    await renderAndClick('URLをコピー');
    expect(container.querySelector('[role="alert"]')).not.toBeNull();

    await selectItem('URLをコピー');

    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('保存したトークンと、セッションの Cookie を付けて、本文を取得する。', async () => {
    saveDocumentTokens(VALID_ID_DOCUMENT.id, {
      editToken: `pt_edt_${'a'.repeat(43)}`,
    });

    await renderAndClick('Markdownをコピー');

    expect(fetchDocument).toHaveBeenCalledWith(
      VALID_ID_DOCUMENT.id,
      undefined,
      undefined,
      {
        token: `pt_edt_${'a'.repeat(43)}`,
        includeCredentials: true,
      },
    );
    expect(writeText).toHaveBeenCalledWith('# 本文');
  });

  it('先に送ったトークンで本文が伏せられた場合は、保存している次のトークンで取得し直す。', async () => {
    const viewToken = 'view.jwt.token';
    saveDocumentTokens(VALID_ID_DOCUMENT.id, {
      editToken: `pt_edt_${'a'.repeat(43)}`,
    });
    savePasscodeViewToken(VALID_ID_DOCUMENT.id, viewToken);
    vi.mocked(fetchDocument)
      .mockRejectedValueOnce(
        new ProtectedDocumentError({ isProtected: true } as never),
      )
      .mockResolvedValueOnce({ document: { content: '# 本文' } } as never);

    await renderAndClick('Markdownをコピー');

    const tokensSent = vi
      .mocked(fetchDocument)
      .mock.calls.map(([, , , options]) => options?.token);
    expect(tokensSent).toEqual([`pt_edt_${'a'.repeat(43)}`, viewToken]);
    expect(writeText).toHaveBeenCalledWith('# 本文');
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('トークンが無い場合も、セッションの Cookie を付けて取得し、成功すればコピーする。', async () => {
    await renderAndClick('Markdownをコピー');

    expect(fetchDocument).toHaveBeenCalledWith(
      VALID_ID_DOCUMENT.id,
      undefined,
      undefined,
      {
        token: null,
        includeCredentials: true,
      },
    );
    expect(writeText).toHaveBeenCalledWith('# 本文');
  });

  it('次の操作を始めると、前のパスコードが必要な旨の表示を消す。', async () => {
    rejectAsMasked();
    await renderAndClick('Markdownをコピー');
    expect(container.querySelector('[role="alert"]')).not.toBeNull();

    vi.mocked(fetchDocument).mockResolvedValue({
      document: { content: '# 本文' },
    } as never);
    await selectItem('Markdownをコピー');

    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  describe('ダウンロード', () => {
    const attachedDocument: DocumentListItem = {
      ...VALID_ID_DOCUMENT,
      attachmentCount: 2,
    };
    const attachmentsForDownload = [
      { fileName: 'a.png', r2Key: 'exp-7d/u1/a.png', mimeType: 'image/png' },
      { fileName: 'b.png', r2Key: 'exp-7d/u2/b.png', mimeType: 'image/png' },
    ];
    const bodyWithImages =
      '![a](/api/assets/exp-7d/u1/a.png)\n\n![b](/api/assets/exp-7d/u2/b.png)\n';

    /** 文書の取得の応答を、添付つきにする。 */
    const mockDocumentWithImages = () =>
      vi.mocked(fetchDocument).mockResolvedValue({
        document: {
          content: bodyWithImages,
          attachments: attachmentsForDownload,
        },
      } as never);

    beforeEach(() => {
      vi.mocked(HTMLAnchorElement.prototype.click).mockClear();
    });

    /** 押したダウンロードのリンクの `download` 属性を返す。 */
    const downloadedFileName = () =>
      (
        vi
          .mocked(HTMLAnchorElement.prototype.click)
          .mock.contexts.at(-1) as HTMLAnchorElement
      ).download;

    /** ダウンロードのリンクが押されるまで待つ。zip の作成は、画像の取得と圧縮のため非同期に続く。 */
    const waitForSave = () =>
      act(async () => {
        await vi.waitFor(() =>
          expect(HTMLAnchorElement.prototype.click).toHaveBeenCalled(),
        );
      });

    it('本文が参照する添付がある文書は、画像を同梱した zip を保存する。', async () => {
      mockDocumentWithImages();
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response(new Uint8Array([1, 2, 3]))),
      );

      await act(async () => {
        root.render(<DocumentRow document={attachedDocument} isMine />);
      });
      await selectItem('Markdownをダウンロード');
      await waitForSave();

      expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1);
      expect(downloadedFileName()).toBe('サンプル.zip');
      const blob = vi.mocked(URL.createObjectURL).mock.calls.at(-1)![0] as Blob;
      expect(blob.type).toBe('application/zip');
      expect(container.querySelector('[role="alert"]')).toBeNull();
    });

    it('添付の無い文書は、画像の参照を絶対 URL にした Markdown を保存する。', async () => {
      vi.mocked(fetchDocument).mockResolvedValue({
        document: { content: bodyWithImages, attachments: [] },
      } as never);

      await renderAndClick('Markdownをダウンロード');
      await waitForSave();

      expect(downloadedFileName()).toBe('サンプル.md');
      const blob = vi.mocked(URL.createObjectURL).mock.calls.at(-1)![0] as Blob;
      expect(blob.type).toBe('text/markdown;charset=utf-8');
      expect(await blob.text()).toContain(
        `![a](${getApiBaseUrl()}/api/assets/exp-7d/u1/a.png)`,
      );
    });

    it('一部の画像を取得できなかった場合は、取得できた画像だけを同梱し、件数を知らせる。', async () => {
      mockDocumentWithImages();
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) =>
          url.endsWith('/b.png')
            ? new Response('', { status: 404 })
            : new Response(new Uint8Array([1])),
        ),
      );
      await act(async () => {
        root.render(<DocumentRow document={attachedDocument} isMine />);
      });

      await selectItem('Markdownをダウンロード');
      await waitForSave();

      expect(downloadedFileName()).toBe('サンプル.zip');
      const alert = container.querySelector('[role="alert"]');
      expect(alert?.textContent).toContain('画像 1 件を取得できませんでした');
      expect(alert?.textContent).toContain('元のまま残しています');
      // zip には、取得できた画像だけが入り、取得できなかった画像の参照は元のまま残る。
      const blob = vi.mocked(URL.createObjectURL).mock.calls.at(-1)![0] as Blob;
      const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
      expect(Object.keys(files).sort()).toEqual([
        'images/a.png',
        'サンプル.md',
      ]);
      expect(strFromU8(files['サンプル.md'])).toBe(
        '![a](images/a.png)\n\n![b](/api/assets/exp-7d/u2/b.png)\n',
      );
      // 一部だけでも保存できたため、ボタンは完了の表示にする。
      expect(findTriggerTitle()).toContain('完了');
    });

    it('画像をすべて取得できなかった場合は、Markdown だけを保存したことを知らせる。', async () => {
      mockDocumentWithImages();
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response('', { status: 404 })),
      );
      await act(async () => {
        root.render(<DocumentRow document={attachedDocument} isMine />);
      });

      await selectItem('Markdownをダウンロード');
      await waitForSave();

      expect(downloadedFileName()).toBe('サンプル.md');
      const alert = container.querySelector('[role="alert"]');
      expect(alert?.textContent).toContain('Markdownだけを保存しました');
      expect(alert?.textContent).not.toContain('元のまま残しています');
    });

    it.each([
      {
        name: '添付がある',
        attachmentCount: 2,
        expected: '画像を参照する場合はzip',
      },
      { name: '添付が無い', attachmentCount: 0, expected: '' },
    ])(
      '$name文書のダウンロードのボタンの説明は、zipに触れるかを切り替える。',
      async ({ attachmentCount, expected }) => {
        await act(async () => {
          root.render(
            <DocumentRow
              document={{ ...VALID_ID_DOCUMENT, attachmentCount }}
              isMine
            />,
          );
        });

        const descriptionId = (
          await openMenuItem('Markdownをダウンロード')
        ).getAttribute('aria-describedby');

        expect(
          (descriptionId &&
            document.getElementById(descriptionId)?.textContent) ??
            '',
        ).toBe(expected);
      },
    );

    it('取得に失敗した場合は、失敗を知らせ、完了にしない。', async () => {
      vi.mocked(fetchDocument).mockRejectedValue(new Error('failed'));

      await renderAndClick('Markdownをダウンロード');

      const alert = container.querySelector('[role="alert"]');
      expect(alert?.textContent).toContain('ダウンロードに失敗しました');
      expect(findTriggerTitle()).not.toContain('完了');
      expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled();
    });
  });
});

describe('文書の行の猶予期間の表示 (`DocumentRow`)', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  /** 有効期限が、現在から指定の日数だけ後 (負なら前) の文書を描画する。 */
  async function renderWithExpiry(daysFromNow: number) {
    const expiresAt = new Date(
      Date.now() + daysFromNow * 24 * 60 * 60 * 1000,
    ).toISOString();
    await act(async () => {
      root.render(
        <DocumentRow document={{ ...sampleDocument, expiresAt }} isMine />,
      );
    });
  }

  it('期限を過ぎて猶予の期間内の文書に、期限切れと猶予の残りを示す。', async () => {
    // 日数の境目の揺れを避けるため、期限から 1.5 日後 (猶予の残りは 5.5 日) にする。
    await renderWithExpiry(-1.5);

    expect(container.textContent).toContain('期限切れ');
    expect(container.textContent).toContain('猶予期間中 (残り 5日)');
    const note = Array.from(container.querySelectorAll('span')).find((span) =>
      span.textContent?.startsWith('猶予期間中'),
    );
    expect(note?.getAttribute('title')).toContain('37 日後');
  });

  it('猶予の期間も過ぎた文書には、猶予の表示を出さない。', async () => {
    await renderWithExpiry(-8);

    expect(container.textContent).toContain('期限切れ');
    expect(container.textContent).not.toContain('猶予期間中');
  });

  it('有効期限の内の文書には、猶予の表示を出さない。', async () => {
    await renderWithExpiry(2);

    expect(container.textContent).not.toContain('猶予期間中');
  });

  /** 期限の表示 (残り時間または期限切れ) の要素を返す。 */
  function findExpiryBadge(): Element | undefined {
    return Array.from(container.querySelectorAll('span')).find((span) =>
      /^(残り|期限切れ)/.test(span.textContent ?? ''),
    );
  }

  it('期限と猶予の表示の文字は、12px 以上にする。', async () => {
    await renderWithExpiry(-1.5);
    const note = Array.from(container.querySelectorAll('span')).find((span) =>
      span.textContent?.startsWith('猶予期間中'),
    );

    for (const element of [findExpiryBadge(), note]) {
      expect(element && findFontSizeClass(element)).toBe('text-xs');
    }
  });

  it('期限まで 3 日以内の文書の期限の表示に、注意の色の枠を付ける。', async () => {
    await renderWithExpiry(2.5);

    expect(findExpiryBadge()?.textContent).toContain('残り 2日');
    expect(findExpiryBadge()?.className).toContain('border-warning/40');
    expect(findExpiryBadge()?.className).toContain('text-warning');
  });

  it('期限まで 3 日を超える文書の期限の表示には、枠を付けない。', async () => {
    await renderWithExpiry(3.5);

    expect(findExpiryBadge()?.className).not.toContain('border');
  });

  it('期限を過ぎた文書の期限の表示に、危険の色の枠を付ける。', async () => {
    await renderWithExpiry(-1.5);

    expect(findExpiryBadge()?.textContent).toContain('期限切れ');
    expect(findExpiryBadge()?.className).toContain('border-danger/40');
    expect(findExpiryBadge()?.className).toContain('text-danger');
  });
});

describe('文書の行のメニュー (`DocumentRow`、`RowActionMenu`)', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  const trigger = () =>
    container.querySelector<HTMLButtonElement>(
      'button[aria-label="その他の操作"]',
    )!;
  const menu = () => container.querySelector('[role="menu"]');
  const items = () =>
    Array.from(
      container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    );
  const item = (label: string) =>
    items().find((element) => element.textContent === label);
  const openMenu = () => act(async () => trigger().click());
  /** 要素へキーを送る。 */
  const pressKey = (target: Element, key: string) =>
    act(async () => {
      target.dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
      );
    });

  it('操作の行には、行の全面のリンクより前に出す「⋯」のボタンだけを置き、操作のボタンを並べない。', async () => {
    await act(async () => {
      root.render(
        <DocumentRow
          document={sampleDocument}
          onOrganize={vi.fn()}
          onRenew={vi.fn()}
          onDelete={vi.fn()}
        />,
      );
    });

    expect(container.querySelectorAll('article button')).toHaveLength(1);
    expect(trigger().getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    expect(menu()).toBeNull();
    expect(trigger().parentElement?.classList.contains('z-10')).toBe(true);
  });

  it('コールバックを渡さなければ、整理、延長、削除の項目を出さない。', async () => {
    await act(async () => {
      root.render(<DocumentRow document={sampleDocument} />);
    });
    await openMenu();

    expect(items().map((element) => element.textContent)).toEqual([
      'URLをコピー',
      'Markdownをコピー',
      'Markdownをダウンロード',
    ]);
  });

  it('コールバックを渡すと、整理、延長を先頭に、削除を末尾に、区切り線を挟んで出す。', async () => {
    await act(async () => {
      root.render(
        <DocumentRow
          document={sampleDocument}
          onOrganize={vi.fn()}
          onRenew={vi.fn()}
          onDelete={vi.fn()}
        />,
      );
    });
    await openMenu();

    expect(items().map((element) => element.textContent)).toEqual([
      '整理',
      '延長',
      'URLをコピー',
      'Markdownをコピー',
      'Markdownをダウンロード',
      '削除',
    ]);
    expect(menu()?.querySelectorAll('[role="separator"]')).toHaveLength(1);
    expect(
      items()
        .at(-1)
        ?.parentElement?.previousElementSibling?.getAttribute('role'),
    ).toBe('separator');
  });

  it('開くと、メニューの `aria-controls` と `aria-expanded` を更新し、最初の項目へフォーカスを移す。', async () => {
    await act(async () => {
      root.render(<DocumentRow document={sampleDocument} onRenew={vi.fn()} />);
    });
    await openMenu();

    expect(trigger().getAttribute('aria-expanded')).toBe('true');
    expect(trigger().getAttribute('aria-controls')).toBe(menu()?.id);
    expect(document.activeElement).toBe(item('延長'));
    expect(trigger().parentElement?.classList.contains('z-30')).toBe(true);
  });

  it('項目を選ぶと、メニューを閉じて「⋯」のボタンへフォーカスを戻してから、コールバックを呼ぶ。', async () => {
    let focusedAtSelect: Element | null = null;
    const onRenew = vi.fn(() => {
      focusedAtSelect = document.activeElement;
    });
    await act(async () => {
      root.render(<DocumentRow document={sampleDocument} onRenew={onRenew} />);
    });
    await openMenu();

    await act(async () => item('延長')!.click());

    expect(onRenew).toHaveBeenCalledTimes(1);
    expect(focusedAtSelect).toBe(trigger());
    expect(menu()).toBeNull();
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
  });

  it('削除の項目は、選ぶと削除のコールバックだけを呼ぶ。', async () => {
    const onRenew = vi.fn();
    const onDelete = vi.fn();
    await act(async () => {
      root.render(
        <DocumentRow
          document={sampleDocument}
          onRenew={onRenew}
          onDelete={onDelete}
        />,
      );
    });
    await openMenu();

    await act(async () => item('削除')!.click());

    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onRenew).not.toHaveBeenCalled();
  });

  it('Esc キーで閉じ、「⋯」のボタンへフォーカスを戻す。', async () => {
    await act(async () => {
      root.render(<DocumentRow document={sampleDocument} />);
    });
    await openMenu();

    await pressKey(document.activeElement!, 'Escape');

    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it('下矢印、上矢印、Home、End のキーで項目を移動し、端では反対の端へ回る。', async () => {
    await act(async () => {
      root.render(<DocumentRow document={sampleDocument} />);
    });
    await openMenu();
    const [first, second, last] = items();
    expect(document.activeElement).toBe(first);

    await pressKey(first, 'ArrowDown');
    expect(document.activeElement).toBe(second);
    await pressKey(second, 'End');
    expect(document.activeElement).toBe(last);
    await pressKey(last, 'ArrowDown');
    expect(document.activeElement).toBe(first);
    await pressKey(first, 'ArrowUp');
    expect(document.activeElement).toBe(last);
    await pressKey(last, 'Home');
    expect(document.activeElement).toBe(first);
  });

  it('「⋯」のボタンで下矢印キーを押すと、メニューを開く。', async () => {
    await act(async () => {
      root.render(<DocumentRow document={sampleDocument} />);
    });

    await pressKey(trigger(), 'ArrowDown');

    expect(menu()).not.toBeNull();
    expect(document.activeElement).toBe(items()[0]);
  });

  it('Tab キーでは、「⋯」のボタンへフォーカスを戻してから閉じる。', async () => {
    await act(async () => {
      root.render(<DocumentRow document={sampleDocument} />);
    });
    await openMenu();

    await pressKey(document.activeElement!, 'Tab');

    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it('メニューの外を押すと閉じるが、メニューの中を押しても閉じない。', async () => {
    await act(async () => {
      root.render(<DocumentRow document={sampleDocument} />);
    });
    await openMenu();

    await act(async () => {
      menu()!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(menu()).not.toBeNull();

    await act(async () => {
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(menu()).toBeNull();
  });

  it('開閉のボタンを押し直すと、閉じる。', async () => {
    await act(async () => {
      root.render(<DocumentRow document={sampleDocument} />);
    });
    await openMenu();

    await openMenu();

    expect(menu()).toBeNull();
  });
});

describe('文書の一覧の行の構成 (`DocumentList`、`DocumentRow`)', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it('文書を 1 件ずつリストの項目として並べ、列の見出しは出さない。', async () => {
    await act(async () => {
      root.render(
        <DocumentList>
          <DocumentRow document={sampleDocument} />
          <DocumentRow document={{ ...sampleDocument, id: 'def456' }} />
        </DocumentList>,
      );
    });

    expect(container.querySelectorAll('ul > li > article')).toHaveLength(2);
    expect(container.textContent).not.toContain('タイトル');
    expect(container.textContent).not.toContain('操作');
  });

  it.each([
    ['public', ''],
    ['unlisted', '限定公開'],
    ['protected', 'パスコード保護'],
  ] as const)(
    '公開範囲が %s の行は、「%s」を示す。',
    async (visibility, label) => {
      await act(async () => {
        root.render(
          <DocumentList>
            <DocumentRow document={{ ...sampleDocument, visibility }} />
          </DocumentList>,
        );
      });

      const shown = ['限定公開', 'パスコード保護', '全体公開'].filter((text) =>
        container.textContent?.includes(text),
      );
      expect(shown).toEqual(label ? [label] : []);
    },
  );

  it('無期限は、枠の無い文字にする。', async () => {
    await act(async () => {
      root.render(
        <DocumentList>
          <DocumentRow document={{ ...sampleDocument, expiresAt: null }} />
        </DocumentList>,
      );
    });

    const expiry = Array.from(container.querySelectorAll('span')).find(
      (span) => span.textContent === '無期限',
    );
    expect(expiry?.className).not.toContain('border');
    expect(expiry?.querySelector('svg')).toBeNull();
  });

  it('題名を文書のページへのリンクにし、自分の投稿の印と添付の件数を題名に添える。', async () => {
    await act(async () => {
      root.render(
        <DocumentList>
          <DocumentRow
            document={{ ...sampleDocument, attachmentCount: 2 }}
            isMine
          />
        </DocumentList>,
      );
    });

    const link = container.querySelector('h2 a');
    expect(link?.getAttribute('href')).toBe('/p/abc123');
    expect(link?.textContent).toBe('サンプル');
    expect(container.textContent).toContain('あなたの投稿');
    expect(container.querySelector('[title="添付画像 2件"]')).not.toBeNull();
  });

  it('タグは先頭の 3 件と「ほか N 件」に畳む。', async () => {
    await act(async () => {
      root.render(
        <DocumentList>
          <DocumentRow
            document={{
              ...sampleDocument,
              tags: ['設計', '運用', '議事録', '保留', '草稿'],
            }}
          />
        </DocumentList>,
      );
    });

    expect(container.textContent).toContain('ほか 2 件');
    expect(container.textContent).toContain('議事録');
    expect(container.textContent).not.toContain('保留');
  });

  it('題名は折り返し、所属フォルダは常に出して行の全面のリンクより前に置く。', async () => {
    await act(async () => {
      root.render(
        <DocumentList>
          <DocumentRow
            document={{
              ...sampleDocument,
              folder: { id: 'folder-1', slug: 'notes', title: 'ノート' },
            }}
          />
        </DocumentList>,
      );
    });

    expect(container.querySelector('h2')?.className).not.toContain('truncate');
    const folder = container.querySelector('a[href="/f/notes"]')!;
    expect(folder.className).not.toContain('opacity-0');
    expect(folder.classList.contains('z-10')).toBe(true);
  });

  it('作成日時の説明に、文書の ID を添える。', async () => {
    await act(async () => {
      root.render(
        <DocumentList>
          <DocumentRow document={sampleDocument} />
        </DocumentList>,
      );
    });

    expect(container.querySelector('time')?.getAttribute('title')).toContain(
      '#abc123',
    );
  });
});

describe('文書の行の選択 (`DocumentRow`)', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  const checkbox = () =>
    container.querySelector<HTMLInputElement>(
      'input[type="checkbox"][aria-label="「サンプル」を選択"]',
    );

  it('選択のコールバックを渡さなければ、チェックボックスを出さない。', async () => {
    await act(async () => {
      root.render(<DocumentRow document={sampleDocument} />);
    });

    expect(checkbox()).toBeNull();
  });

  it('チェックボックスを押すと、コールバックを呼ぶ。押せる範囲は、行の全面のリンクより前に出し、狭い画面とタッチ端末で 44px にする。', async () => {
    const onToggleSelect = vi.fn();
    await act(async () => {
      root.render(
        <DocumentRow
          document={sampleDocument}
          onToggleSelect={onToggleSelect}
        />,
      );
    });

    await act(async () => checkbox()!.click());

    expect(onToggleSelect).toHaveBeenCalledTimes(1);
    const target = checkbox()!.closest('label')!;
    expect(target.classList.contains('z-10')).toBe(true);
    expect(target.classList.contains('max-sm:size-11')).toBe(true);
    expect(target.classList.contains('pointer-coarse:size-11')).toBe(true);
  });

  it('読み込み中の表示の明滅は、動きを減らす設定では止める。', async () => {
    await act(async () => {
      root.render(<DocumentListSkeleton rows={1} />);
    });
    const classes = Array.from(container.querySelectorAll('*')).flatMap(
      (element) => Array.from(element.classList),
    );

    expect(classes).toContain('motion-safe:animate-pulse');
    expect(classes).not.toContain('animate-pulse');
  });

  it('行と読み込み中の表示は、先頭の列の幅をそろえる。', async () => {
    await act(async () => {
      root.render(
        <>
          <DocumentRow document={sampleDocument} onToggleSelect={() => {}} />
          <DocumentListSkeleton rows={1} />
        </>,
      );
    });
    const columns = (element: Element) =>
      Array.from(element.classList)
        .filter((name) => name.includes('grid-cols-'))
        .sort();
    const row = container.querySelector('article')!;
    const skeleton = container.querySelector('[aria-hidden="true"] > .grid')!;

    expect(columns(row)).toContain(
      'max-sm:grid-cols-[2.75rem_minmax(0,1fr)_auto]',
    );
    expect(columns(skeleton)).toEqual(columns(row));
  });

  it('選択中は、チェックを付け、行の背景を変える。', async () => {
    await act(async () => {
      root.render(
        <DocumentRow
          document={sampleDocument}
          onToggleSelect={() => {}}
          isSelected
        />,
      );
    });

    expect(checkbox()!.checked).toBe(true);
    expect(
      container.querySelector('article')!.className.includes('bg-success/5'),
    ).toBe(true);
  });
});

describe('文書の行の所属フォルダ (`DocumentRow`)', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  /** 所属フォルダへのリンクを返す。 */
  const folderLink = () =>
    container.querySelector<HTMLAnchorElement>('a[href^="/f/"]');

  it('所属するフォルダがあれば、フォルダのページへのリンクを、行の全面のリンクより前に出す。', async () => {
    await act(async () => {
      root.render(
        <DocumentRow
          document={{
            ...sampleDocument,
            description: '本文の冒頭',
            folder: { id: 'f1', slug: 'minutes 1', title: '議事録' },
          }}
        />,
      );
    });

    const link = folderLink();
    expect(link?.getAttribute('href')).toBe('/f/minutes%201');
    expect(link?.textContent).toBe('議事録');
    expect(link?.classList.contains('relative')).toBe(true);
    expect(link?.classList.contains('z-10')).toBe(true);
    expect(container.textContent).toContain('本文の冒頭');
  });

  it('説明文が無い文書でも、フォルダのリンクを出す。', async () => {
    await act(async () => {
      root.render(
        <DocumentRow
          document={{
            ...sampleDocument,
            folder: { id: 'f1', slug: 'minutes', title: '議事録' },
          }}
        />,
      );
    });

    expect(folderLink()?.getAttribute('href')).toBe('/f/minutes');
  });

  it('フォルダに属さない文書と、フォルダを含まない応答の文書には、リンクを出さない。', async () => {
    await act(async () => {
      root.render(
        <DocumentRow document={{ ...sampleDocument, folder: null }} />,
      );
    });
    expect(folderLink()).toBeNull();

    await act(async () => {
      root.render(<DocumentRow document={sampleDocument} />);
    });
    expect(folderLink()).toBeNull();
  });
});
