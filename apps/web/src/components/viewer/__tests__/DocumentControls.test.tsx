// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { DocumentResponse } from '@patto-md/shared';
import { DocumentControls, toDocumentControlsProps } from '../DocumentControls';
import { saveDocumentTokens } from '../../../lib/storage';

vi.mock('../../../lib/api/folderAdmin', () => ({
  fetchOwnedFolders: vi.fn(async () => []),
}));
vi.mock('../../../lib/api/revisions', () => ({
  fetchRevisionList: vi.fn(async () => ({ enabled: false, items: [] })),
  fetchRevision: vi.fn(),
  updateRevisionSettings: vi.fn(),
}));

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** テスト用の文書の ID。 */
const DOCUMENT_ID = 'doc123456789';

describe('文書ページの操作の行とタブの権限の確認', () => {
  let controlsContainer: HTMLDivElement;
  let body: HTMLDivElement;
  let controlsRoot: Root;
  let fetchMock: ReturnType<typeof vi.fn>;

  /** 呼ばれた URL のうち、指定の文字列を含むものの数。 */
  function countRequests(part: string): number {
    return fetchMock.mock.calls.filter(([url]) => String(url).includes(part))
      .length;
  }

  /**
   * `fetch` の応答を決める。
   *
   * @param responses - ログイン状態 (`me`) と所有者の照会 (`ownership`) の応答。
   */
  function stubApi(responses: { me: Response; ownership?: Response }): void {
    fetchMock = vi.fn(async (url: unknown) => {
      if (String(url).includes('/api/auth/me')) {
        return responses.me.clone();
      }
      if (String(url).includes('/ownership') && responses.ownership) {
        return responses.ownership.clone();
      }
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);
  }

  /** ログイン中のユーザーを返す応答。 */
  const loggedInResponse = (): Response =>
    new Response(
      JSON.stringify({ user: { id: 'user-1', username: 'owner' } }),
      { status: 200 },
    );

  /** 文書のページと同じく、操作の行とタブをまとめた部品を描画する。 */
  async function renderControls(): Promise<void> {
    await act(async () => {
      controlsRoot.render(
        <DocumentControls
          documentId={DOCUMENT_ID}
          title="見出し"
          rawMarkdown="# 見出し"
          attachments={[]}
          expiresAt={null}
          createdAt="2026-12-01T00:00:00.000Z"
          initialRevisionsEnabled={false}
        />,
      );
    });
    // 要求の連鎖 (ログイン状態の後に所有者の照会) が終わるまで待つ。
    for (let i = 0; i < 5; i++) {
      await act(async () => {
        await Promise.resolve();
      });
    }
  }

  /** 変更履歴のタブが出ているか。履歴を保存していない文書では、編集の権限を持つ人にだけ出る。 */
  const hasHistoryTab = (): boolean =>
    Array.from(controlsContainer.querySelectorAll('[role="tab"]')).some((tab) =>
      tab.textContent?.includes('変更履歴'),
    );

  /** 操作の部品に、指定の権限のバッジが出ているか。 */
  const hasBadge = (label: string): boolean =>
    Array.from(controlsContainer.querySelectorAll('span')).some(
      (span) => span.textContent === label,
    );

  beforeEach(() => {
    window.localStorage.clear();

    body = document.createElement('div');
    body.id = 'document-body';
    document.body.appendChild(body);
    controlsContainer = document.createElement('div');
    document.body.append(controlsContainer);
    controlsRoot = createRoot(controlsContainer);
  });

  afterEach(async () => {
    await act(async () => {
      controlsRoot.unmount();
    });
    controlsContainer.remove();
    body.remove();
    window.localStorage.clear();
    vi.unstubAllGlobals();
  });

  it('トークンを持たないログイン中の所有者でも、ログイン状態と所有者の照会を、それぞれ 1 回だけ送り、操作の行とタブの両方が所有者として動く。', async () => {
    stubApi({
      me: loggedInResponse(),
      ownership: new Response(JSON.stringify({ isOwner: true }), {
        status: 200,
      }),
    });

    await renderControls();

    expect(countRequests('/api/auth/me')).toBe(1);
    expect(countRequests('/ownership')).toBe(1);
    expect(hasBadge('あなたが所有')).toBe(true);
    expect(hasHistoryTab()).toBe(true);
  });

  it('未ログインの閲覧者では、ログイン状態を 1 回だけ送り、所有者の照会は送らない。', async () => {
    stubApi({ me: new Response(null, { status: 401 }) });

    await renderControls();

    expect(countRequests('/api/auth/me')).toBe(1);
    expect(countRequests('/ownership')).toBe(0);
    expect(hasBadge('あなたが所有')).toBe(false);
    expect(hasHistoryTab()).toBe(false);
  });

  it('ログインしているが所有者でない閲覧者には、操作の行とタブのどちらにも権限を与えない。', async () => {
    stubApi({
      me: loggedInResponse(),
      ownership: new Response(JSON.stringify({ isOwner: false }), {
        status: 200,
      }),
    });

    await renderControls();

    expect(countRequests('/api/auth/me')).toBe(1);
    expect(countRequests('/ownership')).toBe(1);
    expect(hasBadge('あなたが所有')).toBe(false);
    expect(hasHistoryTab()).toBe(false);
  });

  it('ログイン状態の取得に失敗したときは、1 回だけ送り、操作の行とタブのどちらにも権限を与えない。', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    stubApi({ me: new Response(null, { status: 500 }) });

    await renderControls();

    expect(countRequests('/api/auth/me')).toBe(1);
    expect(countRequests('/ownership')).toBe(0);
    expect(hasBadge('あなたが所有')).toBe(false);
    expect(hasHistoryTab()).toBe(false);
  });

  it('編集トークンを持つ端末では、変更履歴のタブは通信せず、操作の部品だけがログイン状態を 1 回確かめる。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: `pt_edt_${'x'.repeat(43)}` });
    stubApi({ me: new Response(null, { status: 401 }) });

    await renderControls();

    expect(countRequests('/api/auth/me')).toBe(1);
    expect(countRequests('/ownership')).toBe(0);
    expect(hasBadge('あなたが作成')).toBe(true);
    expect(hasHistoryTab()).toBe(true);
  });
});

