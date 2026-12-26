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
import { formatDate } from '../../../lib/format/dateTime';
import { getApiBaseUrl } from '../../../lib/api/client';
import { saveDocumentTokens } from '../../../lib/storage';
import { APP_ELEMENT_ID_PREFIX } from '../../../lib/ui/elementIds';
import { LIVE_REGION_REANNOUNCE_DELAY_MS } from '../../../lib/ui/liveRegion';
import {
  DOCUMENT_ID,
  EDIT_TOKEN,
  MODIFY_TOKEN,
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

/**
 * クラスの一覧から、遷移 (`transition-*` とその修飾付き) のクラスを取り出す。
 *
 * @param element - 対象の要素。
 * @returns 遷移のクラスの配列。
 */
function getTransitionClasses(element: Element | null | undefined): string[] {
  return Array.from(element?.classList ?? []).filter((className) =>
    (className.split(':').pop() ?? '').startsWith('transition'),
  );
}

// 遅延読み込みのモーダルを先に読み込み、テストの実行順や単独実行に結果が左右されないようにする。
beforeAll(async () => {
  await Promise.all([
    import('../../documentActions/DocumentOrganizeModal'),
    import('../../documentActions/DocumentRenewModal'),
    import('../../documentActions/DocumentDeleteModal'),
  ]);
});

describe('DocumentActionBar の描画', () => {
  let container: HTMLDivElement;
  let root: Root;

  /**
   * トークンを保存したうえで、未ログインの状態で部品を描画する。
   *
   * @param tokens - 保存するトークン。
   */
  async function renderWithTokens(tokens: {
    editToken?: string;
    modifyToken?: string;
  }): Promise<void> {
    saveDocumentTokens(DOCUMENT_ID, tokens);
    await act(async () => {
      root.render(
        <DocumentActionBar
          documentId={DOCUMENT_ID}
          title="見出し"
          rawMarkdown="# 見出し"
          attachments={[]}
          expiresAt={null}
          createdAt="2026-12-01T00:00:00.000Z"
        />,
      );
    });
  }

  beforeEach(() => {
    window.localStorage.clear();
    // 未ログインとして扱わせる。
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(null, { status: 401 })),
    );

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
  });

  it.each([
    { label: 'あなたが作成', tokens: { editToken: EDIT_TOKEN } },
    { label: '編集権限あり', tokens: { modifyToken: MODIFY_TOKEN } },
  ])(
    '権限の表示「$label」は、枠を持たず、何も動かさない遷移の指定を持たない。',
    async ({ label, tokens }) => {
      await renderWithTokens(tokens);

      const roleLabel = findSpan(label);
      expect(roleLabel).toBeDefined();
      for (const element of [roleLabel, roleLabel?.parentElement]) {
        expect(element?.className).not.toMatch(/\bborder\b/);
        expect(getTransitionClasses(element)).toEqual([]);
      }
    },
  );

  /**
   * 文言がそのまま入っている `span` を返す。
   *
   * @param text - `span` の文言。
   * @returns 見つからなければ `undefined`。
   */
  function findSpan(text: string): HTMLSpanElement | undefined {
    return Array.from(container.querySelectorAll('span')).find(
      (span) => span.textContent === text,
    );
  }

  it.each([
    { visibility: 'public' as const, label: '全体公開' },
    { visibility: 'unlisted' as const, label: '限定公開' },
    { visibility: 'protected' as const, label: 'パスコード保護' },
  ])(
    '公開範囲「$visibility」の文書には、「$label」を表示。',
    async ({ visibility, label }) => {
      await renderWithExpiry(null, visibility);

      expect(findSpan(label)).toBeDefined();
    },
  );

  it.each([
    { label: '無期限', hours: null, expected: null },
    { label: '残り 4 日以上', hours: 97, expected: null },
    { label: '残り 3 日以内', hours: 71, expected: 'text-warning' },
    { label: '期限切れ', hours: -1, expected: 'text-danger' },
  ])(
    '$label の期限は、注意が要る状態だけ枠を付けて表示。',
    async ({ hours, expected }) => {
      const expiresAt =
        hours === null
          ? null
          : new Date(Date.now() + hours * 3600000).toISOString();
      await renderWithExpiry(expiresAt);

      const expiry = Array.from(container.querySelectorAll('span')).find(
        (span) => /^(無期限|残り .+|期限切れ)$/.test(span.textContent ?? ''),
      );
      expect(expiry).toBeDefined();
      if (expected === null) {
        expect(expiry?.className).toBe('');
      } else {
        expect(expiry?.classList.contains(expected)).toBe(true);
        expect(expiry?.classList.contains('border')).toBe(true);
      }
    },
  );

  it('公開日、期限、公開範囲、権限、アカウントの所有の順に並べる。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    await act(async () => {
      root.render(
        <DocumentActionBar
          documentId={DOCUMENT_ID}
          title="見出し"
          rawMarkdown="# 見出し"
          attachments={[]}
          expiresAt={null}
          createdAt="2026-12-01T03:00:00.000Z"
          visibility="unlisted"
          folder={null}
          ownerUserId="gh-owner-1"
          ownerProvider="github"
        />,
      );
    });

    const meta = findSpan('無期限')?.parentElement;
    expect(
      Array.from(meta?.children ?? [], (child) => child.textContent),
    ).toEqual([
      `${formatDate('2026-12-01T03:00:00.000Z')} 公開`,
      '無期限',
      '限定公開',
      'あなたが作成',
      'アカウント所有',
    ]);
  });

  it('公開のフォルダに属する文書には、文書の公開範囲を表示。', async () => {
    await renderWithExpiry(null, 'public', 'public-folder');

    expect(findSpan('全体公開')).toBeDefined();
  });

  it('権限の無い閲覧者には、権限を表示しない。', async () => {
    await renderWithExpiry(null, 'public');

    for (const label of ['あなたが作成', 'あなたが所有', '編集権限あり']) {
      expect(findSpan(label)).toBeUndefined();
    }
  });

  it.each([
    { visibility: 'public' as const, label: '全体公開', shown: false },
    { visibility: 'unlisted' as const, label: '限定公開', shown: false },
    { visibility: 'protected' as const, label: 'パスコード保護', shown: true },
  ])(
    '公開されていないフォルダの文書の公開範囲「$visibility」は、実際の範囲を誤らない場合だけ表示。',
    async ({ visibility, label, shown }) => {
      await renderWithExpiry(null, visibility, 'hidden-folder');

      expect(findSpan(label) !== undefined).toBe(shown);
    },
  );

  /**
   * 権限の無い閲覧者として、指定の期限と公開範囲で描画する。
   *
   * @param expiresAt - 有効期限。無期限は `null`。
   * @param visibility - 公開範囲。
   * @param place - 所属先。`public-folder` は公開のフォルダ、`hidden-folder` は API が `folder` を省く非公開のフォルダ。
   */
  async function renderWithExpiry(
    expiresAt: string | null,
    visibility?: 'public' | 'unlisted' | 'protected',
    place: 'none' | 'public-folder' | 'hidden-folder' = 'none',
  ): Promise<void> {
    await act(async () => {
      root.render(
        <DocumentActionBar
          documentId={DOCUMENT_ID}
          title="見出し"
          rawMarkdown="# 見出し"
          attachments={[]}
          expiresAt={expiresAt}
          createdAt="2026-12-01T00:00:00.000Z"
          visibility={visibility}
          folder={
            place === 'public-folder'
              ? { id: 'folder-1', slug: 'notes', title: 'ノート' }
              : place === 'none'
                ? null
                : undefined
          }
        />,
      );
    });
  }

  it('主な操作は 1 行に並べ、狭い幅では文言を隠しても、名前を残す。', async () => {
    await renderWithTokens({ editToken: EDIT_TOKEN });

    const download = findMenuTrigger(container, 'ダウンロード')!;
    const row = download.parentElement?.parentElement;
    expect(row?.classList.contains('flex')).toBe(true);
    expect(row?.classList.contains('flex-wrap')).toBe(false);
    // 「URLをコピー」、「ダウンロード」、右端の「編集」と「⋯」の順に並べる。
    expect(
      Array.from(
        row!.querySelectorAll('button'),
        (button) => button.textContent ?? '',
      ),
    ).toEqual(['URLをコピー', 'ダウンロード', '編集', '']);

    expect(findSpan('ダウンロード')?.classList).toContain('max-sm:hidden');
    expect(findSpan('編集')?.classList).toContain('max-[375px]:sr-only');
    expect(download.getAttribute('aria-label')).toBe('ダウンロード');
  });

  it('権限の無い閲覧者には、「URLをコピー」と「ダウンロード」だけを出す。', async () => {
    await renderWithTokens({});

    expect(
      Array.from(
        container.querySelectorAll('button'),
        (button) => button.textContent ?? '',
      ),
    ).toEqual(['URLをコピー', 'ダウンロード']);
    expect(findMenuTrigger(container, 'その他の操作')).toBeNull();
  });

  /**
   * 作成者のトークンを保存して未ログインで描画し、「アカウントに保存」を選んでログインのモーダルを開く。
   *
   * @returns 「⋯」のボタン。
   */
  async function openLoginModal(): Promise<HTMLButtonElement> {
    await renderWithTokens({ editToken: EDIT_TOKEN });
    await clickOperation(container, 'アカウントに保存');
    return findMenuTrigger(container, 'その他の操作')!;
  }

  /**
   * ログインのモーダルの「キャンセル」のボタンを探す。
   *
   * @returns 「キャンセル」のボタン。見つからなければ `undefined`。
   */
  function findCancelButton(): HTMLButtonElement | undefined {
    return Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === 'キャンセル',
    );
  }

  it('未ログインで「アカウントに保存」を選ぶと、ログインのモーダルの外側の要素が不透明度のフェードで現れる。', async () => {
    await openLoginModal();

    const heading = Array.from(
      container.querySelectorAll('h1, h2, h3, h4, h5, h6'),
    ).find((element) => element.textContent?.includes('アカウントに保存'));
    expect(heading).toBeDefined();
    // 画面全体を覆う外側の要素は、見出しの祖先で唯一 `fixed` を持ち、`<dialog>` そのものである。
    const overlay = heading?.closest('.fixed');
    expect(overlay).toBeInstanceOf(HTMLDialogElement);
    expect(overlay?.classList.contains('animate-fade-in')).toBe(true);
  });

  describe('コピーの通知の読み上げ', () => {
    /**
     * アクションバーの中の、ライブリージョンの要素を探す。
     *
     * @returns `role="status"` の要素。見つからなければ `null`。
     */
    function findStatusRegion(): HTMLElement | null {
      return container.querySelector<HTMLElement>('[role="status"]');
    }

    /** 「ダウンロード」のメニューから、Markdown のコピーを選ぶ。 */
    const copyMarkdown = () => clickOperation(container, 'Markdownをコピー');

    /**
     * 「URLをコピー」のボタンを探す。
     *
     * @returns ボタン。見つからなければ `null`。
     */
    function findUrlButton(): HTMLButtonElement | null {
      return container.querySelector<HTMLButtonElement>(
        'button[title="URLをコピー (見出しや行の指定なし)"]',
      );
    }

    /** ボタンのアイコンの中身。コピーの完了の表示かどうかを見分ける。 */
    const iconOf = (button: Element | null) =>
      button?.querySelector('svg')?.innerHTML;

    afterEach(() => {
      vi.useRealTimers();
    });

    it('通知の前から、文言の無い role="status" の要素を置いておく。', async () => {
      await renderWithTokens({});

      const statusRegion = findStatusRegion();
      expect(statusRegion).not.toBeNull();
      expect(statusRegion?.textContent).toBe('');
    });

    it.each([
      {
        label: '成功',
        writeText: () => Promise.resolve(),
        message: 'Markdownをコピーしました。',
      },
      {
        label: '失敗',
        writeText: () => Promise.reject(new Error('denied')),
        message: 'コピーに失敗しました。',
      },
    ])(
      'Markdownのコピーの結果が「$label」のとき、置いておいたrole="status" の要素の文言だけを差し替える。',
      async ({ writeText, message }) => {
        vi.stubGlobal('navigator', {
          ...navigator,
          clipboard: { writeText: vi.fn(writeText) },
        });
        await renderWithTokens({});
        const statusRegion = findStatusRegion();

        await copyMarkdown();

        expect(findStatusRegion()).toBe(statusRegion);
        expect(statusRegion?.textContent).toBe(message);
      },
    );

    it.each([
      { label: '成功', isCopied: true, color: 'text-success' },
      { label: '失敗', isCopied: false, color: 'text-danger' },
    ])(
      '「URLをコピー」の$labelは、通知の色で見分けられ、ボタンの印は成功のときだけ変わる。',
      async ({ isCopied, color }) => {
        vi.stubGlobal('navigator', {
          ...navigator,
          clipboard: {
            writeText: vi.fn(() =>
              isCopied
                ? Promise.resolve()
                : Promise.reject(new Error('拒否。')),
            ),
          },
        });
        await renderWithTokens({});
        const initialIcon = iconOf(findUrlButton());

        await act(async () => findUrlButton()?.click());

        const notice = findStatusRegion()?.firstElementChild;
        expect(notice?.classList.contains(color)).toBe(true);
        expect(notice?.querySelector('svg')).not.toBeNull();
        expect(iconOf(findUrlButton()) !== initialIcon).toBe(isCopied);
      },
    );

    it('通知を隠すと、role="status" の要素を残したまま文言を消す。', async () => {
      vi.stubGlobal('navigator', {
        ...navigator,
        clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
      });
      await renderWithTokens({});
      const statusRegion = findStatusRegion();

      vi.useFakeTimers();
      await copyMarkdown();
      expect(statusRegion?.textContent).toBe('Markdownをコピーしました。');

      await act(async () => {
        vi.advanceTimersByTime(2000);
      });

      expect(findStatusRegion()).toBe(statusRegion);
      expect(statusRegion?.textContent).toBe('');
    });

    it('表示中に押し直すと、1 回目のタイマーでは消さず、押し直した時点から数え直す。', async () => {
      vi.stubGlobal('navigator', {
        ...navigator,
        clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
      });
      await renderWithTokens({});
      const statusRegion = findStatusRegion();
      // 押し直しは、選んだ後もボタンが残る「URLをコピー」で確かめる。
      const copyButton = findUrlButton();
      const idleIcon = iconOf(copyButton);
      expect(copyButton).not.toBeNull();

      vi.useFakeTimers();
      await act(async () => {
        copyButton?.click();
      });
      await act(async () => {
        vi.advanceTimersByTime(1500);
      });
      await act(async () => {
        copyButton?.click();
      });

      // 1 回目のタイマーの期限 (最初の押下から 2 秒) を過ぎても、2 回目の通知は残る。
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
      expect(statusRegion?.textContent).toBe('URLをコピーしました。');
      expect(iconOf(copyButton)).not.toBe(idleIcon);

      await act(async () => {
        vi.advanceTimersByTime(2000);
      });
      expect(statusRegion?.textContent).toBe('');
      expect(iconOf(copyButton)).toBe(idleIcon);
    });

    it('表示中に同じ文言で通知し直すと、文言をいったん空にしてから入れ直す。', async () => {
      vi.stubGlobal('navigator', {
        ...navigator,
        clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
      });
      await renderWithTokens({});
      const statusRegion = findStatusRegion();
      const copyButton = findUrlButton();
      const idleIcon = iconOf(copyButton);

      vi.useFakeTimers();
      await act(async () => {
        copyButton?.click();
      });
      await act(async () => {
        vi.advanceTimersByTime(500);
      });
      await act(async () => {
        copyButton?.click();
      });

      // 文言が変わらないとライブリージョンの変化にならず、読み上げ直されない場合がある。
      expect(findStatusRegion()).toBe(statusRegion);
      expect(statusRegion?.textContent).toBe('');

      // 空の間も、ボタンの完了のアイコンは続ける。
      await act(async () => {
        vi.advanceTimersByTime(LIVE_REGION_REANNOUNCE_DELAY_MS - 1);
      });
      expect(statusRegion?.textContent).toBe('');
      expect(iconOf(copyButton)).not.toBe(idleIcon);

      await act(async () => {
        vi.advanceTimersByTime(1);
      });
      expect(statusRegion?.textContent).toBe('URLをコピーしました。');

      // 入れ直した時点から、表示しておく時間を数える。
      await act(async () => {
        vi.advanceTimersByTime(1999);
      });
      expect(statusRegion?.textContent).toBe('URLをコピーしました。');
      await act(async () => {
        vi.advanceTimersByTime(1);
      });
      expect(statusRegion?.textContent).toBe('');
      expect(iconOf(copyButton)).toBe(idleIcon);
    });

    it('表示中に別の文言で通知すると、空の時間を置かずに差し替える。', async () => {
      vi.stubGlobal('navigator', {
        ...navigator,
        clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
      });
      await renderWithTokens({});
      const statusRegion = findStatusRegion();
      const urlButton = findUrlButton();
      const idleIcon = iconOf(urlButton);
      expect(urlButton).not.toBeNull();

      vi.useFakeTimers();
      await copyMarkdown();
      await act(async () => {
        vi.advanceTimersByTime(500);
      });
      await act(async () => {
        urlButton?.click();
      });

      expect(statusRegion?.textContent).toBe('URLをコピーしました。');
      expect(iconOf(urlButton)).not.toBe(idleIcon);

      // 1 回目の通知のタイマーでは消さない。
      await act(async () => {
        vi.advanceTimersByTime(1999);
      });
      expect(statusRegion?.textContent).toBe('URLをコピーしました。');
      await act(async () => {
        vi.advanceTimersByTime(1);
      });
      expect(statusRegion?.textContent).toBe('');
      expect(iconOf(urlButton)).toBe(idleIcon);
    });

    it('入れ直す前に同じ文言でもう一度通知すると、最後の通知から数え直し、空の時間を置いてから入れ直す。', async () => {
      vi.stubGlobal('navigator', {
        ...navigator,
        clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
      });
      await renderWithTokens({});
      const statusRegion = findStatusRegion();
      const copyButton = findUrlButton();
      const idleIcon = iconOf(copyButton);

      vi.useFakeTimers();
      await act(async () => {
        copyButton?.click();
      });
      await act(async () => {
        copyButton?.click();
      });
      await act(async () => {
        vi.advanceTimersByTime(LIVE_REGION_REANNOUNCE_DELAY_MS / 2);
      });
      await act(async () => {
        copyButton?.click();
      });

      expect(statusRegion?.textContent).toBe('');
      await act(async () => {
        vi.advanceTimersByTime(LIVE_REGION_REANNOUNCE_DELAY_MS - 1);
      });
      expect(statusRegion?.textContent).toBe('');
      expect(iconOf(copyButton)).not.toBe(idleIcon);

      await act(async () => {
        vi.advanceTimersByTime(1);
      });
      expect(statusRegion?.textContent).toBe('URLをコピーしました。');
    });

    it('通知の要素は、ボタンの並びから外し、アクションバーの下に重ねて表示する。', async () => {
      await renderWithTokens({});

      const statusRegion = findStatusRegion();
      // 文言の出し入れでボタンの位置を動かさないよう、レイアウトに幅を取らない。
      expect(statusRegion?.classList.contains('absolute')).toBe(true);
      expect(statusRegion?.classList.contains('top-full')).toBe(true);
      // 位置の基準は、アクションバーの外側の要素である。
      const actionBar = container.firstElementChild;
      expect(statusRegion?.parentElement).toBe(actionBar);
      expect(actionBar?.classList.contains('relative')).toBe(true);
    });
  });

  describe('メニューの操作', () => {
    /** クリップボードへの書き込みを記録する。 */
    function stubClipboard() {
      const writeText = vi.fn().mockResolvedValue(undefined);
      vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
      return writeText;
    }

    it('2 つのメニューは、項目を決まった順に並べる。', async () => {
      saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
      await act(async () => {
        root.render(
          <DocumentActionBar
            documentId={DOCUMENT_ID}
            title="見出し"
            rawMarkdown="# 見出し"
            attachments={[]}
            expiresAt={null}
            createdAt="2026-12-01T00:00:00.000Z"
            tags={[]}
            onRequestRevisions={() => {}}
          />,
        );
      });

      const labelsOf = async (menu: string) =>
        (await openMenu(container, menu)).map((item) => item.textContent);

      expect(await labelsOf('ダウンロード')).toEqual([
        'Markdownをダウンロード',
        'Markdownをコピー',
        '原文を表示',
        '印刷 / PDF',
      ]);
      expect(await labelsOf('その他の操作')).toEqual([
        '整理',
        '延長',
        '同時編集',
        '管理用URLをコピー',
        'アカウントに保存',
        '履歴の保存を始める',
        '削除',
      ]);
    });

    it('アカウントに保存済みの文書には、「アカウントに保存」を出さない。', async () => {
      saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
      await act(async () => {
        root.render(
          <DocumentActionBar
            documentId={DOCUMENT_ID}
            title="見出し"
            rawMarkdown="# 見出し"
            attachments={[]}
            expiresAt={null}
            createdAt="2026-12-01T00:00:00.000Z"
            ownerUserId="gh-owner-1"
            ownerProvider="github"
          />,
        );
      });

      const items = await openMenu(container, 'その他の操作');

      expect(items.map((item) => item.textContent)).not.toContain(
        'アカウントに保存',
      );
    });

    it('「Markdownをコピー」は、本文をクリップボードへ書き込む。', async () => {
      const writeText = stubClipboard();
      await renderWithTokens({});

      await clickOperation(container, 'Markdownをコピー');

      expect(writeText).toHaveBeenCalledExactlyOnceWith('# 見出し');
    });

    it('「URLをコピー」は、クエリとハッシュを除いた URL を書き込む。', async () => {
      const writeText = stubClipboard();
      const originalUrl = window.location.href;
      window.history.replaceState(null, '', '?q=1#L3');
      try {
        await renderWithTokens({ editToken: EDIT_TOKEN });

        await act(async () => {
          container
            .querySelector<HTMLButtonElement>(
              'button[title="URLをコピー (見出しや行の指定なし)"]',
            )!
            .click();
        });

        expect(writeText).toHaveBeenCalledExactlyOnceWith(
          `${window.location.origin}${window.location.pathname}`,
        );
      } finally {
        window.history.replaceState(null, '', originalUrl);
      }
    });

    it('「管理用URLをコピー」は、編集用トークンを付けた URL を書き込む。', async () => {
      const writeText = stubClipboard();
      await renderWithTokens({ editToken: EDIT_TOKEN });

      await clickOperation(container, '管理用URLをコピー');

      expect(writeText).toHaveBeenCalledExactlyOnceWith(
        `${window.location.origin}${window.location.pathname}#edit_token=${EDIT_TOKEN}`,
      );
    });

    it('「原文を表示」は、本文の Blob を別のタブで開く。', async () => {
      const createObjectURL = vi
        .spyOn(URL, 'createObjectURL')
        .mockReturnValue('blob:raw');
      const open = vi.spyOn(window, 'open').mockReturnValue(null);
      await renderWithTokens({});

      await clickOperation(container, '原文を表示');

      expect(open).toHaveBeenCalledExactlyOnceWith(
        'blob:raw',
        '_blank',
        'noopener,noreferrer',
      );
      expect(await (createObjectURL.mock.calls[0][0] as Blob).text()).toBe(
        '# 見出し',
      );
      vi.restoreAllMocks();
    });
  });

  describe('履歴の保存の切り替え', () => {
    /** 切り替えの受け口を渡して描画する。渡すかどうかの権限の判定は、`DocumentControls` が持つ。 */
    async function renderWithRevisions(
      revisionsEnabled: boolean,
      onRequestRevisions: (nextEnabled: boolean) => void,
    ): Promise<void> {
      await act(async () => {
        root.render(
          <DocumentActionBar
            documentId={DOCUMENT_ID}
            title="見出し"
            rawMarkdown="# 見出し"
            attachments={[]}
            expiresAt={null}
            createdAt="2026-12-01T00:00:00.000Z"
            revisionsEnabled={revisionsEnabled}
            onRequestRevisions={onRequestRevisions}
          />,
        );
      });
    }

    it.each([
      { revisionsEnabled: false, label: '履歴の保存を始める', next: true },
      { revisionsEnabled: true, label: '履歴の保存をやめる', next: false },
    ])(
      '受け口を渡すと「$label」を出し、選ぶと変更後の設定を渡す。',
      async ({ revisionsEnabled, label, next }) => {
        saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
        const onRequestRevisions = vi.fn();
        await renderWithRevisions(revisionsEnabled, onRequestRevisions);

        await clickOperation(container, label);

        expect(onRequestRevisions).toHaveBeenCalledExactlyOnceWith(next);
      },
    );

    it('受け口を渡さなければ、切り替えの項目を出さない。', async () => {
      saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
      await renderWithTokens({ editToken: EDIT_TOKEN });

      const items = await openMenu(container, 'その他の操作');

      expect(
        items.filter((item) => item.textContent?.startsWith('履歴の保存')),
      ).toEqual([]);
    });
  });

  describe('コピーのボタンの表示', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('「URLをコピー」は、文言を変えずに、アイコンを 2 秒間だけ入れ替える。', async () => {
      vi.stubGlobal('navigator', {
        ...navigator,
        clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
      });
      await renderWithTokens({});
      const button = container.querySelector<HTMLButtonElement>(
        'button[title="URLをコピー (見出しや行の指定なし)"]',
      );
      const idleIcon = button?.querySelector('svg')?.innerHTML;

      vi.useFakeTimers();
      await act(async () => {
        button?.click();
      });
      expect(getVisibleLabel(button)).toBe('URLをコピー');
      expect(button?.querySelector('svg')?.innerHTML).not.toBe(idleIcon);

      await act(async () => {
        vi.advanceTimersByTime(2000);
      });
      expect(button?.querySelector('svg')?.innerHTML).toBe(idleIcon);
    });
  });

  describe('ログインのモーダルの役割とフォーカス', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('ログインのモーダルは、dialog 要素を showModal で開き、見出しを aria-labelledby で指す。', async () => {
      const showModalSpy = vi.spyOn(HTMLDialogElement.prototype, 'showModal');

      await openLoginModal();

      const modal = container.querySelector('dialog');
      expect(modal).toBeInstanceOf(HTMLDialogElement);
      expect(showModalSpy).toHaveBeenCalledTimes(1);
      expect(modal?.open).toBe(true);
      // 接頭辞なしの `flex` は、`showModal()` の前の描画で閉じた `<dialog>` を表示させてしまう。
      expect(modal?.classList.contains('open:flex')).toBe(true);
      expect(modal?.classList.contains('flex')).toBe(false);

      const labelledBy = modal?.getAttribute('aria-labelledby') ?? '';
      expect(labelledBy.startsWith(APP_ELEMENT_ID_PREFIX)).toBe(true);
      const heading = document.getElementById(labelledBy);
      expect(heading?.textContent).toBe('アカウントに保存');
      expect(modal?.contains(heading)).toBe(true);
    });

    it('ログインのモーダルは、ブラウザの既定の ::backdrop の背景を透明にし、自身の背景だけで画面を覆う。', async () => {
      // `<dialog>` 自身が画面全体を覆って背景を塗るため、既定の ::backdrop の半透明の黒が下に重なると、変更前より暗くなる。
      await openLoginModal();

      const modal = container.querySelector('dialog');
      expect(modal?.classList.contains('backdrop:bg-transparent')).toBe(true);
    });

    it('ログインのモーダルを開くと、最初のログインのリンクへフォーカスを移す。', async () => {
      await openLoginModal();

      const firstLink = container.querySelector('dialog a');
      expect(firstLink?.textContent).toContain('GitHub');
      expect(document.activeElement).toBe(firstLink);
    });

    it('ログインのリンクは、今のパスと URL の断片を、戻り先として付ける。', async () => {
      const originalUrl = window.location.href;
      window.history.replaceState(null, '', `/d/${DOCUMENT_ID}?q=1#heading`);
      try {
        await openLoginModal();

        const hrefs = Array.from(
          container.querySelectorAll('dialog a'),
          (link) => link.getAttribute('href'),
        );
        const returnTo = encodeURIComponent(`/d/${DOCUMENT_ID}#heading`);
        expect(hrefs).toEqual([
          `${getApiBaseUrl()}/api/auth/github?return_to=${returnTo}`,
          `${getApiBaseUrl()}/api/auth/discord?return_to=${returnTo}`,
        ]);
      } finally {
        window.history.replaceState(null, '', originalUrl);
      }
    });

    it('「キャンセル」で閉じると、モーダルを除き、「⋯」のボタンへフォーカスを戻す。', async () => {
      const moreButton = await openLoginModal();

      await act(async () => {
        findCancelButton()?.click();
      });

      expect(container.querySelector('dialog')).toBeNull();
      expect(findCancelButton()).toBeUndefined();
      expect(document.activeElement).toBe(moreButton);
    });

    // happy-dom の dialog は Esc キーで閉じないため、Esc キーで閉じた後と同じ close イベントを close() で起こす。
    it('「キャンセル」を経ずに dialog が閉じられても、モーダルを除き、「⋯」のボタンへフォーカスを戻す。', async () => {
      const moreButton = await openLoginModal();
      const modal = container.querySelector('dialog');
      expect(modal).toBeInstanceOf(HTMLDialogElement);

      await act(async () => {
        modal?.close();
      });

      expect(container.querySelector('dialog')).toBeNull();
      expect(document.activeElement).toBe(moreButton);
    });

    // 画面全体を覆う `<dialog>` 自身へのクリックは、中のカードの外側 (背景) のクリックにあたる。
    it('カードの外側の背景をクリックすると閉じ、「⋯」のボタンへフォーカスを戻す。', async () => {
      const moreButton = await openLoginModal();
      const modal = container.querySelector('dialog');
      expect(modal).toBeInstanceOf(HTMLDialogElement);

      await act(async () => {
        modal?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        modal?.click();
      });

      expect(container.querySelector('dialog')).toBeNull();
      expect(document.activeElement).toBe(moreButton);
    });

    it('カードの中をクリックしても、モーダルを閉じない。', async () => {
      await openLoginModal();
      const heading = container.querySelector('dialog h2');
      expect(heading?.textContent).toBe('アカウントに保存');

      await act(async () => {
        (heading as HTMLElement | null)?.click();
        (heading?.parentElement as HTMLElement | null)?.click();
      });

      const modal = container.querySelector('dialog');
      expect(modal).toBeInstanceOf(HTMLDialogElement);
      expect(modal?.open).toBe(true);
    });
  });
});
