/**
 * 同時編集の入口 (チケットの発行と WebSocket の昇格) の検査。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  COLLAB_DAILY_ROOM_SECONDS_LIMIT,
  COLLAB_ERROR_DAILY_LIMIT,
  COLLAB_ERROR_ROOMS_FULL,
  COLLAB_MAX_ROOMS,
  MAX_ATTACHMENTS_PER_DOCUMENT,
  MAX_TOTAL_FILE_SIZE,
  type DocumentCommitResponse,
} from '@patto-md/shared';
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
async function createApi(
  visibility: 'public' | 'protected' = 'public',
  /** 本文以外のキーの実体。省略したキーは、実体が無いものとして扱う。 */
  objects: Record<string, { size: number; contentType: string }> = {},
) {
  const { db, sqlite } = createSqliteD1();
  const bucket = {
    head: async (key: string) => {
      const object = objects[key];
      return object
        ? {
            size: object.size,
            httpMetadata: { contentType: object.contentType },
          }
        : key.endsWith('content.md')
          ? { size: 100, httpMetadata: { contentType: 'text/markdown' } }
          : null;
    },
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
      ...(visibility === 'protected' ? { passcode: 'secret-pass' } : {}),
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

describe('同時編集の部屋の数の上限', () => {
  /** 他の文書を、同時編集中の状態で用意する。 */
  function occupyRooms(
    sqlite: Awaited<ReturnType<typeof createApi>>['sqlite'],
    count: number,
    until: string,
  ) {
    for (let index = 0; index < count; index++) {
      sqlite
        .prepare(
          `INSERT INTO documents (id, title, content_r2_key, status, collab_until, created_at, updated_at)
           VALUES (?, 't', ?, 'published', ?, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
        )
        .run(
          `busy-room-${index}`,
          `exp-7d/uploads/busy-${index}/content.md`,
          until,
        );
    }
  }

  const future = () => new Date(Date.now() + 5 * 60_000).toISOString();

  test('部屋の数が上限に達していると、新しい部屋のチケットは 503 と専用の種別で断る。', async () => {
    const { issue, editToken, sqlite } = await createApi();
    occupyRooms(sqlite, COLLAB_MAX_ROOMS, future());

    const res = await issue(bearer(editToken));
    const body = (await res.json()) as {
      error: { code: string; message: string };
    };

    assert.equal(res.status, 503);
    assert.equal(body.error.code, COLLAB_ERROR_ROOMS_FULL);
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
  });

  test('上限の手前であれば、チケットを発行する。', async () => {
    const { issue, editToken, sqlite } = await createApi();
    occupyRooms(sqlite, COLLAB_MAX_ROOMS - 1, future());

    assert.equal((await issue(bearer(editToken))).status, 200);
  });

  test('動いている部屋への参加は、上限に達していても許可する。', async () => {
    const { issue, editToken, sqlite, id } = await createApi();
    occupyRooms(sqlite, COLLAB_MAX_ROOMS, future());
    sqlite
      .prepare('UPDATE documents SET collab_until = ? WHERE id = ?')
      .run(future(), id);

    assert.equal((await issue(bearer(editToken))).status, 200);
  });

  test('期限が切れた貸出は、部屋の数に数えない。', async () => {
    const { issue, editToken, sqlite } = await createApi();
    occupyRooms(
      sqlite,
      COLLAB_MAX_ROOMS,
      new Date(Date.now() - 60_000).toISOString(),
    );

    assert.equal((await issue(bearer(editToken))).status, 200);
  });
});

describe('同時編集の 1 日の稼働時間の上限', () => {
  /** 今日の稼働時間を記録する。 */
  function recordUsage(
    sqlite: Awaited<ReturnType<typeof createApi>>['sqlite'],
    seconds: number,
    day = new Date().toISOString().slice(0, 10),
  ) {
    sqlite
      .prepare(
        'INSERT INTO collab_usage_daily (day, room_seconds) VALUES (?, ?)',
      )
      .run(day, seconds);
  }

  test('上限に達していると、チケットは 503 と専用の種別で断る。', async () => {
    const { issue, editToken, sqlite } = await createApi();
    recordUsage(sqlite, COLLAB_DAILY_ROOM_SECONDS_LIMIT);

    const res = await issue(bearer(editToken));
    const body = (await res.json()) as { error: { code: string } };

    assert.equal(res.status, 503);
    assert.equal(body.error.code, COLLAB_ERROR_DAILY_LIMIT);
  });

  test('動いている部屋への参加も、上限に達していれば断る。', async () => {
    const { issue, editToken, sqlite, id } = await createApi();
    recordUsage(sqlite, COLLAB_DAILY_ROOM_SECONDS_LIMIT);
    sqlite
      .prepare('UPDATE documents SET collab_until = ? WHERE id = ?')
      .run(new Date(Date.now() + 60_000).toISOString(), id);

    assert.equal((await issue(bearer(editToken))).status, 503);
  });

  test('上限の手前、または前の日の記録であれば、チケットを発行する。', async () => {
    const { issue, editToken, sqlite } = await createApi();
    recordUsage(sqlite, COLLAB_DAILY_ROOM_SECONDS_LIMIT - 1);
    recordUsage(sqlite, COLLAB_DAILY_ROOM_SECONDS_LIMIT * 2, '2000-01-01');

    assert.equal((await issue(bearer(editToken))).status, 200);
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

describe('同時編集中の添付の登録', () => {
  /** 画像の添付の要求の本文を作る。 */
  const attachmentBody = (
    id: string,
    over: Partial<{
      id: string;
      fileName: string;
      fileSize: number;
      mimeType: string;
      r2Key: string;
    }> = {},
  ) => ({
    attachment: {
      id: crypto.randomUUID(),
      fileName: 'shot.png',
      fileSize: 2048,
      mimeType: 'image/png',
      r2Key: `exp-7d/uploads/${id}/shot.png`,
      ...over,
    },
  });

  /** 登録済みの添付の行数を数える。 */
  const countAttachments = (
    sqlite: Awaited<ReturnType<typeof createApi>>['sqlite'],
    id: string,
  ) =>
    (
      sqlite
        .prepare('SELECT COUNT(*) AS n FROM attachments WHERE document_id = ?')
        .get(id) as { n: number }
    ).n;

  const png = { size: 2048, contentType: 'image/png' };

  test('modify トークンで、実体のある画像の登録に成功し、本文は変えない。', async () => {
    const key = `exp-7d/uploads/${crypto.randomUUID()}/shot.png`;
    const { request, id, modifyToken, sqlite } = await createApi('public', {
      [key]: png,
    });
    const before = sqlite
      .prepare('SELECT updated_at, content_r2_key FROM documents WHERE id = ?')
      .get(id);

    const body = attachmentBody('x', { r2Key: key });
    const res = await request(
      'POST',
      `/api/documents/${id}/collab/attachments`,
      bearer(modifyToken),
      body,
    );

    assert.equal(res.status, 201);
    assert.deepEqual(await res.json(), { attachment: body.attachment });
    assert.equal(countAttachments(sqlite, id), 1);
    assert.deepEqual(
      sqlite
        .prepare(
          'SELECT updated_at, content_r2_key FROM documents WHERE id = ?',
        )
        .get(id),
      before,
    );
  });

  test('edit トークンでも登録に成功。パスコード保護の文書でも登録できる。', async () => {
    const key = `exp-7d/uploads/${crypto.randomUUID()}/shot.png`;
    const { request, id, editToken, sqlite } = await createApi('protected', {
      [key]: png,
    });

    const res = await request(
      'POST',
      `/api/documents/${id}/collab/attachments`,
      bearer(editToken),
      attachmentBody('x', { r2Key: key }),
    );

    assert.equal(res.status, 201);
    assert.equal(countAttachments(sqlite, id), 1);
  });

  test('認証が無い、または誤ったトークンの要求は拒否し、何も書き込まない。', async () => {
    const key = `exp-7d/uploads/${crypto.randomUUID()}/shot.png`;
    const { request, id, sqlite } = await createApi('public', { [key]: png });
    const path = `/api/documents/${id}/collab/attachments`;
    const body = attachmentBody('x', { r2Key: key });

    assert.equal((await request('POST', path, {}, body)).status, 401);
    assert.equal(
      (await request('POST', path, bearer(`pt_edt_${'z'.repeat(43)}`), body))
        .status,
      403,
    );
    assert.equal(countAttachments(sqlite, id), 0);
  });

  test('画像以外の型や、不正な形の要求は 400 で拒否。', async () => {
    const key = `exp-7d/uploads/${crypto.randomUUID()}/a.txt`;
    const { request, id, modifyToken } = await createApi('public', {
      [key]: { size: 2048, contentType: 'text/plain' },
    });
    const path = `/api/documents/${id}/collab/attachments`;

    const notImage = await request(
      'POST',
      path,
      bearer(modifyToken),
      attachmentBody('x', { r2Key: key, mimeType: 'text/plain' }),
    );
    const empty = await request('POST', path, bearer(modifyToken), {});

    assert.equal(notImage.status, 400);
    assert.equal(empty.status, 400);
  });

  test('実体が無い、または申告の大きさや型と違う場合は 400 で拒否。', async () => {
    const key = `exp-7d/uploads/${crypto.randomUUID()}/shot.png`;
    const { request, id, modifyToken, sqlite } = await createApi('public', {
      [key]: png,
    });
    const path = `/api/documents/${id}/collab/attachments`;

    const missing = await request(
      'POST',
      path,
      bearer(modifyToken),
      attachmentBody('x'),
    );
    const wrongSize = await request(
      'POST',
      path,
      bearer(modifyToken),
      attachmentBody('x', { r2Key: key, fileSize: 4096 }),
    );
    const wrongType = await request(
      'POST',
      path,
      bearer(modifyToken),
      attachmentBody('x', { r2Key: key, mimeType: 'image/jpeg' }),
    );

    assert.equal(missing.status, 400);
    assert.equal(wrongSize.status, 400);
    assert.equal(wrongType.status, 400);
    assert.equal(countAttachments(sqlite, id), 0);
  });

  test('文書の有効期限に合わないキー、移行前のキー、不正な形のキーは 400 で拒否。', async () => {
    const wrongPrefix = `exp-30d/uploads/${crypto.randomUUID()}/shot.png`;
    const { request, id, modifyToken } = await createApi('public', {
      [wrongPrefix]: png,
    });
    const path = `/api/documents/${id}/collab/attachments`;

    const mismatch = await request(
      'POST',
      path,
      bearer(modifyToken),
      attachmentBody('x', { r2Key: wrongPrefix }),
    );
    const invalid = await request(
      'POST',
      path,
      bearer(modifyToken),
      attachmentBody('x', { r2Key: '../secret.png' }),
    );

    const legacyKey = `temp/uploads/${crypto.randomUUID()}/shot.png`;
    const legacy = await request(
      'POST',
      path,
      bearer(modifyToken),
      attachmentBody('x', { r2Key: legacyKey }),
    );

    assert.equal(mismatch.status, 400);
    assert.equal(invalid.status, 400);
    assert.equal(legacy.status, 400);
  });

  test('添付の件数の上限に達している場合は 400 で拒否。', async () => {
    const key = `exp-7d/uploads/${crypto.randomUUID()}/shot.png`;
    const { request, id, modifyToken, sqlite } = await createApi('public', {
      [key]: png,
    });
    for (let index = 0; index < MAX_ATTACHMENTS_PER_DOCUMENT; index++) {
      sqlite
        .prepare(
          `INSERT INTO attachments (id, document_id, file_name, file_size, mime_type, r2_key, created_at)
           VALUES (?, ?, 'a.png', 1, 'image/png', ?, '2026-01-01T00:00:00.000Z')`,
        )
        .run(crypto.randomUUID(), id, `exp-7d/uploads/${index}/a.png`);
    }

    const res = await request(
      'POST',
      `/api/documents/${id}/collab/attachments`,
      bearer(modifyToken),
      attachmentBody('x', { r2Key: key }),
    );

    assert.equal(res.status, 400);
    assert.equal(countAttachments(sqlite, id), MAX_ATTACHMENTS_PER_DOCUMENT);
  });

  test('他の文書が参照するキーや、重複した ID は 409 で拒否し、行を増やさない。', async () => {
    const key = `exp-7d/uploads/${crypto.randomUUID()}/shot.png`;
    const { request, id, modifyToken, sqlite } = await createApi('public', {
      [key]: png,
    });
    const path = `/api/documents/${id}/collab/attachments`;
    sqlite
      .prepare(
        `INSERT INTO documents (id, title, content_r2_key, status, created_at, updated_at)
         VALUES ('OtherDoc0001', '別の文書', 'exp-7d/uploads/o/content.md', 'published', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
      )
      .run();
    sqlite
      .prepare(
        `INSERT INTO attachments (id, document_id, file_name, file_size, mime_type, r2_key, created_at)
         VALUES (?, 'OtherDoc0001', 'shot.png', 2048, 'image/png', ?, '2026-01-01T00:00:00.000Z')`,
      )
      .run(crypto.randomUUID(), key);

    const inUse = await request(
      'POST',
      path,
      bearer(modifyToken),
      attachmentBody('x', { r2Key: key }),
    );

    assert.equal(inUse.status, 409);
    assert.equal(countAttachments(sqlite, id), 0);

    // 同じ ID を 2 回登録する。
    const freeKey = `exp-7d/uploads/${crypto.randomUUID()}/b.png`;
    const second = await createApi('public', { [freeKey]: png });
    const duplicate = attachmentBody('x', { r2Key: freeKey });
    const url = `/api/documents/${second.id}/collab/attachments`;
    assert.equal(
      (await second.request('POST', url, bearer(second.modifyToken), duplicate))
        .status,
      201,
    );
    const again = await second.request(
      'POST',
      url,
      bearer(second.modifyToken),
      {
        attachment: { ...duplicate.attachment, r2Key: freeKey },
      },
    );
    assert.equal(again.status, 409);
  });

  test('同じ文書に登録済みのキーを、別の ID で重ねて登録すると 409 で拒否。', async () => {
    const key = `exp-7d/uploads/${crypto.randomUUID()}/shot.png`;
    const { request, id, modifyToken, sqlite } = await createApi('public', {
      [key]: png,
    });
    const path = `/api/documents/${id}/collab/attachments`;

    const first = await request(
      'POST',
      path,
      bearer(modifyToken),
      attachmentBody('x', { r2Key: key }),
    );
    const second = await request(
      'POST',
      path,
      bearer(modifyToken),
      attachmentBody('x', { r2Key: key }),
    );

    assert.equal(first.status, 201);
    assert.equal(second.status, 409);
    assert.equal(countAttachments(sqlite, id), 1);
  });

  test('添付の合計サイズの上限を超える場合は 400 で拒否。', async () => {
    const key = `exp-7d/uploads/${crypto.randomUUID()}/shot.png`;
    const { request, id, modifyToken, sqlite } = await createApi('public', {
      [key]: png,
    });
    sqlite
      .prepare(
        `INSERT INTO attachments (id, document_id, file_name, file_size, mime_type, r2_key, created_at)
         VALUES (?, ?, 'big.png', ?, 'image/png', 'exp-7d/uploads/big/big.png', '2026-01-01T00:00:00.000Z')`,
      )
      .run(crypto.randomUUID(), id, MAX_TOTAL_FILE_SIZE - 1000);

    const res = await request(
      'POST',
      `/api/documents/${id}/collab/attachments`,
      bearer(modifyToken),
      attachmentBody('x', { r2Key: key }),
    );

    assert.equal(res.status, 400);
    assert.equal(countAttachments(sqlite, id), 1);
  });

  test('凍結された文書への登録は拒否し、何も書き込まない。', async () => {
    const key = `exp-7d/uploads/${crypto.randomUUID()}/shot.png`;
    const { request, id, modifyToken, sqlite } = await createApi('public', {
      [key]: png,
    });
    sqlite
      .prepare("UPDATE documents SET status = 'suspended' WHERE id = ?")
      .run(id);

    const res = await request(
      'POST',
      `/api/documents/${id}/collab/attachments`,
      bearer(modifyToken),
      attachmentBody('x', { r2Key: key }),
    );

    assert.equal(res.status, 403);
    assert.equal(countAttachments(sqlite, id), 0);
  });
});
