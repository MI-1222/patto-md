// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type {
  FolderCreateResponse,
  FolderDetailResponse,
  FolderListItem,
} from '@patto-md/shared';
import {
  usePublishDestination,
  type PublishDestinationOptions,
  type PublishDestinationState,
} from '../usePublishDestination';

const fetchOwnedFolders = vi.fn();
const fetchFolder = vi.fn();

vi.mock('../../../lib/api/folderAdmin', () => ({
  fetchOwnedFolders: (...args: unknown[]) => fetchOwnedFolders(...args),
}));

vi.mock('../../../lib/api/client', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('../../../lib/api/client')>();
  return {
    ...original,
    fetchFolder: (...args: unknown[]) => fetchFolder(...args),
  };
});

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** 自分のフォルダの一覧の 1 件を作る。 */
function ownedItem(id: string, slug: string, title: string): FolderListItem {
  return {
    id,
    slug,
    title,
    description: null,
    parentId: null,
    depth: 0,
    visibility: 'public',
    effectiveVisibility: 'public',
    acceptSubmissions: false,
    documentCount: 0,
    createdAt: '2026-12-01T00:00:00.000Z',
  };
}

/** フォルダの取得の応答を作る。 */
function detail(
  id: string,
  slug: string,
  acceptSubmissions: boolean,
): { data: FolderDetailResponse; cacheControl: null } {
  return {
    data: {
      id,
      slug,
      title: `フォルダ ${slug}`,
      acceptSubmissions,
    } as FolderDetailResponse,
    cacheControl: null,
  };
}

