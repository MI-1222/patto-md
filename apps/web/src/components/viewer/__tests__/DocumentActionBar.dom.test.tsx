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
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { DocumentActionBar } from '../DocumentActionBar';
import { getApiBaseUrl } from '../../../lib/api/client';
import { saveDocumentTokens } from '../../../lib/storage';
import { APP_ELEMENT_ID_PREFIX } from '../../../lib/viewer/elementIds';
import { LIVE_REGION_REANNOUNCE_DELAY_MS } from '../../../lib/ui/liveRegion';

// 自分のフォルダの取得は、実際の API に接続させず、テストごとに決める。
const fetchOwnedFolders = vi.fn(async () => [] as { id: string }[]);
vi.mock('../../../lib/api/folderAdmin', () => ({
  fetchOwnedFolders: () => fetchOwnedFolders(),
}));

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** テスト用のドキュメント ID。 */
const DOCUMENT_ID = 'doc123456789';

/** テスト用の管理トークン (作成者の権限)。 */
const EDIT_TOKEN = `pt_edt_${'x'.repeat(43)}`;

/** テスト用の修正トークン (共同編集の権限)。 */
const MODIFY_TOKEN = `pt_mod_${'y'.repeat(43)}`;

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

/**
 * ボタンの中で、見えている文言を取り出す。
 *
 * `invisible` の要素の中の文言は、場所を取るだけで見えないため除く。
 *
 * @param element - 対象のボタン。
 * @returns 見えている文言。
 */
