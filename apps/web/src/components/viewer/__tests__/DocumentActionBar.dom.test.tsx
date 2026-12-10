// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { DocumentActionBar } from '../DocumentActionBar';
import { saveDocumentTokens } from '../../../lib/storage';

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

  it('未ログインで「アカウント保存」を押すと、ログインのモーダルの外側の要素が不透明度のフェードで現れる。', async () => {
    await renderWithTokens({ editToken: EDIT_TOKEN });

    const claimButton = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.includes('アカウント保存'),
    );
    expect(claimButton).toBeDefined();
    await act(async () => {
      claimButton?.click();
    });

    const heading = Array.from(container.querySelectorAll('h3')).find(
      (element) => element.textContent?.includes('アカウントに保存'),
    );
    expect(heading).toBeDefined();
    // 画面全体を覆う外側の要素は、見出しの祖先で唯一 `fixed` を持つ。
    const overlay = heading?.closest('.fixed');
    expect(overlay).not.toBeNull();
    expect(overlay?.classList.contains('animate-fade-in')).toBe(true);
  });
});