describe('usePublishDestination 投稿先の状態', () => {
  let container: HTMLDivElement;
  let root: Root;
  let state: PublishDestinationState;

  /** フックを呼び、最新の状態を覚える。 */
  function Probe({
    isSignedIn,
    options,
  }: {
    isSignedIn: boolean | null;
    options?: PublishDestinationOptions;
  }) {
    state = usePublishDestination(isSignedIn, undefined, options);
    return null;
  }

  /** 描画し、非同期の取得が落ち着くまで待つ。 */
  async function render(
    isSignedIn: boolean | null,
    options?: PublishDestinationOptions,
  ) {
    await act(async () => {
      root.render(<Probe isSignedIn={isSignedIn} options={options} />);
    });
  }

  beforeEach(() => {
    fetchOwnedFolders.mockReset();
    fetchFolder.mockReset();
    window.history.replaceState({}, '', '/');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('ログイン中は、自分のフォルダを取得して選択肢にする。', async () => {
    fetchOwnedFolders.mockResolvedValue([
      ownedItem('f2', 'second', 'に'),
      ownedItem('f1', 'first', 'い'),
    ]);

    await render(true);

    expect(state.ownedStatus).toBe('loaded');
    expect(state.ownedFolders.map((folder) => folder.id)).toEqual(['f1', 'f2']);
    expect(state.folderId).toBeUndefined();
  });

  it('未ログインでは、自分のフォルダを取得しない。', async () => {
    await render(false);

    expect(fetchOwnedFolders).not.toHaveBeenCalled();
    expect(state.ownedFolders).toEqual([]);
  });

  it('ログアウトしたら、取得した自分のフォルダを捨てる。', async () => {
    fetchOwnedFolders.mockResolvedValue([ownedItem('f1', 'first', 'い')]);
    await render(true);
    expect(state.ownedFolders).toHaveLength(1);

    await render(false);

    expect(state.ownedStatus).toBe('idle');
    expect(state.ownedFolders).toEqual([]);
  });

  it('自分のフォルダの取得に失敗したら、状態を error にして空にする。', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    fetchOwnedFolders.mockRejectedValue(new Error('失敗'));

    await render(true);

    expect(state.ownedStatus).toBe('error');
    expect(state.ownedFolders).toEqual([]);
  });

  it('URL の folder が自分のフォルダなら、取得せずに選ぶ。', async () => {
    window.history.replaceState({}, '', '/?folder=First');
    fetchOwnedFolders.mockResolvedValue([ownedItem('f1', 'first', 'い')]);

    await render(true);

    expect(fetchFolder).not.toHaveBeenCalled();
    expect(state.selectedFolderId).toBe('f1');
    expect(state.folderId).toBe('f1');
    expect(state.referenceError).toBeNull();
  });

  it('URL の folder が投稿を受け付けるフォルダなら、投稿先に加えて選ぶ。', async () => {
    window.history.replaceState({}, '', '/?folder=team-notes');
    fetchFolder.mockResolvedValue(detail('team-id', 'team-notes', true));

    await render(false);

    expect(fetchFolder).toHaveBeenCalledWith(
      expect.objectContaining({ slug: 'team-notes' }),
    );
    expect(state.selectedFolder).toMatchObject({
      id: 'team-id',
      isOwned: false,
      acceptSubmissions: true,
    });
    expect(state.folderId).toBe('team-id');
  });

  it('ログインの確認が済むまで、URL の folder を解決しない。', async () => {
    window.history.replaceState({}, '', '/?folder=team-notes');
    fetchFolder.mockResolvedValue(detail('team-id', 'team-notes', true));

    await render(null);
    expect(fetchFolder).not.toHaveBeenCalled();

    await render(false);
    expect(fetchFolder).toHaveBeenCalledTimes(1);
  });

  it('自分のフォルダの読み込みが済むまで、URL の folder を解決しない。', async () => {
    window.history.replaceState({}, '', '/?folder=first');
    let resolveOwned: (items: FolderListItem[]) => void = () => {};
    fetchOwnedFolders.mockReturnValue(
      new Promise<FolderListItem[]>((resolve) => {
        resolveOwned = resolve;
      }),
    );

    await render(true);
    expect(state.ownedStatus).toBe('loading');
    expect(state.selectedFolderId).toBe('');
    expect(fetchFolder).not.toHaveBeenCalled();

    await act(async () => {
      resolveOwned([ownedItem('f1', 'first', 'い')]);
    });
    expect(state.selectedFolderId).toBe('f1');
    expect(fetchFolder).not.toHaveBeenCalled();
  });

  it('投稿を受け付けていないフォルダは、選ばずに理由を示す。', async () => {
    window.history.replaceState({}, '', '/?folder=closed');
    fetchFolder.mockResolvedValue(detail('closed-id', 'closed', false));

    await render(false);

    expect(state.selectedFolderId).toBe('');
    expect(state.extraFolder).toBeNull();
    expect(state.referenceError?.message).toContain('投稿を受け付けていません');
  });

  it('パスコード保護のフォルダは、フォルダのページを開く案内を付ける。', async () => {
    const { ProtectedFolderError } = await import('../../../lib/api/client');
    window.history.replaceState({}, '', '/?folder=secret');
    fetchFolder.mockRejectedValue(
      new ProtectedFolderError({
        id: 'secret-id',
        slug: 'secret',
        title: '秘密',
        isProtected: true,
      }),
    );

    await render(false);

    expect(state.selectedFolderId).toBe('');
    expect(state.referenceError?.unlockSlug).toBe('secret');
    expect(state.referenceError?.message).toContain('「秘密」');
  });

  it('存在しないフォルダは、見つからない旨を示す。', async () => {
    const { ApiError } = await import('../../../lib/api/client');
    window.history.replaceState({}, '', '/?folder=missing');
    fetchFolder.mockRejectedValue(new ApiError('見つかりません', 404));

    await render(false);

    expect(state.referenceError?.message).toBe('フォルダが見つかりません。');
  });

  it('形式の合わない folder の指定は、通信せずに、選び直すよう案内する。', async () => {
    window.history.replaceState({}, '', '/?folder=a%20b');

    await render(false);

    expect(fetchFolder).not.toHaveBeenCalled();
    expect(state.referenceError?.message).toContain('正しくありません');
    expect(state.folderId).toBeUndefined();
  });

  it('入力欄の URL から、投稿先を加えて選び、入力欄を空にする。', async () => {
    fetchFolder.mockResolvedValue(detail('team-id', 'team-notes', true));
    await render(false);

    act(() => state.setReferenceInput('https://patto.example/f/Team-Notes'));
    await act(async () => {
      await state.addReference();
    });

    expect(fetchFolder).toHaveBeenCalledWith(
      expect.objectContaining({ slug: 'team-notes' }),
    );
    expect(state.folderId).toBe('team-id');
    expect(state.referenceInput).toBe('');
  });

  it('入力欄が形式に合わないときは、通信せずに案内する。', async () => {
    await render(false);

    act(() => state.setReferenceInput('https://patto.example/p/abc'));
    await act(async () => {
      await state.addReference();
    });

    expect(fetchFolder).not.toHaveBeenCalled();
    expect(state.referenceError?.message).toContain('フォルダのURL');
  });

  it('入力欄を書き換えると、直前の誤りの表示を消す。', async () => {
    fetchFolder.mockResolvedValue(detail('closed-id', 'closed', false));
    await render(false);
    act(() => state.setReferenceInput('closed'));
    await act(async () => {
      await state.addReference();
    });
    expect(state.referenceError).not.toBeNull();

    act(() => state.setReferenceInput('closed2'));

    expect(state.referenceError).toBeNull();
  });

  it('タグの入力が誤りの間は、公開できない状態にする。', async () => {
    await render(false);
    expect(state.isValid).toBe(true);

    act(() => state.setTagsText('設計 -古い'));
    expect(state.isValid).toBe(false);
    expect(state.tags).toEqual(['設計']);

    act(() => state.setTagsText('設計 運用'));
    expect(state.isValid).toBe(true);
    expect(state.tags).toEqual(['設計', '運用']);
  });

  /** フォルダの作成の応答を作る。 */
  function createdFolder(
    id: string,
    title: string,
    parentId: string | null = null,
  ): FolderCreateResponse {
    return {
      ...ownedItem(id, `slug-${id}`, title),
      parentId,
      depth: parentId ? 1 : 0,
      isProtected: false,
      tagLimit: null,
      ownerUserId: '1',
      ownerProvider: 'github',
      aliases: [],
      updatedAt: '2026-12-01T00:00:00.000Z',
      url: `/f/slug-${id}`,
      editToken: 'x'.repeat(43),
    };
  }

  it('作成したフォルダを、取り直さずに選択肢へ加えて選ぶ。', async () => {
    fetchOwnedFolders.mockResolvedValue([ownedItem('f1', 'first', 'い')]);
    await render(true);

    act(() => state.addCreatedFolder(createdFolder('n1', '新しい', 'f1')));

    expect(fetchOwnedFolders).toHaveBeenCalledTimes(1);
    expect(state.ownedFolders.map((folder) => folder.label)).toEqual([
      'い',
      'い / 新しい',
    ]);
    expect(state.selectedFolderId).toBe('n1');
    expect(state.folderId).toBe('n1');
    expect(state.isValid).toBe(true);
  });

  it('自分のフォルダの取得の途中に作ったフォルダも、取得の結果で消さない。', async () => {
    let resolveFolders: (items: FolderListItem[]) => void = () => {};
    fetchOwnedFolders.mockReturnValue(
      new Promise<FolderListItem[]>((resolve) => {
        resolveFolders = resolve;
      }),
    );
    await render(true);
    expect(state.ownedStatus).toBe('loading');

    act(() => state.addCreatedFolder(createdFolder('n1', '新しい')));
    await act(async () => {
      resolveFolders([ownedItem('f1', 'first', 'い')]);
    });

    expect(state.ownedFolders.map((folder) => folder.id)).toEqual(['f1', 'n1']);
    expect(state.folderId).toBe('n1');
  });

  it('ログアウトしたら、作成したフォルダも選択肢から外す。', async () => {
    fetchOwnedFolders.mockResolvedValue([]);
    await render(true);
    act(() => state.addCreatedFolder(createdFolder('n1', '新しい')));
    expect(state.ownedFolders).toHaveLength(1);

    await render(false);

    expect(state.ownedFolders).toEqual([]);
    expect(state.folderId).toBeUndefined();
  });

  it('自分のフォルダの取得に失敗しても、作成したフォルダは選択肢に残し、失敗を警告する。', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    fetchOwnedFolders.mockRejectedValue(new Error('失敗'));
    await render(true);

    act(() => state.addCreatedFolder(createdFolder('n1', '新しい')));

    expect(state.ownedStatus).toBe('error');
    expect(state.ownedFolders.map((folder) => folder.id)).toEqual(['n1']);
    expect(warn).toHaveBeenCalledWith(
      '自分のフォルダの取得に失敗。',
      expect.any(Error),
    );
    warn.mockRestore();
  });

  it('選んだフォルダを外すと、folderId が空になる。', async () => {
    fetchOwnedFolders.mockResolvedValue([ownedItem('f1', 'first', 'い')]);
    await render(true);
    act(() => state.selectFolder('f1'));
    expect(state.folderId).toBe('f1');

    act(() => state.selectFolder(''));

    expect(state.folderId).toBeUndefined();
  });

  describe('設定 (options)', () => {
    it('readQuery が偽なら、URL の folder を読まない。', async () => {
      window.history.replaceState({}, '', '/?folder=team-notes');

      await render(false, { readQuery: false });

      expect(fetchFolder).not.toHaveBeenCalled();
      expect(state.selectedFolderId).toBe('');
    });

    it('最初の選択とタグの文字列を、設定どおりに始める。', async () => {
      await render(false, {
        readQuery: false,
        initialFolderId: 'cur',
        initialTagsText: '設計 運用',
      });

      expect(state.selectedFolderId).toBe('cur');
      expect(state.tags).toEqual(['設計', '運用']);
    });

    it('選択肢に無い値 (「今のまま」の印) を選んでも、フォルダは選ばれない。', async () => {
      await render(false, { readQuery: false, initialFolderId: '__keep__' });

      expect(state.selectedFolderId).toBe('__keep__');
      expect(state.selectedFolder).toBeNull();
      expect(state.folderId).toBeUndefined();
    });
  });

  describe('確認の途中と失敗の扱い', () => {
    /** 外から解決できる Promise を作る。 */
    function deferred<T>() {
      let resolve!: (value: T) => void;
      const promise = new Promise<T>((done) => {
        resolve = done;
      });
      return { promise, resolve };
    }

    it('フォルダの確認中は、公開できない状態にし、確認中であることを示す。', async () => {
      const pending = deferred<ReturnType<typeof detail>>();
      fetchFolder.mockReturnValue(pending.promise);
      await render(false);
      act(() => state.setReferenceInput('team-notes'));

      let task: Promise<void> | undefined;
      act(() => {
        task = state.addReference();
      });
      expect(state.isPending).toBe(true);
      expect(state.isValid).toBe(false);

      await act(async () => {
        pending.resolve(detail('team-id', 'team-notes', true));
        await task;
      });
      expect(state.isPending).toBe(false);
      expect(state.isValid).toBe(true);
    });

    it('確認の途中でフォルダを選び直したら、遅れて届いた結果で上書きしない。', async () => {
      fetchOwnedFolders.mockResolvedValue([ownedItem('f1', 'first', 'い')]);
      const pending = deferred<ReturnType<typeof detail>>();
      fetchFolder.mockReturnValue(pending.promise);
      await render(true);
      act(() => state.setReferenceInput('team-notes'));
      let task: Promise<void> | undefined;
      act(() => {
        task = state.addReference();
      });

      act(() => state.selectFolder('f1'));
      expect(state.isPending).toBe(false);
      await act(async () => {
        pending.resolve(detail('team-id', 'team-notes', true));
        await task;
      });

      expect(state.folderId).toBe('f1');
      expect(state.extraFolder).toBeNull();
    });

    it('確認中に重ねて指定しても、2 件目の確認を始めない。', async () => {
      const pending = deferred<ReturnType<typeof detail>>();
      fetchFolder.mockReturnValue(pending.promise);
      await render(false);
      act(() => state.setReferenceInput('team-notes'));
      let task: Promise<void> | undefined;
      act(() => {
        task = state.addReference();
      });

      await act(async () => {
        await state.addReference();
      });
      expect(fetchFolder).toHaveBeenCalledTimes(1);

      await act(async () => {
        pending.resolve(detail('team-id', 'team-notes', true));
        await task;
      });
    });

    it('URL の folder の解決を待つ間は、公開できない状態にする。', async () => {
      window.history.replaceState({}, '', '/?folder=team-notes');
      const owned = deferred<FolderListItem[]>();
      fetchOwnedFolders.mockReturnValue(owned.promise);
      await render(true);

      expect(state.isPending).toBe(true);
      expect(state.isValid).toBe(false);

      fetchFolder.mockResolvedValue(detail('team-id', 'team-notes', true));
      await act(async () => {
        owned.resolve([]);
      });
      expect(state.isPending).toBe(false);
      expect(state.folderId).toBe('team-id');
    });

    it('指定に失敗したら、入力欄の文字列を残す。', async () => {
      fetchFolder.mockResolvedValue(detail('closed-id', 'closed', false));
      await render(false);
      act(() => state.setReferenceInput('https://patto.example/f/closed'));

      await act(async () => {
        await state.addReference();
      });

      expect(state.referenceError).not.toBeNull();
      expect(state.referenceInput).toBe('https://patto.example/f/closed');
    });

    it('自分のフォルダの一覧が取得できなかったときは、受付なしでも拒否せず API の判断に任せる。', async () => {
      fetchOwnedFolders.mockRejectedValue(new Error('失敗'));
      fetchFolder.mockResolvedValue(detail('mine-id', 'mine', false));
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      await render(true);
      expect(state.ownedStatus).toBe('error');
      act(() => state.setReferenceInput('mine'));

      await act(async () => {
        await state.addReference();
      });

      expect(state.referenceError).toBeNull();
      expect(state.folderId).toBe('mine-id');
    });

    it('一覧が読み込めていて自分のものでないフォルダは、受付なしなら拒否する。', async () => {
      fetchOwnedFolders.mockResolvedValue([]);
      fetchFolder.mockResolvedValue(detail('other-id', 'other', false));
      await render(true);
      act(() => state.setReferenceInput('other'));

      await act(async () => {
        await state.addReference();
      });

      expect(state.referenceError?.message).toContain(
        '投稿を受け付けていません',
      );
      expect(state.folderId).toBeUndefined();
    });

    it('指定した別名が自分のフォルダの ID に解決されたら、自分のフォルダを選ぶ。', async () => {
      fetchOwnedFolders.mockResolvedValue([ownedItem('f1', 'first', 'い')]);
      fetchFolder.mockResolvedValue(detail('f1', 'first', false));
      await render(true);
      act(() => state.setReferenceInput('old-alias'));

      await act(async () => {
        await state.addReference();
      });

      expect(state.folderId).toBe('f1');
      expect(state.extraFolder).toBeNull();
    });

    it('URL の指定の解決待ちの間に選び直したら、後から URL の指定で上書きしない。', async () => {
      window.history.replaceState({}, '', '/?folder=team-notes');
      const owned = deferred<FolderListItem[]>();
      fetchOwnedFolders.mockReturnValue(owned.promise);
      await render(true);
      expect(state.isPending).toBe(true);

      act(() => state.selectFolder(''));
      await act(async () => {
        owned.resolve([ownedItem('f1', 'first', 'い')]);
      });

      expect(fetchFolder).not.toHaveBeenCalled();
      expect(state.isPending).toBe(false);
      expect(state.folderId).toBeUndefined();
    });

    it('自分のフォルダの読み込み中の指定は、受け付けずに、待つよう案内する。', async () => {
      const owned = deferred<FolderListItem[]>();
      fetchOwnedFolders.mockReturnValue(owned.promise);
      await render(true);
      act(() => state.setReferenceInput('other'));

      await act(async () => {
        await state.addReference();
      });

      expect(fetchFolder).not.toHaveBeenCalled();
      expect(state.referenceError?.message).toContain('読み込んでいます');
      expect(state.referenceInput).toBe('other');
    });

    it('ログインの確認が済む前の指定も、待つよう案内する。', async () => {
      await render(null);
      act(() => state.setReferenceInput('other'));

      await act(async () => {
        await state.addReference();
      });

      expect(fetchFolder).not.toHaveBeenCalled();
      expect(state.referenceError?.message).toContain('読み込んでいます');
    });

    it('確認の途中で入力欄を書き換えたら、成功しても入力欄を空にしない。', async () => {
      const pending = deferred<ReturnType<typeof detail>>();
      fetchFolder.mockReturnValue(pending.promise);
      await render(false);
      act(() => state.setReferenceInput('team-notes'));
      let task: Promise<void> | undefined;
      act(() => {
        task = state.addReference();
      });
      act(() => state.setReferenceInput('next-folder'));

      await act(async () => {
        pending.resolve(detail('team-id', 'team-notes', true));
        await task;
      });

      expect(state.folderId).toBe('team-id');
      expect(state.referenceInput).toBe('next-folder');
    });

    it('選び直した後に遅れて届いた失敗は、誤りとして表示しない。', async () => {
      const pending = deferred<ReturnType<typeof detail>>();
      fetchFolder.mockReturnValue(pending.promise);
      await render(false);
      act(() => state.setReferenceInput('team-notes'));
      let task: Promise<void> | undefined;
      act(() => {
        task = state.addReference();
      });
      act(() => state.selectFolder(''));

      await act(async () => {
        pending.resolve(Promise.reject(new Error('接続できません')) as never);
        await task;
      });

      expect(state.referenceError).toBeNull();
      expect(state.isPending).toBe(false);
    });

    it('URL の指定が失敗したら、その slug を入力欄に入れて、指定し直せるようにする。', async () => {
      window.history.replaceState({}, '', '/?folder=closed');
      fetchFolder.mockResolvedValue(detail('closed-id', 'closed', false));

      await render(false);

      expect(state.referenceError).not.toBeNull();
      expect(state.referenceInput).toBe('closed');
    });

    it('自分のフォルダの読み込みが済んだら、「読み込んでいます」の案内を消す。', async () => {
      const owned = deferred<FolderListItem[]>();
      fetchOwnedFolders.mockReturnValue(owned.promise);
      await render(true);
      act(() => state.setReferenceInput('other'));
      await act(async () => {
        await state.addReference();
      });
      expect(state.referenceError?.message).toContain('読み込んでいます');

      await act(async () => {
        owned.resolve([]);
      });

      expect(state.referenceError).toBeNull();
    });

    it('自分のフォルダの取得に失敗したときも、「読み込んでいます」の案内を消す。', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      let fail!: (error: Error) => void;
      fetchOwnedFolders.mockReturnValue(
        new Promise<FolderListItem[]>((_, reject) => {
          fail = reject;
        }),
      );
      await render(true);
      act(() => state.setReferenceInput('other'));
      await act(async () => {
        await state.addReference();
      });
      expect(state.referenceError?.message).toContain('読み込んでいます');

      await act(async () => {
        fail(new Error('失敗'));
      });

      expect(state.referenceError).toBeNull();
    });

    it('選び直した後に、古い確認が完了しても、新しい確認の状態を壊さない。', async () => {
      const first = deferred<ReturnType<typeof detail>>();
      const second = deferred<ReturnType<typeof detail>>();
      fetchFolder
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise);
      await render(false);
      act(() => state.setReferenceInput('first-folder'));
      let firstTask: Promise<void> | undefined;
      act(() => {
        firstTask = state.addReference();
      });
      act(() => state.selectFolder(''));
      act(() => state.setReferenceInput('second-folder'));
      let secondTask: Promise<void> | undefined;
      act(() => {
        secondTask = state.addReference();
      });

      await act(async () => {
        first.resolve(detail('first-id', 'first-folder', true));
        await firstTask;
      });
      expect(state.isPending).toBe(true);

      await act(async () => {
        second.resolve(detail('second-id', 'second-folder', true));
        await secondTask;
      });
      expect(state.isPending).toBe(false);
      expect(state.folderId).toBe('second-id');
    });

    it('通信の失敗は、その説明を示して選ばない。', async () => {
      fetchFolder.mockRejectedValue(new Error('接続できません'));
      await render(false);
      act(() => state.setReferenceInput('team-notes'));

      await act(async () => {
        await state.addReference();
      });

      expect(state.referenceError?.message).toBe('接続できません');
      expect(state.folderId).toBeUndefined();
    });
  });
});
