/**
 * 同時編集の入口 (チケットの発行と WebSocket の昇格) の検査。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import type { DocumentCommitResponse } from '@patto-md/shared';
import { Hono } from 'hono';
import { COLLAB_CONTENT_KEY_HEADER } from '../src/collab/durable-object.ts';
import { collabRouter } from '../src/routes/collab.ts';
import { documentsRouter } from '../src/routes/documents.ts';
import type { AppEnv } from '../src/types.ts';
import { createSqliteD1 } from './helpers/sqlite-d1.ts';

/** レート制限のキーを要求ごとに分けるための連番。 */
let clientNumber = 0;

/** Bearer トークンの認証ヘッダーを返す。 */
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

/** 文書を登録し、同時編集の入口を呼ぶ手段を返す。 */
async function createApi(visibility: 'public' | 'protected' = 'public') {
  const { db, sqlite } = createSqliteD1();
  const bucket = {
    head: async () => ({
      size: 100,
      httpMetadata: { contentType: 'text/markdown' },
    }),
    get: async () => ({ text: async () => '# 本文' }),
    put: async () => ({}),
    delete: async () => {},
  };
  const forwarded: Request[] = [];
  const room = {
    idFromName: (name: string) => name,
    get: () => ({
      fetch: async (request: Request) => {
        forwarded.push(request);
        return new Response('部屋', { status: 200 });
      },
    }),
  };
  const app = new Hono<AppEnv>();
  app.route('/api/documents', documentsRouter);
  app.route('/api/documents', collabRouter);
  const env = {
    DB: db,
    BUCKET: bucket,
    COLLAB_ROOM: room,
    JWT_SECRET: 'test-jwt-secret',
  };

  const request = (
    method: string,
    path: string,
    headers: Record<string, string> = {},
    body?: unknown,
  ) => {
    clientNumber++;
    return app.request(
      path,
      {
        method,
        headers: {
          'Content-Type': 'application/json',
          'cf-connecting-ip': `192.0.2.${clientNumber}`,
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      env,
    );
  };

  const created = await request(
    'POST',
    '/api/documents',
    {},
    {
      title: '共同編集の文書',
      contentR2Key: `exp-7d/uploads/${crypto.randomUUID()}/content.md`,
      expiration: '7days',
      visibility,
      ...(visibility === 'protected' ? { passcode: 'secret' } : {}),
    },
  );
  assert.equal(created.status, 201);
  const { id, editToken, modifyToken } =
    (await created.json()) as DocumentCommitResponse;

  /** チケットを発行する。 */
  const issue = (headers: Record<string, string>) =>
    request('POST', `/api/documents/${id}/collab/ticket`, headers);

  /** WebSocket の昇格の要求を送る。 */
  const upgrade = (
    ticket: string | null,
    headers: Record<string, string> = {},
    docId = id,
  ) =>
    request(
      'GET',
      `/api/documents/${docId}/collab${ticket ? `?ticket=${encodeURIComponent(ticket)}` : ''}`,
      { Upgrade: 'websocket', ...headers },
    );

  return {
    sqlite,
    id,
    editToken,
    modifyToken,
    issue,
    upgrade,
    forwarded,
    request,
  };
}

describe('同時編集のチケットの発行', () => {
  test('edit トークンで、edit の権限のチケットの発行に成功。', async () => {
    const { issue, editToken } = await createApi();

    const res = await issue(bearer(editToken));
    const body = (await res.json()) as { ticket: string; role: string };

    assert.equal(res.status, 200);
    assert.equal(body.role, 'edit');
    assert.ok(body.ticket.length > 0);
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
  });

  test('modify トークンで、modify の権限のチケットの発行に成功。', async () => {
    const { issue, modifyToken } = await createApi();

    const res = await issue(bearer(modifyToken));

    assert.equal(res.status, 200);
    assert.equal(((await res.json()) as { role: string }).role, 'modify');
  });

  test('認証が無い要求は 401、誤ったトークンは 403 で拒否。', async () => {
    const { issue } = await createApi();

    assert.equal((await issue({})).status, 401);
    assert.equal((await issue(bearer(`pt_edt_${'x'.repeat(43)}`))).status, 403);
  });

  test('パスコード保護の文書でも、トークンの持ち主はチケットの発行に成功。', async () => {
    const { issue, modifyToken } = await createApi('protected');

    assert.equal((await issue(bearer(modifyToken))).status, 200);
  });

  test('凍結された文書は、チケットを発行せず 403 で拒否。', async () => {
    const { issue, editToken, sqlite, id } = await createApi();
    sqlite
      .prepare("UPDATE documents SET status = 'suspended' WHERE id = ?")
      .run(id);

    assert.equal((await issue(bearer(editToken))).status, 403);
  });
});

describe('同時編集の WebSocket の昇格', () => {
  test('有効なチケットで、部屋へ要求を渡し、文書の情報はサーバーの値で上書き。', async () => {
    const { id, issue, upgrade, editToken, forwarded } = await createApi();
    const { ticket } = (await (await issue(bearer(editToken))).json()) as {
      ticket: string;
    };

    const res = await upgrade(ticket, {
      [COLLAB_CONTENT_KEY_HEADER]: 'forged',
      'x-collab-read-only': '1',
    });

    assert.equal(res.status, 200);
    assert.equal(forwarded.length, 1);
    const headers = forwarded[0]!.headers;
    assert.notEqual(headers.get(COLLAB_CONTENT_KEY_HEADER), 'forged');
    assert.match(headers.get(COLLAB_CONTENT_KEY_HEADER) ?? '', /content\.md$/);
    assert.equal(headers.get('x-collab-read-only'), '0');
    assert.equal(headers.get('x-collab-document-id'), id);
  });

  test('昇格の要求でない場合は 426 で拒否。', async () => {
    const { id, issue, editToken, request } = await createApi();
    const { ticket } = (await (await issue(bearer(editToken))).json()) as {
      ticket: string;
    };

    const res = await request(
      'GET',
      `/api/documents/${id}/collab?ticket=${ticket}`,
    );

    assert.equal(res.status, 426);
  });

  test('チケットが無い、壊れている、別の文書のものは 401 で拒否し、部屋へ渡さない。', async () => {
    const first = await createApi();
    const second = await createApi();
    const { ticket } = (await (
      await second.issue(bearer(second.editToken))
    ).json()) as { ticket: string };

    assert.equal((await first.upgrade(null)).status, 401);
    assert.equal((await first.upgrade('壊れた')).status, 401);
    assert.equal((await first.upgrade(ticket)).status, 401);
    assert.equal(first.forwarded.length, 0);
  });

  test('パスコードを変更すると、発行済みのチケットは無効になる。', async () => {
    const { id, issue, upgrade, modifyToken, sqlite, forwarded } =
      await createApi('protected');
    const { ticket } = (await (await issue(bearer(modifyToken))).json()) as {
      ticket: string;
    };
    sqlite
      .prepare('UPDATE documents SET passcode_hash = ? WHERE id = ?')
      .run('別のハッシュ', id);

    assert.equal((await upgrade(ticket)).status, 401);
    assert.equal(forwarded.length, 0);
  });

  test('削除された文書は 404 で拒否。', async () => {
    const { id, issue, upgrade, editToken, sqlite } = await createApi();
    const { ticket } = (await (await issue(bearer(editToken))).json()) as {
      ticket: string;
    };
    sqlite
      .prepare("UPDATE documents SET status = 'deleted' WHERE id = ?")
      .run(id);

    assert.equal((await upgrade(ticket)).status, 404);
  });

  test('許可されていないオリジンからの要求は 403 で拒否。', async () => {
    const { issue, upgrade, editToken, forwarded } = await createApi();
    const { ticket } = (await (await issue(bearer(editToken))).json()) as {
      ticket: string;
    };

    const res = await upgrade(ticket, { Origin: 'https://evil.example' });

    assert.equal(res.status, 403);
    assert.equal(forwarded.length, 0);
  });
});
