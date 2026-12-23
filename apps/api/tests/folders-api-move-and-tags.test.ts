/**
 * フォルダ API の移動と、タグの削除の検査。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  folderCreateResponseSchema,
  folderResponseSchema,
  folderTagRemoveResponseSchema,
  generatePat,
  hashPat,
} from '@patto-md/shared';
import {
  OWNER,
  STRANGER,
  createApi,
  sessionHeaders,
  createOwnedFolder,
  createOwnedAnonymousFolder,
  bearer,
} from './helpers/folders-api.ts';

describe('POST /api/folders/:slug/move', () => {
  /** 親の下に子フォルダを作って、応答の本文を返す。 */
  const createChildOf = async (
    api: ReturnType<typeof createApi>,
    parentId: string,
    body: Record<string, unknown>,
  ) => {
    const response = await api.send(
      'POST',
      '/api/folders',
      { title: '子', ...body, parentId },
      { headers: await sessionHeaders(OWNER) },
    );
    assert.equal(response.status, 201);
    return folderCreateResponseSchema.parse(await response.json());
  };

  /** 所有者のセッションで、フォルダを移動する。 */
  const move = async (
    api: ReturnType<typeof createApi>,
    slug: string,
    body: unknown,
    headers?: Record<string, string>,
  ) =>
    api.send('POST', `/api/folders/${slug}/move`, body, {
      headers: headers ?? (await sessionHeaders(OWNER)),
    });

  test('子フォルダへの更新に成功。公開範囲を変えると、子孫の継承の結果が変わる。', async () => {
    const api = createApi();
    const root = await createOwnedFolder(api, { slug: 'root-one' });
    const a = await createChildOf(api, root.id, { slug: 'child-a' });
    const b = await createChildOf(api, a.id, { slug: 'child-b' });
    const renamed = await api.send(
      'PUT',
      '/api/folders/child-a',
      { title: '名前の変更' },
      { headers: await sessionHeaders(OWNER) },
    );
    assert.equal(renamed.status, 200);
    const locked = await api.send(
      'PUT',
      '/api/folders/child-a',
      { visibility: 'protected', passcode: 'abcd1234' },
      { headers: await sessionHeaders(OWNER) },
    );
    assert.equal(locked.status, 200);
    const stored = api.sqlite
      .prepare(
        'SELECT effective_visibility, access_root_id FROM folders WHERE id = ?',
      )
      .get(b.id);
    assert.equal(stored?.effective_visibility, 'protected');
    assert.equal(stored?.access_root_id, a.id);
  });

  test('移動先の祖先のタグの種類の上限を超える移動に 409 を返し、何も変えない。', async () => {
    const api = createApi();
    const r1 = await createOwnedFolder(api, { slug: 'root-one' });
    const r2 = await createOwnedFolder(api, { slug: 'root-two' });
    const a = await createChildOf(api, r1.id, { slug: 'child-a' });
    api.sqlite
      .prepare('UPDATE folders SET tag_limit = 1 WHERE id = ?')
      .run(r2.id);
    for (const [documentId, folderId, tag] of [
      ['doc-resident', r2.id, 'alpha'],
      ['doc-moving', a.id, 'beta'],
    ]) {
      api.sqlite
        .prepare(
          'INSERT INTO documents (id, title, content_r2_key, folder_id) VALUES (?, ?, ?, ?)',
        )
        .run(documentId, '題名', `key-${documentId}`, folderId);
      api.sqlite
        .prepare(
          `INSERT INTO document_tags (document_id, tag, doc_created_at)
           SELECT ?, ?, created_at FROM documents WHERE id = ?`,
        )
        .run(documentId, tag, documentId);
    }

    const rejected = await move(api, 'child-a', { parentId: r2.id });
    assert.equal(rejected.status, 409);
    const stored = api.sqlite
      .prepare('SELECT parent_id FROM folders WHERE id = ?')
      .get(a.id);
    assert.equal(stored?.parent_id, r1.id);

    api.sqlite
      .prepare('UPDATE folders SET tag_limit = 2 WHERE id = ?')
      .run(r2.id);
    assert.equal((await move(api, 'child-a', { parentId: r2.id })).status, 200);
  });

  test('別の親の下への移動に成功。親、深さ、子孫の経路が変わる。', async () => {
    const api = createApi();
    const r1 = await createOwnedFolder(api, { slug: 'root-one' });
    const r2 = await createOwnedFolder(api, { slug: 'root-two' });
    const a = await createChildOf(api, r1.id, { slug: 'child-a' });
    const b = await createChildOf(api, a.id, { slug: 'child-b' });
    const response = await move(api, 'child-a', { parentId: r2.id });
    assert.equal(response.status, 200);
    const body = folderResponseSchema.parse(await response.json());
    assert.equal(body.parentId, r2.id);
    assert.equal(body.depth, 1);
    const stored = api.sqlite
      .prepare('SELECT path, depth FROM folders WHERE id = ?')
      .get(b.id);
    assert.equal(stored?.path, `/${r2.id}/${a.id}/${b.id}/`);
    assert.equal(stored?.depth, 2);
  });

  test('parentId に null を指定すると、最上位へ移る。', async () => {
    const api = createApi();
    const r1 = await createOwnedFolder(api, { slug: 'root-one' });
    await createChildOf(api, r1.id, { slug: 'child-a' });
    const response = await move(api, 'child-a', { parentId: null });
    assert.equal(response.status, 200);
    const body = folderResponseSchema.parse(await response.json());
    assert.equal(body.parentId, null);
    assert.equal(body.depth, 0);
  });

  test('所有者の PAT で、移動に成功。', async () => {
    const api = createApi();
    const r1 = await createOwnedFolder(api, { slug: 'root-one' });
    await createChildOf(api, r1.id, { slug: 'child-a' });
    const token = await api.issuePat('github:owner-a', ['documents:write']);
    const response = await move(
      api,
      'child-a',
      { parentId: null },
      bearer(token),
    );
    assert.equal(response.status, 200);
  });

  test('認証が無い要求は 401、管理用トークンだけの要求は 401、他の利用者は 403。', async () => {
    const api = createApi();
    const r1 = await createOwnedFolder(api, { slug: 'root-one' });
    const a = await createChildOf(api, r1.id, { slug: 'child-a' });
    const anonymous = await api.send('POST', '/api/folders/child-a/move', {
      parentId: null,
    });
    assert.equal(anonymous.status, 401);
    const withEditToken = await move(
      api,
      'child-a',
      { parentId: null },
      bearer(a.editToken),
    );
    assert.equal(withEditToken.status, 401);
    const stranger = await move(
      api,
      'child-a',
      { parentId: null },
      await sessionHeaders(STRANGER),
    );
    assert.equal(stranger.status, 403);
    const row = api.sqlite
      .prepare('SELECT parent_id FROM folders WHERE id = ?')
      .get(a.id);
    assert.equal(row?.parent_id, r1.id);
  });

  test('documents:write を持たない PAT では、移動に失敗。', async () => {
    const api = createApi();
    const r1 = await createOwnedFolder(api, { slug: 'root-one' });
    await createChildOf(api, r1.id, { slug: 'child-a' });
    const token = await api.issuePat('github:owner-a', ['documents:read']);
    const response = await move(
      api,
      'child-a',
      { parentId: null },
      bearer(token),
    );
    assert.equal(response.status, 403);
  });

  test('自分の子孫の下への移動は 400。', async () => {
    const api = createApi();
    const r1 = await createOwnedFolder(api, { slug: 'root-one' });
    const a = await createChildOf(api, r1.id, { slug: 'child-a' });
    const response = await move(api, 'root-one', { parentId: a.id });
    assert.equal(response.status, 400);
  });

  test('実効の公開範囲が緩む移動は、確認が無ければ 409。確認があれば成功。', async () => {
    const api = createApi();
    const locked = await createOwnedFolder(api, {
      slug: 'locked-one',
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    const a = await createChildOf(api, locked.id, { slug: 'child-a' });
    await createChildOf(api, a.id, { slug: 'child-b' });
    const refused = await move(api, 'child-a', { parentId: null });
    assert.equal(refused.status, 409);
    const refusedBody = (await refused.json()) as {
      requiresConfirm: boolean;
      loosenedCount: number;
    };
    assert.equal(refusedBody.requiresConfirm, true);
    assert.equal(refusedBody.loosenedCount, 2);
    const stillChild = api.sqlite
      .prepare('SELECT parent_id FROM folders WHERE id = ?')
      .get(a.id);
    assert.equal(stillChild?.parent_id, locked.id);

    const accepted = await move(api, 'child-a', {
      parentId: null,
      confirm: true,
    });
    assert.equal(accepted.status, 200);
    const body = folderResponseSchema.parse(await accepted.json());
    assert.equal(body.effectiveVisibility, 'public');
  });

  test('存在しないフォルダと親は 404、他の利用者のフォルダの下は 403、形式の誤りは 400。', async () => {
    const api = createApi();
    const r1 = await createOwnedFolder(api, { slug: 'root-one' });
    await createChildOf(api, r1.id, { slug: 'child-a' });
    const other = await api.send(
      'POST',
      '/api/folders',
      { title: '他人', slug: 'others-root' },
      { headers: await sessionHeaders(STRANGER) },
    );
    const otherFolder = folderCreateResponseSchema.parse(await other.json());
    assert.equal(
      (await move(api, 'missing-folder', { parentId: null })).status,
      404,
    );
    assert.equal(
      (await move(api, 'child-a', { parentId: 'missing-parent' })).status,
      404,
    );
    assert.equal(
      (await move(api, 'child-a', { parentId: otherFolder.id })).status,
      403,
    );
    assert.equal((await move(api, 'child-a', {})).status, 400);
    const broken = await api.send(
      'POST',
      '/api/folders/child-a/move',
      undefined,
      {
        headers: await sessionHeaders(OWNER),
        rawBody: '{',
      },
    );
    assert.equal(broken.status, 400);
  });

  test('匿名で作ったフォルダは、移動できない。', async () => {
    const api = createApi();
    const anonymous = await createOwnedAnonymousFolder(api);
    await createOwnedFolder(api, { slug: 'root-one' });
    const response = await move(api, anonymous.slug, { parentId: null });
    assert.equal(response.status, 403);
  });
});

