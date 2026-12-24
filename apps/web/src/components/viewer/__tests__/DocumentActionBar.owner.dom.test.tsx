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
import { saveDocumentTokens } from '../../../lib/storage';
import {
  DOCUMENT_ID,
  EDIT_TOKEN,
  MODIFY_TOKEN,
  clickOperation,
  collectOperationLabels,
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

  it('ログイン中で、API が所有者と答えた場合は、「あなたが所有」と「編集」のボタンを出す。', async () => {
    stubApi({ user: LOGGED_IN_USER, isOwner: true });

    await renderBar();

    expect(await collectOperationLabels(container)).toContain('編集');
    // 管理用のトークンを持たないため、作成者 (トークンの保持者) とは区別する。
    expect(container.textContent).toContain('あなたが所有');
    expect(container.textContent).not.toContain('あなたが作成');
    expect(requestedUrls.some((url) => url.endsWith('/ownership'))).toBe(true);
  });

  it('トークンが要る操作 (管理URL) は、トークンの無い所有者には出さない。延長と削除は、セッションで認可されるため出す。', async () => {
    stubApi({ user: LOGGED_IN_USER, isOwner: true });

    await renderBar();

    const labels = await collectOperationLabels(container);
    expect(labels).not.toContain('管理用URLをコピー');
    expect(labels).toContain('延長');
    expect(labels).toContain('削除');
  });

  it('編集の権限がある場合は、同時編集の画面へのリンクを出す。権限が無ければ出さない。', async () => {
    stubApi({ user: LOGGED_IN_USER, isOwner: true });
    await renderBar();
    await openMenu(container, 'その他の操作');
    const link = container.querySelector(`a[href="/p/${DOCUMENT_ID}/collab"]`);
    expect(link?.textContent).toBe('同時編集');

    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    stubApi({ user: LOGGED_IN_USER, isOwner: false });
    await renderBar();
    await openMenu(container, 'その他の操作');

    expect(
      container.querySelector(`a[href="/p/${DOCUMENT_ID}/collab"]`),
    ).toBeNull();
  });

  it('API が所有者でないと答えた場合は、編集のボタンを出さない。', async () => {
    stubApi({ user: LOGGED_IN_USER, isOwner: false });

    await renderBar();

    expect(await collectOperationLabels(container)).not.toContain('編集');
    expect(container.textContent).not.toContain('あなたが所有');
  });

  it('未ログインの場合は、所有者を照会しない。', async () => {
    stubApi({ user: null });

    await renderBar();

    expect(requestedUrls.some((url) => url.endsWith('/ownership'))).toBe(false);
    expect(await collectOperationLabels(container)).not.toContain('編集');
  });

  it('トークンを保持している場合は、所有者を照会しない。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { modifyToken: MODIFY_TOKEN });
    stubApi({ user: LOGGED_IN_USER, isOwner: true });

    await renderBar();

    expect(requestedUrls.some((url) => url.endsWith('/ownership'))).toBe(false);
    expect(container.textContent).toContain('編集権限あり');
  });

  it('ログイン状態の取得や所有者の照会が失敗しても、編集のボタンを出さず、画面は壊れない。', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    stubApi({ user: null, authStatus: 503 });
    await renderBar();
    expect(await collectOperationLabels(container)).not.toContain('編集');
    expect(await collectOperationLabels(container)).toContain(
      'Markdownをコピー',
    );

    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    stubApi({ user: LOGGED_IN_USER, ownershipStatus: 500 });
    await renderBar();
    expect(await collectOperationLabels(container)).not.toContain('編集');
    expect(await collectOperationLabels(container)).toContain(
      'Markdownをコピー',
    );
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

    expect(await collectOperationLabels(container)).toContain('整理');
    await clickOperation(container, '整理');

    // モーダルは、バーの重なりの順の影響を避けるため、`document.body` へ描画される。
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain('「見出し」を整理');
    expect(
      document.body.querySelector<HTMLInputElement>('#destination-tags-input')
        ?.value,
    ).toBe('メモ');
  });

  it('整理のモーダルを閉じると、モーダルが消える。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    stubApi({ user: null });
    await renderBar();
    await clickOperation(container, '整理');

    const cancel = Array.from(
      document.body.querySelectorAll<HTMLButtonElement>(
        '[role="dialog"] button',
      ),
    ).find((candidate) => candidate.textContent === 'キャンセル');
    await act(async () => cancel!.click());

    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });

  it('URL の `#edit_token` を取り込んでから権限を決め、「整理」を出す。', async () => {
    window.history.replaceState(null, '', `#edit_token=${EDIT_TOKEN}`);
    stubApi({ user: null });

    await renderBar();

    expect(await collectOperationLabels(container)).toContain('整理');
    expect(window.location.hash).toBe('');
  });

  it('共同編集のトークンだけでは、「整理」を出さない。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { modifyToken: MODIFY_TOKEN });
    stubApi({ user: null });
    await renderBar();

    expect(await collectOperationLabels(container)).not.toContain('整理');
  });

  it('トークンも権限も無い閲覧者には、「整理」を出さない。', async () => {
    stubApi({ user: null });
    await renderBar();

    expect(await collectOperationLabels(container)).not.toContain('整理');
    expect(fetchOwnedFolders).not.toHaveBeenCalled();
  });

  it('ログイン中の所有者には、トークンが無くても「整理」を出す。', async () => {
    stubApi({ user: USER, isOwner: true });
    await renderBar();

    expect(await collectOperationLabels(container)).toContain('整理');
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

    expect(await collectOperationLabels(container)).toContain('整理');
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

    expect(await collectOperationLabels(container)).not.toContain('整理');
  });

  it('自分のフォルダの取得に失敗したときは、フォルダの管理者として扱わない。', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    stubApi({ user: USER, isOwner: false });
    fetchOwnedFolders.mockRejectedValue(new Error('失敗'));
    await renderBar();

    expect(fetchOwnedFolders).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      'フォルダの管理者かの確認に失敗。',
      expect.any(Error),
    );
    expect(await collectOperationLabels(container)).not.toContain('整理');
  });

  it('所有者でなくても、所属先のフォルダの管理者には「整理」を出す。', async () => {
    stubApi({ user: USER, isOwner: false });
    fetchOwnedFolders.mockResolvedValue([{ id: 'folder-1' }]);
    await renderBar();

    expect(await collectOperationLabels(container)).toContain('整理');
    expect(await collectOperationLabels(container)).not.toContain('編集');
  });

  it('所属先のフォルダが変わったら、前のフォルダの管理者の判定を持ち越さない。', async () => {
    stubApi({ user: USER, isOwner: false });
    fetchOwnedFolders.mockResolvedValue([{ id: 'folder-1' }]);
    await renderBar();
    expect(await collectOperationLabels(container)).toContain('整理');

    // 次の確認が終わらない間。
    fetchOwnedFolders.mockReturnValue(new Promise(() => {}));
    await renderBar({ folder: { ...FOLDER, id: 'folder-2' } });
    expect(await collectOperationLabels(container)).not.toContain('整理');

    // 元のフォルダに戻っても、確認が終わるまでは管理者として扱わない。
    await renderBar();
    expect(await collectOperationLabels(container)).not.toContain('整理');
  });

  it('所有者でも所属先のフォルダの管理者でもないログイン中の閲覧者には、「整理」を出さない。', async () => {
    stubApi({ user: USER, isOwner: false });
    fetchOwnedFolders.mockResolvedValue([{ id: 'other-folder' }]);
    await renderBar();

    expect(fetchOwnedFolders).toHaveBeenCalledTimes(1);
    expect(await collectOperationLabels(container)).not.toContain('整理');
  });

  it('所属先のフォルダが分からない文書では、フォルダの管理者かを確かめない。', async () => {
    stubApi({ user: USER, isOwner: false });
    await renderBar({});

    expect(fetchOwnedFolders).not.toHaveBeenCalled();
    expect(await collectOperationLabels(container)).not.toContain('整理');
  });
});
