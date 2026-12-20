// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { DocumentActionBar } from '../DocumentActionBar';
import { saveDocumentTokens } from '../../../lib/storage';

// モーダルの読み込みを終わらせず、読み込み中の表示を確かめる。
vi.mock(
  '../../documentActions/DocumentDeleteModal',
  () => new Promise<never>(() => {}),
);
vi.mock(
  '../../documentActions/DocumentRenewModal',
  () => new Promise<never>(() => {}),
);
vi.mock(
  '../../documentActions/DocumentOrganizeModal',
  () => new Promise<never>(() => {}),
);
vi.mock('../../../lib/api/folderAdmin', () => ({
  fetchOwnedFolders: async () => [],
}));

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const DOCUMENT_ID = 'doc123456789';
const EDIT_TOKEN = `pt_edt_${'x'.repeat(43)}`;

/**
 * ボタンの中で、見えている文言を取り出す。
 *
 * @param element - 対象のボタン。
 * @returns 見えている文言。
 */
function getVisibleLabel(element: Element): string {
  return Array.from(element.querySelectorAll('span'))
    .filter((span) => span.children.length === 0 && !span.closest('.invisible'))
    .map((span) => span.textContent ?? '')
    .join('');
}

describe('DocumentActionBar のモーダルの遅延読み込み', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    window.localStorage.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => {
        if (url.endsWith('/api/auth/me')) return Response.json({ user: null });
        if (url.endsWith('/ownership')) {
          return Response.json({ isOwner: false });
        }
        return new Response(null, { status: 404 });
      }),
    );
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    window.localStorage.clear();
    vi.unstubAllGlobals();
  });

  it.each(['整理', '延長', '削除'])(
    '「%s」のモーダルの読み込みが終わるまでは、読み込み中を role="status" で示し、ダイアログは出さないことに成功。',
    async (label) => {
      saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
      await act(async () => {
        root.render(
          <DocumentActionBar
            documentId={DOCUMENT_ID}
            title="見出し"
            rawMarkdown="# 見出し"
            attachments={[]}
            expiresAt={null}
            createdAt="2026-11-01T00:00:00.000Z"
            folder={{ id: 'folder-1', slug: 'notes', title: 'メモ' }}
            tags={['メモ']}
          />,
        );
      });
      const button = Array.from(container.querySelectorAll('button')).find(
        (candidate) => getVisibleLabel(candidate) === label,
      );
      expect(button).toBeDefined();

      await act(async () => button?.click());

      const loading = Array.from(
        document.body.querySelectorAll('[role="status"]'),
      ).find((el) => el.textContent === '操作の画面を読み込んでいます。');
      expect(loading).toBeDefined();
      expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    },
  );
});
