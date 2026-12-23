/**
 * フォルダ API の更新、削除、別名、同時編集の部屋への通知の検査。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  folderCreateResponseSchema,
  folderDeleteResponseSchema,
  folderResponseSchema,
  generateCapabilityToken,
  MAX_TAGS_PER_FOLDER,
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

describe('PUT /api/folders/:slug', () => {
  test('認証のない要求は 401、権限のない要求は 403 になる。', async () => {
    const api = createApi();
    await createOwnedFolder(api);
    const other = await createOwnedFolder(api, { slug: 'other-folder' });
    const anonymous = await api.send('PUT', '/api/folders/team-notes', {
      title: '改ざん',
    });
    assert.equal(anonymous.status, 401);
    const cases: Array<Record<string, string>> = [
      await sessionHeaders(STRANGER),
      bearer(other.editToken),
      bearer(generateCapabilityToken('edit')),
      bearer(generateCapabilityToken('modify')),
      bearer(await api.issuePat('github:stranger', ['documents:write'])),
      bearer(await api.issuePat('github:owner-a', ['documents:read'])),
    ];
    for (const headers of cases) {
      const response = await api.send(
        'PUT',
        '/api/folders/team-notes',
        { title: '改ざん' },
        { headers },
      );
      assert.equal(response.status, 403, JSON.stringify(headers));
    }
    const stored = api.sqlite
      .prepare('SELECT title FROM folders WHERE slug = ?')
      .get('team-notes');
    assert.equal(stored?.title, '資料');
  });

  test('同じ ID でも別のプロバイダの利用者は、フォルダを更新できない。', async () => {
    const api = createApi();
    await createOwnedFolder(api);
    const sameIdOtherProvider = {
      provider: 'discord',
      providerUserId: OWNER.providerUserId,
    } as const;
    const pat = await api.issuePat(`discord:${OWNER.providerUserId}`, [
      'documents:write',
    ]);
    for (const headers of [
      await sessionHeaders(sameIdOtherProvider),
      bearer(pat),
    ]) {
      const response = await api.send(
        'PUT',
        '/api/folders/team-notes',
        { title: '改ざん' },
        { headers },
      );
      assert.equal(response.status, 403);
    }
  });

  test('管理用トークンが一致しなくても、所有者のセッションがあれば更新に成功。', async () => {
    const api = createApi();
    await createOwnedFolder(api);
    const other = await createOwnedFolder(api, { slug: 'other-folder' });
    const response = await api.send(
      'PUT',
      '/api/folders/team-notes',
      { title: 'セッションで更新' },
      {
        headers: {
          ...bearer(other.editToken),
          ...(await sessionHeaders(OWNER)),
        },
      },
    );
    assert.equal(response.status, 200);
  });

  test('不正な形式のトークンは 401 になる。', async () => {
    const api = createApi();
    await createOwnedFolder(api);
    const response = await api.send(
      'PUT',
      '/api/folders/team-notes',
      { title: '改ざん' },
      { headers: bearer('not-a-token') },
    );
    assert.equal(response.status, 401);
  });

  test('管理用トークン、所有者のセッション、所有者の PAT での更新に成功。', async () => {
    const api = createApi();
    const created = await createOwnedFolder(api);
    const pat = await api.issuePat('github:owner-a', ['documents:write']);
    const cases: Array<[Record<string, string>, string]> = [
      [bearer(created.editToken), '管理用トークンで更新'],
      [await sessionHeaders(OWNER), 'セッションで更新'],
      [bearer(pat), 'PAT で更新'],
    ];
    for (const [headers, title] of cases) {
      const response = await api.send(
        'PUT',
        '/api/folders/team-notes',
        { title },
        { headers },
      );
      assert.equal(response.status, 200);
      const body = folderResponseSchema.parse(await response.json());
      assert.equal(body.title, title);
    }
  });

  test('投稿の受付、公開範囲、パスコードの更新に成功。', async () => {
    const api = createApi();
    const created = await createOwnedFolder(api);
    const response = await api.send(
      'PUT',
      '/api/folders/team-notes',
      {
        acceptSubmissions: true,
        visibility: 'protected',
        passcode: 'abcd1234',
      },
      { headers: bearer(created.editToken) },
    );
    assert.equal(response.status, 200);
    const body = folderResponseSchema.parse(await response.json());
    assert.equal(body.acceptSubmissions, true);
    assert.equal(body.isProtected, true);
    assert.equal(body.effectiveVisibility, 'protected');
    assert.equal(body.parentId, null);
    assert.equal(body.depth, 0);
    const stored = api.sqlite
      .prepare('SELECT passcode_hash FROM folders WHERE slug = ?')
      .get('team-notes');
    assert.ok(stored?.passcode_hash);
  });

  test('タグの上限を下げ、null で既定に戻せる。上限を超える値と負の値は 400 になる。', async () => {
    const api = createApi();
    const created = await createOwnedFolder(api);
    const send = (body: unknown) =>
      api.send('PUT', '/api/folders/team-notes', body, {
        headers: bearer(created.editToken),
      });

    const lowered = await send({ tagLimit: 50 });
    assert.equal(lowered.status, 200);
    assert.equal(folderResponseSchema.parse(await lowered.json()).tagLimit, 50);
    const stored = api.sqlite
      .prepare('SELECT tag_limit FROM folders WHERE slug = ?')
      .get('team-notes');
    assert.equal(stored?.tag_limit, 50);

    const reset = await send({ tagLimit: null });
    assert.equal(reset.status, 200);
    assert.equal(folderResponseSchema.parse(await reset.json()).tagLimit, null);

    for (const tagLimit of [MAX_TAGS_PER_FOLDER + 1, -1, 1.5, '10']) {
      const rejected = await send({ tagLimit });
      assert.equal(rejected.status, 400, String(tagLimit));
    }
  });

  test('保護にするパスコードが無い更新は 400 になる。', async () => {
    const api = createApi();
    const created = await createOwnedFolder(api);
    const response = await api.send(
      'PUT',
      '/api/folders/team-notes',
      { visibility: 'protected' },
      { headers: bearer(created.editToken) },
    );
    assert.equal(response.status, 400);
  });

  test('空の更新と不正な値の更新は 400 になる。', async () => {
    const api = createApi();
    const created = await createOwnedFolder(api);
    for (const body of [{}, { slug: 'admin' }, { title: '' }]) {
      const response = await api.send('PUT', '/api/folders/team-notes', body, {
        headers: bearer(created.editToken),
      });
      assert.equal(response.status, 400, JSON.stringify(body));
    }
    const broken = await api.send('PUT', '/api/folders/team-notes', undefined, {
      headers: bearer(created.editToken),
      rawBody: '{broken',
    });
    assert.equal(broken.status, 400);
  });

  test('URL の変更で、古い URL が別名として残る。', async () => {
    const api = createApi();
    const created = await createOwnedFolder(api);
    const response = await api.send(
      'PUT',
      '/api/folders/team-notes',
      { slug: 'New-Name' },
      { headers: bearer(created.editToken) },
    );
    assert.equal(response.status, 200);
    const body = folderResponseSchema.parse(await response.json());
    assert.equal(body.slug, 'new-name');
    assert.deepEqual(body.aliases, ['team-notes']);
    const viaOld = folderResponseSchema.parse(
      await (await api.send('GET', '/api/folders/team-notes')).json(),
    );
    assert.equal(viaOld.slug, 'new-name');
  });

  test('別名の URL からも更新できる。', async () => {
    const api = createApi();
    const created = await createOwnedFolder(api);
    await api.send(
      'POST',
      '/api/folders/team-notes/aliases',
      { alias: 'old-name' },
      { headers: bearer(created.editToken) },
    );
    const response = await api.send(
      'PUT',
      '/api/folders/old-name',
      { title: '別名から更新' },
      { headers: bearer(created.editToken) },
    );
    assert.equal(response.status, 200);
  });

  test('他のフォルダの URL への変更は 409 になる。', async () => {
    const api = createApi();
    const created = await createOwnedFolder(api);
    await createOwnedFolder(api, { slug: 'other-folder' });
    const response = await api.send(
      'PUT',
      '/api/folders/team-notes',
      { slug: 'other-folder' },
      { headers: bearer(created.editToken) },
    );
    assert.equal(response.status, 409);
  });

  test('匿名で作成したフォルダは、管理用トークンで slug を変更できない。他の項目は更新できる。', async () => {
    const api = createApi();
    const created = await createOwnedAnonymousFolder(api);
    const headers = bearer(created.editToken);
    const renamed = await api.send(
      'PUT',
      `/api/folders/${created.slug}`,
      { slug: 'official-news' },
      { headers },
    );
    assert.equal(renamed.status, 403);
    const titled = await api.send(
      'PUT',
      `/api/folders/${created.slug}`,
      { title: '更新後の名前' },
      { headers },
    );
    assert.equal(titled.status, 200);
    const stored = api.sqlite
      .prepare('SELECT slug FROM folders WHERE id = ?')
      .get(created.id);
    assert.equal(stored?.slug, created.slug);
  });

  test('匿名で作成したフォルダに、現在と同じ slug を含む更新は成功。', async () => {
    const api = createApi();
    const created = await createOwnedAnonymousFolder(api);
    const response = await api.send(
      'PUT',
      `/api/folders/${created.slug}`,
      { slug: created.slug, title: '全項目を送る更新' },
      { headers: bearer(created.editToken) },
    );
    assert.equal(response.status, 200);
  });

  test('存在しないフォルダの更新は 404 になる。', async () => {
    const api = createApi();
    const response = await api.send(
      'PUT',
      '/api/folders/missing-folder',
      { title: '資料' },
      { headers: bearer(generateCapabilityToken('edit')) },
    );
    assert.equal(response.status, 404);
  });
});

describe('DELETE /api/folders/:slug', () => {
  test('管理用トークンでの削除に成功。別名も消える。', async () => {
    const api = createApi();
    const created = await createOwnedFolder(api);
    await api.send(
      'POST',
      '/api/folders/team-notes/aliases',
      { alias: 'old-name' },
      { headers: bearer(created.editToken) },
    );
    const response = await api.send(
      'DELETE',
      '/api/folders/team-notes',
      undefined,
      {
        headers: bearer(created.editToken),
      },
    );
    assert.equal(response.status, 200);
    const body = folderDeleteResponseSchema.parse(await response.json());
    assert.equal(body.id, created.id);
    assert.equal((await api.send('GET', '/api/folders/old-name')).status, 404);
  });

  test('子フォルダが残るフォルダの削除は、409 で失敗し、子フォルダが理由と分かる。', async () => {
    const api = createApi();
    const parent = await createOwnedFolder(api);
    api.sqlite
      .prepare(
        `INSERT INTO folders
           (id, slug, title, parent_id, path, depth, effective_visibility, owner_user_id, owner_provider)
         VALUES ('child-1', 'child-one', '子', ?, ?, 1, 'public', 'owner-a', 'github')`,
      )
      .run(parent.id, `/${parent.id}/child-1/`);
    const response = await api.send(
      'DELETE',
      '/api/folders/team-notes',
      undefined,
      { headers: bearer(parent.editToken) },
    );
    assert.equal(response.status, 409);
    const body = (await response.json()) as { error: { message: string } };
    assert.match(body.error.message, /子フォルダ/);
    assert.equal(
      (await api.send('GET', '/api/folders/team-notes')).status,
      200,
    );
  });

  test('権限のない要求の削除に失敗。', async () => {
    const api = createApi();
    await createOwnedFolder(api);
    const anonymous = await api.send('DELETE', '/api/folders/team-notes');
    assert.equal(anonymous.status, 401);
    const stranger = await api.send(
      'DELETE',
      '/api/folders/team-notes',
      undefined,
      {
        headers: await sessionHeaders(STRANGER),
      },
    );
    assert.equal(stranger.status, 403);
    assert.equal(
      (await api.send('GET', '/api/folders/team-notes')).status,
      200,
    );
  });

  test('PAT での削除には documents:delete が要る。', async () => {
    const api = createApi();
    await createOwnedFolder(api);
    const writeOnly = await api.issuePat('github:owner-a', ['documents:write']);
    const denied = await api.send(
      'DELETE',
      '/api/folders/team-notes',
      undefined,
      {
        headers: bearer(writeOnly),
      },
    );
    assert.equal(denied.status, 403);
    const allowed = await api.issuePat('github:owner-a', ['documents:delete']);
    const ok = await api.send('DELETE', '/api/folders/team-notes', undefined, {
      headers: bearer(allowed),
    });
    assert.equal(ok.status, 200);
  });

  test('文書が残るフォルダの削除は 409 になる。', async () => {
    const api = createApi();
    const created = await createOwnedFolder(api);
    api.sqlite
      .prepare(
        `INSERT INTO documents (id, title, content_r2_key, folder_id)
         VALUES ('abcdefghijkl', '題名', 'exp-7d/a.md', ?)`,
      )
      .run(created.id);
    const response = await api.send(
      'DELETE',
      '/api/folders/team-notes',
      undefined,
      {
        headers: bearer(created.editToken),
      },
    );
    assert.equal(response.status, 409);
    assert.equal(
      (await api.send('GET', '/api/folders/team-notes')).status,
      200,
    );
  });
});

describe('別名の API', () => {
  test('別名の追加と削除に成功。', async () => {
    const api = createApi();
    const created = await createOwnedFolder(api);
    const headers = bearer(created.editToken);
    const added = await api.send(
      'POST',
      '/api/folders/team-notes/aliases',
      { alias: 'Old-Name' },
      { headers },
    );
    assert.equal(added.status, 201);
    assert.deepEqual(folderResponseSchema.parse(await added.json()).aliases, [
      'old-name',
    ]);
    const removed = await api.send(
      'DELETE',
      '/api/folders/team-notes/aliases/old-name',
      undefined,
      { headers },
    );
    assert.equal(removed.status, 200);
    assert.deepEqual(
      folderResponseSchema.parse(await removed.json()).aliases,
      [],
    );
  });

  test('存在しない別名の削除は 404 になる。', async () => {
    const api = createApi();
    const created = await createOwnedFolder(api);
    const response = await api.send(
      'DELETE',
      '/api/folders/team-notes/aliases/missing-alias',
      undefined,
      { headers: bearer(created.editToken) },
    );
    assert.equal(response.status, 404);
  });

  for (const [name, body] of [
    ['予約語', { alias: 'admin' }],
    ['短すぎる別名', { alias: 'ab' }],
    ['別名が無い', {}],
  ]) {
    test(`${name}の別名の追加は 400 になる。`, async () => {
      const api = createApi();
      const created = await createOwnedFolder(api);
      const response = await api.send(
        'POST',
        '/api/folders/team-notes/aliases',
        body,
        {
          headers: bearer(created.editToken),
        },
      );
      assert.equal(response.status, 400);
    });
  }

  test('他のフォルダの URL や別名と同じ別名の追加は 409 になる。', async () => {
    const api = createApi();
    const created = await createOwnedFolder(api);
    const other = await createOwnedFolder(api, { slug: 'other-folder' });
    await api.send(
      'POST',
      '/api/folders/other-folder/aliases',
      { alias: 'taken-alias' },
      { headers: bearer(other.editToken) },
    );
    for (const alias of ['other-folder', 'taken-alias', 'team-notes']) {
      const response = await api.send(
        'POST',
        '/api/folders/team-notes/aliases',
        { alias },
        { headers: bearer(created.editToken) },
      );
      assert.equal(response.status, 409, alias);
    }
  });

  test('匿名で作成したフォルダへの別名の追加に失敗。', async () => {
    const api = createApi();
    const created = await createOwnedAnonymousFolder(api);
    const response = await api.send(
      'POST',
      `/api/folders/${created.slug}/aliases`,
      { alias: 'official-news' },
      { headers: bearer(created.editToken) },
    );
    assert.equal(response.status, 403);
    const count = api.sqlite
      .prepare('SELECT COUNT(*) AS count FROM folder_aliases')
      .get();
    assert.equal(count?.count, 0);
  });

  test('権限のない要求の別名の追加と削除に失敗。', async () => {
    const api = createApi();
    const created = await createOwnedFolder(api);
    await api.send(
      'POST',
      '/api/folders/team-notes/aliases',
      { alias: 'old-name' },
      { headers: bearer(created.editToken) },
    );
    const strangerHeaders = await sessionHeaders(STRANGER);
    const add = await api.send(
      'POST',
      '/api/folders/team-notes/aliases',
      { alias: 'new-alias' },
      { headers: strangerHeaders },
    );
    assert.equal(add.status, 403);
    const remove = await api.send(
      'DELETE',
      '/api/folders/team-notes/aliases/old-name',
      undefined,
      { headers: strangerHeaders },
    );
    assert.equal(remove.status, 403);
    const stored = folderResponseSchema.parse(
      await (await api.send('GET', '/api/folders/team-notes')).json(),
    );
    assert.deepEqual(stored.aliases, ['old-name']);
  });
});

describe('同時編集の部屋への通知', () => {
  /** フォルダの配下に、同時編集中の文書を 1 件置く。 */
  const placeCollabDocument = (
    api: ReturnType<typeof createApi>,
    folderId: string,
    id: string,
  ) =>
    api.sqlite
      .prepare(
        `INSERT INTO documents (id, title, content_r2_key, status, created_at,
          updated_at, content_size, folder_id, collab_until)
         VALUES (?, 't', ?, 'published', '2026-01-01T00:00:00.000Z',
          '2026-01-01T00:00:00.000Z', 10, ?, '2099-01-01T00:00:00.000Z')`,
      )
      .run(id, `k/${id}`, folderId);

  test('保護の変更では、配下の同時編集中の文書へ通知し、題名だけの変更では通知しない。', async () => {
    const api = createApi();
    const folder = await createOwnedFolder(api, { slug: 'collab-folder' });
    placeCollabDocument(api, folder.id, 'collabdoc001');

    const renamed = await api.send(
      'PUT',
      '/api/folders/collab-folder',
      { title: '名前の変更' },
      { headers: await sessionHeaders(OWNER) },
    );
    assert.equal(renamed.status, 200);
    assert.equal(api.roomCalls.length, 0);

    const unchanged = await api.send(
      'PUT',
      '/api/folders/collab-folder',
      { visibility: 'public' },
      { headers: await sessionHeaders(OWNER) },
    );
    assert.equal(unchanged.status, 200);
    assert.equal(api.roomCalls.length, 0);

    const locked = await api.send(
      'PUT',
      '/api/folders/collab-folder',
      { visibility: 'protected', passcode: 'abcd1234' },
      { headers: await sessionHeaders(OWNER) },
    );
    assert.equal(locked.status, 200);
    assert.deepEqual(
      api.roomCalls.map((call) => [call.documentId, call.path]),
      [['collabdoc001', '/internal/revoke/access']],
    );
  });

  test('フォルダの移動では、部分木の同時編集中の文書へ通知。', async () => {
    const api = createApi();
    const root = await createOwnedFolder(api, { slug: 'collab-root' });
    const other = await createOwnedFolder(api, { slug: 'collab-other' });
    const moving = await api.send(
      'POST',
      '/api/folders',
      { title: '子', slug: 'collab-child', parentId: root.id },
      { headers: await sessionHeaders(OWNER) },
    );
    assert.equal(moving.status, 201);
    const child = folderCreateResponseSchema.parse(await moving.json());
    placeCollabDocument(api, child.id, 'collabdoc002');
    placeCollabDocument(api, other.id, 'collabdoc003');

    const response = await api.send(
      'POST',
      '/api/folders/collab-child/move',
      { parentId: null, confirm: true },
      { headers: await sessionHeaders(OWNER) },
    );

    assert.equal(response.status, 200);
    assert.deepEqual(
      api.roomCalls.map((call) => call.documentId),
      ['collabdoc002'],
    );
  });
});