describe('閲覧画面の操作の部品に渡す値の組み立て', () => {
  /** 任意の項目まで埋めた文書の応答。 */
  const document = {
    id: DOCUMENT_ID,
    title: '見出し',
    content: '# 見出し',
    visibility: 'unlisted',
    ownerUserId: 'user-1',
    ownerProvider: 'github',
    expiresAt: '2026-12-31T00:00:00.000Z',
    createdAt: '2026-12-01T00:00:00.000Z',
    folder: { id: 'folder-1', slug: 'notes', title: 'ノート' },
    tags: ['memo'],
    attachments: [
      {
        fileName: 'a.png',
        r2Key: 'permanent/uploads/a.png',
        mimeType: 'image/png',
        fileSize: 10,
      },
    ],
  } as unknown as DocumentResponse;

  it('文書の項目を引き継ぎ、添付は zip の作成に使う項目に絞る。', () => {
    expect(
      toDocumentControlsProps({ ...document, revisionsEnabled: true }),
    ).toStrictEqual({
      documentId: DOCUMENT_ID,
      title: '見出し',
      rawMarkdown: '# 見出し',
      attachments: [
        {
          fileName: 'a.png',
          r2Key: 'permanent/uploads/a.png',
          mimeType: 'image/png',
        },
      ],
      expiresAt: '2026-12-31T00:00:00.000Z',
      createdAt: '2026-12-01T00:00:00.000Z',
      visibility: 'unlisted',
      ownerUserId: 'user-1',
      ownerProvider: 'github',
      folder: { id: 'folder-1', slug: 'notes', title: 'ノート' },
      tags: ['memo'],
      initialRevisionsEnabled: true,
    });
  });

  it('履歴の保存の設定が無い文書は、無効として扱う。', () => {
    expect(toDocumentControlsProps(document).initialRevisionsEnabled).toBe(
      false,
    );
  });
});
