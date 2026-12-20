/**
 * 公開範囲とパスコードの変更が `edit` 権限に限られることと、変更後の閲覧トークンの扱いの検査。
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import test, { describe } from 'node:test';
import {
  AUTH_SESSION_COOKIE_NAME,
  type DocumentCommitResponse,
  type DocumentVerifyPasscodeResponse,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { hashPat } from '../src/lib/auth/pat.ts';
import { createSessionToken } from '../src/lib/auth/session.ts';
import { documentsRouter } from '../src/routes/documents.ts';
import type { AppEnv } from '../src/types.ts';

/** 文書の所有者の PAT。 */
const OWNER_PAT = `pmd_pat_${'a'.repeat(43)}`;

/** レート制限のキーを要求ごとに分けるための連番。 */
let clientNumber = 0;

/**
 * 全マイグレーションを適用した SQLite を D1 の形で包み、API を呼ぶ手段を返す。
 *
 * R2 は、すべてのキーに本文が存在するものとして扱う。
 * `hooks.onHead` は、認可の後で D1 を書き換える前の、R2 の確認の時点で呼ぶ。
 */
function createApi() {
  const sqlite = new DatabaseSync(':memory:');
  const migrations = new URL('../migrations/', import.meta.url);
  for (const name of readdirSync(migrations).sort()) {
    sqlite.exec(readFileSync(new URL(name, migrations), 'utf8'));
  }

  const db = {
    prepare(query: string) {
      let params: SQLInputValue[] = [];
      const run = () => {
        const result = sqlite.prepare(query).run(...params);
        return { meta: { changes: Number(result.changes) } };
      };
      return {
        bind(...values: SQLInputValue[]) {
          params = values;
          return this;
        },
        runSync: run,
        async first() {
          return sqlite.prepare(query).get(...params) ?? null;
        },
        async all() {
          return { results: sqlite.prepare(query).all(...params) };
        },
        async run() {
          return run();
        },
      };
    },
    async batch(statements: Array<{ runSync: () => unknown }>) {
      return statements.map((statement) => statement.runSync());
    },
  } as unknown as D1Database;

  const hooks = { onHead: () => {} };
  const bucket = {
    head: async () => {
      hooks.onHead();
      return { size: 100, httpMetadata: { contentType: 'text/markdown' } };
    },
    get: async () => ({
      body: '# 本文',
      httpMetadata: { contentType: 'text/markdown' },
      text: async () => '# 本文',
    }),
    put: async () => ({}),
    delete: async () => {},
  };

  const app = new Hono<AppEnv>();
  app.route('/api/documents', documentsRouter);
  const env = { DB: db, BUCKET: bucket, JWT_SECRET: 'test-jwt-secret' };

  const send = (
    method: string,
    path: string,
    body: unknown,
    headers: Record<string, string> = {},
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
        body: JSON.stringify(body),
      },
      env,
    );
  };

  /** 保存済みの文書の、保護の設定とタイトルを返す。 */
  const row = (id: string) =>
    sqlite
      .prepare(
        'SELECT title, visibility, passcode_hash FROM documents WHERE id = ?',
      )
      .get(id);

  /** 保存済みの本文の R2 キーを返す。 */
  const contentKey = (id: string) =>
    sqlite.prepare('SELECT content_r2_key FROM documents WHERE id = ?').get(id)
      ?.content_r2_key;

  return { sqlite, hooks, send, row, contentKey };
}

/** パスコード保護の文書を登録し、各トークンと更新を要求する関数を返す。 */
async function commitProtected() {
  const api = createApi();
  const res = await api.send('POST', '/api/documents', {
    title: '更新前',
    contentR2Key: `exp-7d/uploads/${crypto.randomUUID()}/content.md`,
    expiration: '7days',
    visibility: 'protected',
    passcode: 'initial-pass',
  });
  assert.equal(res.status, 201);
  const { id, editToken, modifyToken } =
    (await res.json()) as DocumentCommitResponse;

  /** 指定した認証ヘッダーで、タイトルと追加の項目を更新する。 */
  const update = (
    headers: Record<string, string>,
    fields: Record<string, unknown> = {},
  ) =>
    api.send(
      'PUT',
      `/api/documents/${id}`,
      {
        title: '更新後',
        contentR2Key: `exp-7d/uploads/${crypto.randomUUID()}/content.md`,
        ...fields,
      },
      headers,
    );

  return { ...api, id, editToken, modifyToken, update };
}

/** Bearer トークンの認証ヘッダーを返す。 */
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

