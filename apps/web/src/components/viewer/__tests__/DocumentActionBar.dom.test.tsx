// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { DocumentActionBar } from '../DocumentActionBar';
import { saveDocumentTokens } from '../../../lib/storage';
import { APP_ELEMENT_ID_PREFIX } from '../../../lib/viewer/elementIds';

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
          rawMarkdown="# 見出し"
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
  });
});
