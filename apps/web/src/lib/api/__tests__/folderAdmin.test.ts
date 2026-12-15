import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addFolderAlias,
  createFolder,
  deleteFolder,
  FolderConfirmRequiredError,
  moveFolder,
  fetchOwnedFolders,
  removeFolderAlias,
  removeFolderTag,
  updateFolder,
} from '../folderAdmin';
import { ApiError } from '../client';

const BASE = 'https://api.example.test';

/** JSON の応答を作る。 */
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** 一覧の 1 件。 */
function item(id: string) {
  return {
    id,
    slug: `slug-${id}`,
    title: `フォルダ ${id}`,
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

describe('フォルダの管理の API クライアント(`folderAdmin`)', () => {
  const originalFetch = globalThis.fetch;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  /** 直前の要求の URL、メソッド、本文を返す。 */
  function lastCall() {
    const [url, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
    return {
      url,
      init,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    };
  }

  describe('自分のフォルダの一覧(`fetchOwnedFolders`)', () => {
    it('全ページを順に取得して、1 本につなぐ。認証情報を含める。', async () => {
      fetchMock
        .mockResolvedValueOnce(
          json({
            items: [item('a')],
            total: 2,
            page: 1,
            limit: 50,
            totalPages: 2,
          }),
        )
        .mockResolvedValueOnce(
          json({
            items: [item('b')],
            total: 2,
            page: 2,
            limit: 50,
            totalPages: 2,
          }),
        );
      const result = await fetchOwnedFolders(BASE);
      expect(result.map((folder) => folder.id)).toEqual(['a', 'b']);
      expect(fetchMock.mock.calls.map((call) => String(call[0]))).toEqual([
        `${BASE}/api/folders?mine=true&page=1&limit=50`,
        `${BASE}/api/folders?mine=true&page=2&limit=50`,
      ]);
      expect((fetchMock.mock.calls[0][1] as RequestInit).credentials).toBe(
        'include',
      );
    });

    it('未ログインなどの失敗は、ApiError にする。', async () => {
      fetchMock.mockResolvedValue(
        json({ error: { message: 'ログインが必要です。' } }, 401),
      );
      await expect(fetchOwnedFolders(BASE)).rejects.toMatchObject({
        status: 401,
        message: 'ログインが必要です。',
      });
    });
  });

  describe('フォルダの作成(`createFolder`)', () => {
    it('POST で要求を送り、応答を返す。', async () => {
      fetchMock.mockResolvedValue(
        json({ ...item('n'), editToken: 'pt_edt_x', url: '/f/slug-n' }, 201),
      );
      const result = await createFolder(
        { title: '新規', parentId: 'p', visibility: 'unlisted' },
        BASE,
      );
      const call = lastCall();
      expect(call.url).toBe(`${BASE}/api/folders`);
      expect(call.init.method).toBe('POST');
      expect(call.init.credentials).toBe('include');
      expect(call.body).toEqual({
        title: '新規',
        parentId: 'p',
        visibility: 'unlisted',
      });
      expect(result.id).toBe('n');
    });

    it('slug が使われているときの 409 は、API の理由を持つ ApiError にする。', async () => {
      fetchMock.mockResolvedValue(
        json({ error: { message: 'この URL はすでに使われています。' } }, 409),
      );
      await expect(createFolder({ title: 'x' }, BASE)).rejects.toMatchObject({
        status: 409,
        message: 'この URL はすでに使われています。',
      });
    });
  });

  describe('フォルダの更新(`updateFolder`)', () => {
    it('PUT で、slug を符号化して要求を送る。', async () => {
      fetchMock.mockResolvedValue(json(item('a')));
      await updateFolder('team-notes', { title: '新名' }, BASE);
      const call = lastCall();
      expect(call.url).toBe(`${BASE}/api/folders/team-notes`);
      expect(call.init.method).toBe('PUT');
      expect(call.body).toEqual({ title: '新名' });
    });
  });

  describe('フォルダの移動(`moveFolder`)', () => {
    it('既定では confirm を false で送る。', async () => {
      fetchMock.mockResolvedValue(json(item('a')));
      await moveFolder('team-notes', { parentId: null }, BASE);
      const call = lastCall();
      expect(call.url).toBe(`${BASE}/api/folders/team-notes/move`);
      expect(call.init.method).toBe('POST');
      expect(call.body).toEqual({ parentId: null, confirm: false });
    });

    it('confirm を指定したら、そのまま送る。', async () => {
      fetchMock.mockResolvedValue(json(item('a')));
      await moveFolder('team-notes', { parentId: 'p', confirm: true }, BASE);
      expect(lastCall().body).toEqual({ parentId: 'p', confirm: true });
    });

    it('公開範囲が緩むための確認が要るときは、緩む件数を持つ専用のエラーにする。', async () => {
      fetchMock.mockResolvedValue(
        json(
          {
            error: { message: '公開範囲が緩みます。' },
            requiresConfirm: true,
            loosenedCount: 3,
          },
          409,
        ),
      );
      const error = await moveFolder(
        'team-notes',
        { parentId: null },
        BASE,
      ).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(FolderConfirmRequiredError);
      expect((error as FolderConfirmRequiredError).loosenedCount).toBe(3);
      expect((error as FolderConfirmRequiredError).status).toBe(409);
    });

    it('確認が要る以外の 409 は、ふつうの ApiError にする。', async () => {
      fetchMock.mockResolvedValue(
        json({ error: { message: '更新が競合しました。' } }, 409),
      );
      const error = await moveFolder(
        'team-notes',
        { parentId: null },
        BASE,
      ).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ApiError);
      expect(error).not.toBeInstanceOf(FolderConfirmRequiredError);
    });
  });

  describe('フォルダの削除(`deleteFolder`)', () => {
    it('DELETE で要求を送り、応答を返す。', async () => {
      fetchMock.mockResolvedValue(json({ success: true, id: 'a' }));
      const result = await deleteFolder('team-notes', BASE);
      const call = lastCall();
      expect(call.url).toBe(`${BASE}/api/folders/team-notes`);
      expect(call.init.method).toBe('DELETE');
      expect(result).toEqual({ success: true, id: 'a' });
    });

    it('文書や子が残る 409 は、API の理由を持つ ApiError にする。', async () => {
      fetchMock.mockResolvedValue(
        json({ error: { message: '文書が残っています。' } }, 409),
      );
      await expect(deleteFolder('team-notes', BASE)).rejects.toMatchObject({
        status: 409,
        message: '文書が残っています。',
      });
    });
  });

  describe('別名(`addFolderAlias`、`removeFolderAlias`)', () => {
    it('追加は POST、削除は DELETE で、別名を符号化して送る。', async () => {
      fetchMock.mockResolvedValue(json(item('a'), 201));
      await addFolderAlias('team-notes', 'old-name', BASE);
      expect(lastCall().url).toBe(`${BASE}/api/folders/team-notes/aliases`);
      expect(lastCall().init.method).toBe('POST');
      expect(lastCall().body).toEqual({ alias: 'old-name' });

      fetchMock.mockResolvedValue(json(item('a')));
      await removeFolderAlias('team-notes', 'old-name', BASE);
      expect(lastCall().url).toBe(
        `${BASE}/api/folders/team-notes/aliases/old-name`,
      );
      expect(lastCall().init.method).toBe('DELETE');
    });
  });

  describe('タグの削除(`removeFolderTag`)', () => {
    it('POST でタグを送り、外した件数と範囲を返す。', async () => {
      fetchMock.mockResolvedValue(
        json({ tag: 'draft', removedCount: 4, scope: 'subtree' }),
      );
      const result = await removeFolderTag('team-notes', 'draft', BASE);
      expect(lastCall().url).toBe(`${BASE}/api/folders/team-notes/tags/remove`);
      expect(lastCall().body).toEqual({ tag: 'draft' });
      expect(result).toEqual({
        tag: 'draft',
        removedCount: 4,
        scope: 'subtree',
      });
    });
  });

  it('パスの slug と別名は、符号化して送る。', async () => {
    fetchMock.mockImplementation(async () => json(item('a')));
    await updateFolder('a b', { title: 'x' }, BASE);
    expect(lastCall().url).toBe(`${BASE}/api/folders/a%20b`);
    await removeFolderAlias('a b', 'c/d', BASE);
    expect(lastCall().url).toBe(`${BASE}/api/folders/a%20b/aliases/c%2Fd`);
  });

  it('一覧は、ページ数の上限で打ち切る。', async () => {
    fetchMock.mockImplementation(async () =>
      json({
        items: [item('a')],
        total: 9999,
        page: 1,
        limit: 50,
        totalPages: 9999,
      }),
    );
    const result = await fetchOwnedFolders(BASE);
    expect(fetchMock).toHaveBeenCalledTimes(10);
    expect(result).toHaveLength(10);
  });

  it('JSON でないエラー本文でも、既定の文言の ApiError にする。', async () => {
    fetchMock.mockResolvedValue(new Response('Bad Gateway', { status: 502 }));
    await expect(deleteFolder('a', BASE)).rejects.toMatchObject({
      status: 502,
      message: 'フォルダの削除に失敗しました。',
    });
  });

  it('成功応答が JSON でないときは、ApiError にする。', async () => {
    fetchMock.mockResolvedValue(new Response('ok', { status: 200 }));
    await expect(deleteFolder('a', BASE)).rejects.toBeInstanceOf(ApiError);
  });

  it('接続に失敗したときは、ステータス 0 の ApiError にする。', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));
    await expect(updateFolder('a', { title: 'x' }, BASE)).rejects.toMatchObject(
      { status: 0 },
    );
  });
});