describe('POST /api/folders/:slug/tags/remove', () => {
  /** 親、子、別のフォルダのそれぞれに、同じタグを持つ文書を置く。 */
  const seed = async (api: ReturnType<typeof createApi>) => {
    const parent = await createOwnedFolder(api, { slug: 'root-one' });
    const child = await api.send(
      'POST',
      '/api/folders',
      { title: '子', slug: 'child-a', parentId: parent.id },
      { headers: await sessionHeaders(OWNER) },
    );
    assert.equal(child.status, 201);
    const childId = folderCreateResponseSchema.parse(await child.json()).id;
    const grandchild = await api.send(
      'POST',
      '/api/folders',
      { title: '孫', slug: 'grand-a', parentId: childId },
      { headers: await sessionHeaders(OWNER) },
    );
    assert.equal(grandchild.status, 201);
    const grandchildId = folderCreateResponseSchema.parse(
      await grandchild.json(),
    ).id;
    const other = await createOwnedFolder(api, { slug: 'root-two' });
    const place = (
      documentId: string,
      folderId: string | null,
      tags: string[],
    ) => {
      api.sqlite
        .prepare(
          'INSERT INTO documents (id, title, content_r2_key, folder_id) VALUES (?, ?, ?, ?)',
        )
        .run(documentId, '題名', `key-${documentId}`, folderId);
      for (const tag of tags) {
        api.sqlite
          .prepare(
            `INSERT INTO document_tags (document_id, tag, doc_created_at)
             SELECT ?, ?, created_at FROM documents WHERE id = ?`,
          )
          .run(documentId, tag, documentId);
      }
    };
    place('doc-parent', parent.id, ['draft', 'keep']);
    place('doc-child', childId, ['draft']);
    place('doc-grand', grandchildId, ['draft']);
    place('doc-other', other.id, ['draft']);
    place('doc-free', null, ['draft']);
    return { parent, other };
  };
  const tagsOf = (api: ReturnType<typeof createApi>, id: string) =>
    api.sqlite
      .prepare(
        'SELECT tag FROM document_tags WHERE document_id = ? ORDER BY tag',
      )
      .all(id)
      .map((row) => String(row.tag));
  const remove = (
    api: ReturnType<typeof createApi>,
    slug: string,
    body: unknown,
    headers: Record<string, string>,
  ) => api.send('POST', `/api/folders/${slug}/tags/remove`, body, { headers });

  test('所有者のセッションは、子孫のフォルダの文書を含めてタグを外せる。他の範囲は変えない。', async () => {
    const api = createApi();
    await seed(api);
    const response = await remove(
      api,
      'root-one',
      { tag: 'Draft' },
      await sessionHeaders(OWNER),
    );
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(
      folderTagRemoveResponseSchema.parse(await response.json()),
      { tag: 'draft', removedCount: 3, scope: 'subtree' },
    );
    assert.deepEqual(tagsOf(api, 'doc-parent'), ['keep']);
    assert.deepEqual(tagsOf(api, 'doc-child'), []);
    assert.deepEqual(tagsOf(api, 'doc-grand'), []);
    assert.deepEqual(tagsOf(api, 'doc-other'), ['draft']);
    assert.deepEqual(tagsOf(api, 'doc-free'), ['draft']);
  });

  test('edit トークンは、そのフォルダ自身の文書だけからタグを外せる。', async () => {
    const api = createApi();
    const { parent } = await seed(api);
    const response = await remove(
      api,
      'root-one',
      { tag: 'draft' },
      bearer(parent.editToken),
    );
    assert.equal(response.status, 200);
    assert.deepEqual(
      folderTagRemoveResponseSchema.parse(await response.json()),
      { tag: 'draft', removedCount: 1, scope: 'folder' },
    );
    assert.deepEqual(tagsOf(api, 'doc-parent'), ['keep']);
    assert.deepEqual(tagsOf(api, 'doc-child'), ['draft']);
    assert.deepEqual(tagsOf(api, 'doc-grand'), ['draft']);
  });

  test('所有者の PAT は、子孫のフォルダの文書を含めてタグを外せる。', async () => {
    const api = createApi();
    await seed(api);
    const pat = generatePat();
    api.sqlite
      .prepare(
        `INSERT INTO user_api_tokens
           (id, user_id, name, token_hash, token_last4, scopes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        crypto.randomUUID(),
        'github:owner-a',
        'テスト',
        await hashPat(pat),
        pat.slice(-4),
        JSON.stringify(['documents:write']),
        new Date().toISOString(),
      );
    const response = await remove(
      api,
      'root-one',
      { tag: 'draft' },
      bearer(pat),
    );
    assert.equal(response.status, 200);
    assert.equal(
      folderTagRemoveResponseSchema.parse(await response.json()).removedCount,
      3,
    );
  });

  test('書き込みのスコープが無い PAT は 403 になり、何も外さない。', async () => {
    const api = createApi();
    await seed(api);
    const pat = generatePat();
    api.sqlite
      .prepare(
        `INSERT INTO user_api_tokens
           (id, user_id, name, token_hash, token_last4, scopes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        crypto.randomUUID(),
        'github:owner-a',
        'テスト',
        await hashPat(pat),
        pat.slice(-4),
        JSON.stringify(['documents:read']),
        new Date().toISOString(),
      );
    const response = await remove(
      api,
      'root-one',
      { tag: 'draft' },
      bearer(pat),
    );
    assert.equal(response.status, 403);
    assert.deepEqual(tagsOf(api, 'doc-parent'), ['draft', 'keep']);
  });

  test('所有者のセッションと管理用トークンを併せて送ると、子孫を含めて外せる。', async () => {
    const api = createApi();
    const { parent } = await seed(api);
    const response = await remove(
      api,
      'root-one',
      { tag: 'draft' },
      { ...(await sessionHeaders(OWNER)), ...bearer(parent.editToken) },
    );
    assert.equal(response.status, 200);
    assert.equal(
      folderTagRemoveResponseSchema.parse(await response.json()).scope,
      'subtree',
    );
  });

  test('タグを外した文書の更新日時を更新し、外していない文書の更新日時は変えない。', async () => {
    const api = createApi();
    await seed(api);
    const updatedAtOf = (id: string) =>
      String(
        api.sqlite
          .prepare('SELECT updated_at FROM documents WHERE id = ?')
          .get(id)?.updated_at,
      );
    api.sqlite
      .prepare("UPDATE documents SET updated_at = '2000-01-01T00:00:00.000Z'")
      .run();
    await remove(api, 'root-one', { tag: 'keep' }, await sessionHeaders(OWNER));
    assert.notEqual(updatedAtOf('doc-parent'), '2000-01-01T00:00:00.000Z');
    assert.equal(updatedAtOf('doc-child'), '2000-01-01T00:00:00.000Z');
  });

  test('管理者以外と、別のフォルダの管理用トークンは、タグを外せない。', async () => {
    const api = createApi();
    const { other } = await seed(api);
    const stranger = await remove(
      api,
      'root-one',
      { tag: 'draft' },
      await sessionHeaders(STRANGER),
    );
    assert.equal(stranger.status, 403);
    const anonymous = await remove(api, 'root-one', { tag: 'draft' }, {});
    assert.equal(anonymous.status, 401);
    const wrongToken = await remove(
      api,
      'root-one',
      { tag: 'draft' },
      bearer(other.editToken),
    );
    assert.equal(wrongToken.status, 403);
    assert.deepEqual(tagsOf(api, 'doc-parent'), ['draft', 'keep']);
  });

  test('不正なタグと存在しないフォルダは、それぞれ 400 と 404 になる。', async () => {
    const api = createApi();
    await seed(api);
    const headers = await sessionHeaders(OWNER);
    for (const body of [{}, { tag: '' }, { tag: 'a b' }, { tag: 1 }]) {
      const response = await remove(api, 'root-one', body, headers);
      assert.equal(response.status, 400, JSON.stringify(body));
    }
    const missing = await remove(api, 'no-such', { tag: 'draft' }, headers);
    assert.equal(missing.status, 404);
  });

  test('付いていないタグを外すと、件数 0 で成功。', async () => {
    const api = createApi();
    await seed(api);
    const response = await remove(
      api,
      'root-one',
      { tag: 'none' },
      await sessionHeaders(OWNER),
    );
    assert.equal(response.status, 200);
    assert.equal(
      folderTagRemoveResponseSchema.parse(await response.json()).removedCount,
      0,
    );
  });
});