describe('公開範囲とパスコードの変更の権限', () => {
  test('modify トークンによる公開範囲の変更は 403 で拒否し、文書を変更しない。', async () => {
    const { id, modifyToken, update, row, contentKey } =
      await commitProtected();
    const before = row(id);
    const keyBefore = contentKey(id);

    const res = await update(bearer(modifyToken), { visibility: 'public' });

    assert.equal(res.status, 403);
    assert.deepEqual(row(id), before);
    assert.equal(contentKey(id), keyBefore);
  });

  test('所有者の PAT による公開範囲の変更に成功。', async () => {
    const { sqlite, id, update, row } = await commitProtected();
    sqlite
      .prepare(
        `UPDATE documents SET owner_provider = ?, owner_user_id = ?
         WHERE id = ?`,
      )
      .run('github', 'owner', id);
    sqlite
      .prepare(
        `INSERT INTO user_api_tokens
           (id, user_id, name, token_hash, token_last4, scopes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        'owner',
        'github:owner',
        'テスト',
        await hashPat(OWNER_PAT),
        OWNER_PAT.slice(-4),
        '["documents:write"]',
        new Date().toISOString(),
      );

    const res = await update(bearer(OWNER_PAT), { visibility: 'public' });

    assert.equal(res.status, 200);
    assert.equal(row(id)?.visibility, 'public');
  });

  test('modify トークンによるパスコードの指定は、空白だけでも 403 で拒否。', async () => {
    const { id, modifyToken, update, row } = await commitProtected();
    const before = row(id);

    for (const fields of [
      { passcode: 'changed-pass' },
      { passcode: '    ' },
      { visibility: 'protected' },
      { visibility: 'protected', passcode: 'changed-pass' },
    ]) {
      const res = await update(bearer(modifyToken), fields);

      assert.equal(res.status, 403, JSON.stringify(fields));
      assert.deepEqual(row(id), before);
    }
  });

  test('modify トークンによる本文の更新は成功し、保護の設定を維持。', async () => {
    const { id, modifyToken, update, row } = await commitProtected();
    const before = row(id);

    const res = await update(bearer(modifyToken));

    assert.equal(res.status, 200);
    assert.deepEqual({ ...row(id) }, { ...before, title: '更新後' });
  });

  test('更新の処理中に変わった保護の設定は、modify の本文の更新で戻らない。', async () => {
    const { sqlite, hooks, id, modifyToken, update, row } =
      await commitProtected();
    hooks.onHead = () => {
      sqlite
        .prepare('UPDATE documents SET passcode_hash = ? WHERE id = ?')
        .run('changed-by-owner', id);
    };

    const res = await update(bearer(modifyToken));

    assert.equal(res.status, 200);
    assert.equal(row(id)?.passcode_hash, 'changed-by-owner');
  });

  test('edit トークンによる公開範囲とパスコードの変更に成功。', async () => {
    const { send, id, editToken, update, row } = await commitProtected();

    const changed = await update(bearer(editToken), {
      passcode: 'changed-pass',
    });
    assert.equal(changed.status, 200);
    const verified = await send(
      'POST',
      `/api/documents/${id}/verify-passcode`,
      { passcode: 'changed-pass' },
    );
    assert.equal(verified.status, 200);

    const published = await update(bearer(editToken), { visibility: 'public' });
    assert.equal(published.status, 200);
    assert.equal(row(id)?.visibility, 'public');
    assert.equal(row(id)?.passcode_hash, null);
  });

  test('所有者のセッションによる公開範囲の変更に成功。', async () => {
    const { sqlite, id, update, row } = await commitProtected();
    sqlite
      .prepare(
        `UPDATE documents SET owner_provider = ?, owner_user_id = ?
         WHERE id = ?`,
      )
      .run('github', 'owner', id);
    const { token } = await createSessionToken(
      {
        provider: 'github',
        providerUserId: 'owner',
        username: 'owner',
        avatarUrl: null,
      },
      'test-jwt-secret',
    );

    const res = await update(
      { Cookie: `${AUTH_SESSION_COOKIE_NAME}=${token}` },
      { visibility: 'public' },
    );

    assert.equal(res.status, 200);
    assert.equal(row(id)?.visibility, 'public');
  });
});

describe('保護の設定を変えた後の閲覧トークン', () => {
  test('公開してから同じパスコードで保護し直すと、以前の閲覧トークンは 401 で拒否。', async () => {
    const { send, id, editToken, update } = await commitProtected();

    /** 登録時のパスコードで解錠し、閲覧トークンを返す。 */
    const unlock = async () => {
      const res = await send('POST', `/api/documents/${id}/verify-passcode`, {
        passcode: 'initial-pass',
      });
      assert.equal(res.status, 200);
      const { token } = (await res.json()) as DocumentVerifyPasscodeResponse;
      assert.ok(token, '閲覧トークンが応答に含まれていません。');
      return token;
    };
    /** 閲覧トークンで本文を要求し、状態コードを返す。 */
    const read = async (token: string) =>
      (await send('GET', `/api/documents/${id}`, undefined, bearer(token)))
        .status;

    const oldToken = await unlock();
    assert.equal(await read(oldToken), 200);

    for (const fields of [
      { visibility: 'public' },
      { visibility: 'protected', passcode: 'initial-pass' },
    ]) {
      const res = await update(bearer(editToken), fields);
      assert.equal(res.status, 200, JSON.stringify(fields));
    }

    assert.equal(await read(oldToken), 401);
    assert.equal(await read(await unlock()), 200);
  });
});