function getVisibleLabel(element: Element | null | undefined): string {
  return Array.from(element?.querySelectorAll('span') ?? [])
    .filter((span) => span.children.length === 0 && !span.closest('.invisible'))
    .map((span) => span.textContent ?? '')
    .join('');
}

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
    { label: '作成者', tokens: { editToken: EDIT_TOKEN } },
    { label: '共同編集', tokens: { modifyToken: MODIFY_TOKEN } },
  ])(
    '「$label」の権限のバッジは、何も動かさない遷移の指定を持たない。',
    async ({ label, tokens }) => {
      await renderWithTokens(tokens);

      const badgeLabel = Array.from(container.querySelectorAll('span')).find(
        (span) => span.textContent === label,
      );
      expect(badgeLabel).toBeDefined();

      expect(getTransitionClasses(badgeLabel?.parentElement)).toEqual([]);
    },
  );

  /**
   * 作成者のトークンを保存して未ログインで描画し、「アカウント保存」を押してログインのモーダルを開く。
   *
   * @returns 押した「アカウント保存」のボタン。
   */
  async function openLoginModal(): Promise<HTMLButtonElement> {
    await renderWithTokens({ editToken: EDIT_TOKEN });

    const claimButton = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.includes('アカウント保存'),
    );
    expect(claimButton).toBeDefined();
    await act(async () => {
      claimButton?.click();
    });
    return claimButton as HTMLButtonElement;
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

  it('未ログインで「アカウント保存」を押すと、ログインのモーダルの外側の要素が不透明度のフェードで現れる。', async () => {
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

    /**
     * 「Markdown」のコピーのボタンを探す。
     *
     * @returns ボタン。見つからなければ `undefined`。
     */
    function findMarkdownCopyButton(): HTMLButtonElement | undefined {
      return Array.from(container.querySelectorAll('button')).find((button) =>
        button.textContent?.includes('Markdown'),
      );
    }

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
      'Markdown のコピーの結果が「$label」のとき、置いておいた role="status" の要素の文言だけを差し替える。',
      async ({ writeText, message }) => {
        vi.stubGlobal('navigator', {
          ...navigator,
          clipboard: { writeText: vi.fn(writeText) },
        });
        await renderWithTokens({});
        const statusRegion = findStatusRegion();

        await act(async () => {
          findMarkdownCopyButton()?.click();
        });

        expect(findStatusRegion()).toBe(statusRegion);
        expect(statusRegion?.textContent).toBe(message);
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
      await act(async () => {
        findMarkdownCopyButton()?.click();
      });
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
      // 表示中はボタンの文言が「コピー完了」に変わるため、文言ではなく title で探す。
      const copyButton = container.querySelector<HTMLButtonElement>(
        'button[title="Markdown本文をクリップボードにコピー"]',
      );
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
      expect(statusRegion?.textContent).toBe('Markdownをコピーしました。');
      expect(getVisibleLabel(copyButton)).toBe('コピー完了');

      await act(async () => {
        vi.advanceTimersByTime(2000);
      });
      expect(statusRegion?.textContent).toBe('');
      expect(getVisibleLabel(copyButton)).toBe('Markdown');
    });

    it('表示中に同じ文言で通知し直すと、文言をいったん空にしてから入れ直す。', async () => {
      vi.stubGlobal('navigator', {
        ...navigator,
        clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
      });
      await renderWithTokens({});
      const statusRegion = findStatusRegion();
      const copyButton = container.querySelector<HTMLButtonElement>(
        'button[title="Markdown本文をクリップボードにコピー"]',
      );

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

      // 空の間も、ボタンの「コピー完了」は続ける。
      await act(async () => {
        vi.advanceTimersByTime(LIVE_REGION_REANNOUNCE_DELAY_MS - 1);
      });
      expect(statusRegion?.textContent).toBe('');
      expect(getVisibleLabel(copyButton)).toBe('コピー完了');

      await act(async () => {
        vi.advanceTimersByTime(1);
      });
      expect(statusRegion?.textContent).toBe('Markdownをコピーしました。');

      // 入れ直した時点から、表示しておく時間を数える。
      await act(async () => {
        vi.advanceTimersByTime(1999);
      });
      expect(statusRegion?.textContent).toBe('Markdownをコピーしました。');
      await act(async () => {
        vi.advanceTimersByTime(1);
      });
      expect(statusRegion?.textContent).toBe('');
      expect(getVisibleLabel(copyButton)).toBe('Markdown');
    });

    it('表示中に別の文言で通知すると、空の時間を置かずに差し替える。', async () => {
      vi.stubGlobal('navigator', {
        ...navigator,
        clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
      });
      await renderWithTokens({});
      const statusRegion = findStatusRegion();
      const markdownButton = container.querySelector<HTMLButtonElement>(
        'button[title="Markdown本文をクリップボードにコピー"]',
      );
      const urlButton = container.querySelector<HTMLButtonElement>(
        'button[title="共有リンクURLをコピー(ハッシュなし)"]',
      );
      expect(urlButton).not.toBeNull();

      vi.useFakeTimers();
      await act(async () => {
        markdownButton?.click();
      });
      await act(async () => {
        vi.advanceTimersByTime(500);
      });
      await act(async () => {
        urlButton?.click();
      });

      expect(statusRegion?.textContent).toBe('URLをコピーしました。');
      expect(getVisibleLabel(markdownButton)).toBe('Markdown');
      expect(getVisibleLabel(urlButton)).toBe('コピー完了');

      // 1 回目の通知のタイマーでは消さない。
      await act(async () => {
        vi.advanceTimersByTime(1999);
      });
      expect(statusRegion?.textContent).toBe('URLをコピーしました。');
      await act(async () => {
        vi.advanceTimersByTime(1);
      });
      expect(statusRegion?.textContent).toBe('');
      expect(getVisibleLabel(urlButton)).toBe('URL共有');
    });

    it('入れ直す前に同じ文言でもう一度通知すると、最後の通知から数え直し、空の時間を置いてから入れ直す。', async () => {
      vi.stubGlobal('navigator', {
        ...navigator,
        clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
      });
      await renderWithTokens({});
      const statusRegion = findStatusRegion();
      const copyButton = container.querySelector<HTMLButtonElement>(
        'button[title="Markdown本文をクリップボードにコピー"]',
      );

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
      expect(getVisibleLabel(copyButton)).toBe('コピー完了');

      await act(async () => {
        vi.advanceTimersByTime(1);
      });
      expect(statusRegion?.textContent).toBe('Markdownをコピーしました。');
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

  describe('コピーのボタンの文言の切り替え', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it.each([
      {
        title: 'Markdown本文をクリップボードにコピー',
        idleLabel: 'Markdown',
      },
      {
        title: '共有リンクURLをコピー(ハッシュなし)',
        idleLabel: 'URL共有',
      },
      {
        title: '管理権限付きURLをコピー(他端末引き継ぎ用)',
        idleLabel: '管理URL',
      },
    ])(
      '「$idleLabel」のボタンは、両方の文言を常に置き、見える方だけを「コピー完了」と入れ替える。',
      async ({ title, idleLabel }) => {
        vi.stubGlobal('navigator', {
          ...navigator,
          clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
        });
        await renderWithTokens({ editToken: EDIT_TOKEN });
        const button = container.querySelector<HTMLButtonElement>(
          `button[title="${title}"]`,
        );
        expect(button).not.toBeNull();

        /** ボタンの中の文言の要素の文言を、見えるかどうかによらず並べる。 */
        const allLabels = () =>
          Array.from(button?.querySelectorAll('span') ?? [])
            .filter((span) => span.children.length === 0)
            .map((span) => span.textContent);

        // 幅を長い方にそろえるため、押す前から両方の文言を置く。
        expect(allLabels()).toEqual([idleLabel, 'コピー完了']);
        expect(getVisibleLabel(button)).toBe(idleLabel);

        vi.useFakeTimers();
        await act(async () => {
          button?.click();
        });
        expect(allLabels()).toEqual([idleLabel, 'コピー完了']);
        expect(getVisibleLabel(button)).toBe('コピー完了');

        await act(async () => {
          vi.advanceTimersByTime(2000);
        });
        expect(getVisibleLabel(button)).toBe(idleLabel);
      },
    );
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

    it('「キャンセル」で閉じると、モーダルを除き、「アカウント保存」のボタンへフォーカスを戻す。', async () => {
      const claimButton = await openLoginModal();

      await act(async () => {
        findCancelButton()?.click();
      });

      expect(container.querySelector('dialog')).toBeNull();
      expect(findCancelButton()).toBeUndefined();
      expect(document.activeElement).toBe(claimButton);
    });

    // happy-dom の dialog は Esc キーで閉じないため、Esc キーで閉じた後と同じ close イベントを close() で起こす。
    it('「キャンセル」を経ずに dialog が閉じられても、モーダルを除き、「アカウント保存」のボタンへフォーカスを戻す。', async () => {
      const claimButton = await openLoginModal();
      const modal = container.querySelector('dialog');
      expect(modal).toBeInstanceOf(HTMLDialogElement);

      await act(async () => {
        modal?.close();
      });

      expect(container.querySelector('dialog')).toBeNull();
      expect(document.activeElement).toBe(claimButton);
    });

    // 画面全体を覆う `<dialog>` 自身へのクリックは、中のカードの外側 (背景) のクリックにあたる。
    it('カードの外側の背景をクリックすると閉じ、「アカウント保存」のボタンへフォーカスを戻す。', async () => {
      const claimButton = await openLoginModal();
      const modal = container.querySelector('dialog');
      expect(modal).toBeInstanceOf(HTMLDialogElement);

      await act(async () => {
        modal?.click();
      });

      expect(container.querySelector('dialog')).toBeNull();
      expect(document.activeElement).toBe(claimButton);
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

describe('DocumentActionBar のトークンを持たない所有者', () => {
  let container: HTMLDivElement;
  let root: Root;

  /** `fetch` の呼び出し先 URL の一覧。 */
  let requestedUrls: string[];

  /**
   * `fetch` を差し替え、ログインの状態と所有者の照会の応答を決める。
   *
   * @param options.user - `/api/auth/me` が返すユーザー。`null` は未ログイン。
   * @param options.authStatus - `/api/auth/me` が返すステータス。
   * @param options.isOwner - 所有者の照会が返す値。
   * @param options.ownershipStatus - 所有者の照会が返すステータス。
   */
  function stubApi(options: {
    user: object | null;
    authStatus?: number;
    isOwner?: boolean;
    ownershipStatus?: number;
  }) {
    requestedUrls = [];
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => {
        requestedUrls.push(url);
        if (url.endsWith('/api/auth/me')) {
          return Response.json(
            { user: options.user },
            { status: options.authStatus ?? 200 },
          );
        }
        if (url.endsWith('/ownership')) {
          return Response.json(
            { isOwner: options.isOwner ?? false },
            { status: options.ownershipStatus ?? 200 },
          );
        }
        return new Response(null, { status: 404 });
      }),
    );
  }

  /** 部品を描画する。 */
  async function renderBar() {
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
  }

  /** 画面に出ているボタンの文言の一覧。 */
  function buttonLabels(): string[] {
    return Array.from(container.querySelectorAll('button')).map((button) =>
      getVisibleLabel(button),
    );
  }

  const LOGGED_IN_USER = {
    provider: 'github',
    providerUserId: 'gh-owner-1',
    username: 'owner',
    avatarUrl: null,
  };

  beforeEach(() => {
    window.localStorage.clear();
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

  it('ログイン中で、API が所有者と答えた場合は、「作成者」のバッジと「編集」のボタンを出す。', async () => {
    stubApi({ user: LOGGED_IN_USER, isOwner: true });

    await renderBar();

    expect(buttonLabels()).toContain('編集');
    // 管理用のトークンを持たないため、作成者 (トークンの保持者) とは区別する。
    expect(container.textContent).toContain('所有者');
    expect(container.textContent).not.toContain('作成者');
    expect(requestedUrls.some((url) => url.endsWith('/ownership'))).toBe(true);
  });

  it('トークンが要る操作 (管理URL、延長、削除) は、トークンの無い所有者には出さない。', async () => {
    stubApi({ user: LOGGED_IN_USER, isOwner: true });

    await renderBar();

    const labels = buttonLabels();
    expect(labels).not.toContain('管理URL');
    expect(labels).not.toContain('延長');
    expect(labels).not.toContain('削除');
  });

  it('API が所有者でないと答えた場合は、編集のボタンを出さない。', async () => {
    stubApi({ user: LOGGED_IN_USER, isOwner: false });

    await renderBar();

    expect(buttonLabels()).not.toContain('編集');
    expect(container.textContent).not.toContain('所有者');
  });

  it('未ログインの場合は、所有者を照会しない。', async () => {
    stubApi({ user: null });

    await renderBar();

    expect(requestedUrls.some((url) => url.endsWith('/ownership'))).toBe(false);
    expect(buttonLabels()).not.toContain('編集');
  });

  it('トークンを保持している場合は、所有者を照会しない。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { modifyToken: MODIFY_TOKEN });
    stubApi({ user: LOGGED_IN_USER, isOwner: true });

    await renderBar();

    expect(requestedUrls.some((url) => url.endsWith('/ownership'))).toBe(false);
    expect(container.textContent).toContain('共同編集');
  });

  it('ログイン状態の取得や所有者の照会が失敗しても、編集のボタンを出さず、画面は壊れない。', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    stubApi({ user: null, authStatus: 503 });
    await renderBar();
    expect(buttonLabels()).not.toContain('編集');
    expect(buttonLabels()).toContain('Markdown');

    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    stubApi({ user: LOGGED_IN_USER, ownershipStatus: 500 });
    await renderBar();
    expect(buttonLabels()).not.toContain('編集');
    expect(buttonLabels()).toContain('Markdown');
  });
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

  const ARCHIVE_TITLE = '画像を同梱した zip を保存';
  const MARKDOWN_TITLE = 'Markdown だけを保存 (画像は https の URL で参照)';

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
        url.startsWith('/api/assets/')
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
    '$name文書には、zip のボタンを出さず、.md の保存のボタンだけを出す。',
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
        return url.startsWith('/api/assets/')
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
    expect(getVisibleLabel(findButtonByTitle(ARCHIVE_TITLE))).toBe('zip 保存');
  });

  it('画像をすべて取得できなかった場合は、Markdown だけを保存したことを通知する。', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url.startsWith('/api/assets/')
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
    expect(message).toContain('Markdown だけを保存しました');
    expect(message).not.toContain('元のまま残しています');
    expect(message).not.toContain('見出し.md を保存しました');
  });

  it.each([
    {
      name: 'zip',
      title: ARCHIVE_TITLE,
      label: 'zip 保存',
      message: 'zip のダウンロードに失敗しました',
    },
    {
      name: '.md',
      title: MARKDOWN_TITLE,
      label: '.md 保存',
      message: 'Markdown のダウンロードに失敗しました',
    },
  ])(
    '$name の保存に失敗した場合は、失敗を通知し、ボタンを「保存完了」の表示にせず、再び押せるようにする。',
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
        if (url.startsWith('/api/assets/')) {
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

describe('DocumentActionBar 期限切れの後の猶予の表示', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    window.localStorage.clear();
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

  /** 指定の日数だけ現在から離れた有効期限で、部品を描画する。負の値は期限切れ。 */
  async function renderWithExpiryOffsetDays(days: number) {
    const expiresAt = new Date(Date.now() + days * 86400000).toISOString();
    await act(async () => {
      root.render(
        <DocumentActionBar
          documentId={DOCUMENT_ID}
          title="見出し"
          rawMarkdown="# 見出し"
          attachments={[]}
          expiresAt={expiresAt}
          createdAt="2026-12-01T00:00:00.000Z"
        />,
      );
    });
  }

  /** 猶予の表示の要素を返す。無ければ `undefined`。 */
  function findGraceNote() {
    return Array.from(container.querySelectorAll('span')).find((span) =>
      span.textContent?.startsWith('猶予期間中'),
    );
  }

  it('期限を過ぎて猶予の期間中なら、残りの日数と、期限の後の扱いの説明を出す。', async () => {
    await renderWithExpiryOffsetDays(-1.5);

    const note = findGraceNote();
    expect(note?.textContent).toBe('猶予期間中 (残り 5日)');
    expect(note?.getAttribute('title')).toContain('7 日間');
    expect(note?.getAttribute('title')).toContain('37 日後');
  });

  it('期限の前の文書には、猶予の表示を出さない。', async () => {
    await renderWithExpiryOffsetDays(3);

    expect(findGraceNote()).toBeUndefined();
  });

  it('猶予の終わりを過ぎた文書には、猶予の表示を出さない。', async () => {
    await renderWithExpiryOffsetDays(-10);

    expect(findGraceNote()).toBeUndefined();
  });
});

describe('DocumentActionBar の文書の整理', () => {
  let container: HTMLDivElement;
  let root: Root;

  const FOLDER = { id: 'folder-1', slug: 'notes', title: 'メモ' };
  const USER = {
    provider: 'github',
    providerUserId: 'gh-user-1',
    username: 'user',
    avatarUrl: null,
  };

  /**
   * `fetch` を差し替え、ログインの状態と所有者の照会の応答を決める。
   *
   * @param options.user - `/api/auth/me` が返すユーザー。`null` は未ログイン。
   * @param options.isOwner - 所有者の照会が返す値。
   */
  function stubApi(options: { user: object | null; isOwner?: boolean }) {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => {
        if (url.endsWith('/api/auth/me')) {
          return Response.json({ user: options.user });
        }
        if (url.endsWith('/ownership')) {
          return Response.json({ isOwner: options.isOwner ?? false });
        }
        return new Response(null, { status: 404 });
      }),
    );
  }

  /** 部品を描画する。 */
  async function renderBar(
    { folder }: { folder?: typeof FOLDER | null } = { folder: FOLDER },
  ) {
    await act(async () => {
      root.render(
        <DocumentActionBar
          documentId={DOCUMENT_ID}
          title="見出し"
          rawMarkdown="# 見出し"
          attachments={[]}
          expiresAt={null}
          createdAt="2026-12-01T00:00:00.000Z"
          folder={folder}
          tags={['メモ']}
        />,
      );
    });
  }

  /** 画面に出ているボタンの文言の一覧。 */
  function buttonLabels(): string[] {
    return Array.from(container.querySelectorAll('button')).map((button) =>
      getVisibleLabel(button),
    );
  }

  beforeEach(() => {
    window.localStorage.clear();
    fetchOwnedFolders.mockReset();
    fetchOwnedFolders.mockResolvedValue([]);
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

  it('編集用トークンを持つ場合は「整理」を出し、押すと整理のモーダルを開く。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    stubApi({ user: null });
    await renderBar();

    expect(buttonLabels()).toContain('整理');
    const button = Array.from(container.querySelectorAll('button')).find(
      (candidate) => getVisibleLabel(candidate) === '整理',
    );
    await act(async () => button!.click());

    // モーダルは、バーの `backdrop-filter` の影響を避けるため、`document.body` へ描画される。
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain('「見出し」を整理');
    expect(
      document.body.querySelector<HTMLInputElement>('#destination-tags-input')
        ?.value,
    ).toBe('メモ');
  });

  it('共同編集のトークンだけでは、「整理」を出さない。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { modifyToken: MODIFY_TOKEN });
    stubApi({ user: null });
    await renderBar();

    expect(buttonLabels()).not.toContain('整理');
  });

  it('トークンも権限も無い閲覧者には、「整理」を出さない。', async () => {
    stubApi({ user: null });
    await renderBar();

    expect(buttonLabels()).not.toContain('整理');
    expect(fetchOwnedFolders).not.toHaveBeenCalled();
  });

  it('ログイン中の所有者には、トークンが無くても「整理」を出す。', async () => {
    stubApi({ user: USER, isOwner: true });
    await renderBar();

    expect(buttonLabels()).toContain('整理');
    // 所有者として整理できるため、フォルダの管理者かは確かめない。
    expect(fetchOwnedFolders).not.toHaveBeenCalled();
  });

  it('所有者の照会が済むまで待ち、所有者には、自分のフォルダの取得をしない。', async () => {
    let answerOwnership!: (isOwner: boolean) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => {
        if (url.endsWith('/api/auth/me')) {
          return Response.json({ user: USER });
        }
        if (url.endsWith('/ownership')) {
          const isOwner = await new Promise<boolean>((resolve) => {
            answerOwnership = resolve;
          });
          return Response.json({ isOwner });
        }
        return new Response(null, { status: 404 });
      }),
    );
    await renderBar();
    expect(fetchOwnedFolders).not.toHaveBeenCalled();

    await act(async () => {
      answerOwnership(true);
    });

    expect(buttonLabels()).toContain('整理');
    expect(fetchOwnedFolders).not.toHaveBeenCalled();
  });

  it('タグが分からない文書では、「整理」を出さない。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    stubApi({ user: null });
    await act(async () => {
      root.render(
        <DocumentActionBar
          documentId={DOCUMENT_ID}
          title="見出し"
          rawMarkdown="# 見出し"
          attachments={[]}
          expiresAt={null}
          createdAt="2026-12-01T00:00:00.000Z"
          folder={FOLDER}
        />,
      );
    });

    expect(buttonLabels()).not.toContain('整理');
  });

  it('自分のフォルダの取得に失敗したときは、フォルダの管理者として扱わない。', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    stubApi({ user: USER, isOwner: false });
    fetchOwnedFolders.mockRejectedValue(new Error('失敗'));
    await renderBar();

    expect(fetchOwnedFolders).toHaveBeenCalledTimes(1);
    expect(buttonLabels()).not.toContain('整理');
  });

  it('所有者でなくても、所属先のフォルダの管理者には「整理」を出す。', async () => {
    stubApi({ user: USER, isOwner: false });
    fetchOwnedFolders.mockResolvedValue([{ id: 'folder-1' }]);
    await renderBar();

    expect(buttonLabels()).toContain('整理');
    expect(buttonLabels()).not.toContain('編集');
  });

  it('所有者でも所属先のフォルダの管理者でもないログイン中の閲覧者には、「整理」を出さない。', async () => {
    stubApi({ user: USER, isOwner: false });
    fetchOwnedFolders.mockResolvedValue([{ id: 'other-folder' }]);
    await renderBar();

    expect(fetchOwnedFolders).toHaveBeenCalledTimes(1);
    expect(buttonLabels()).not.toContain('整理');
  });

  it('所属先のフォルダが分からない文書では、フォルダの管理者かを確かめない。', async () => {
    stubApi({ user: USER, isOwner: false });
    await renderBar({});

    expect(fetchOwnedFolders).not.toHaveBeenCalled();
    expect(buttonLabels()).not.toContain('整理');
  });
});
