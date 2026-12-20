/**
 * パスコードの前後の空白の扱いが、設定と照合の経路によらず同じであることの検査。
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import test, { describe } from 'node:test';
import type { DocumentCommitResponse } from '@patto-md/shared';
import { Hono } from 'hono';
import { hashPasscode } from '../src/lib/auth/passcode.ts';
import { hashPat } from '../src/lib/auth/pat.ts';
import { documentsRouter } from '../src/routes/documents.ts';
import { mcpRouter } from '../src/routes/mcp.ts';
import type { AppEnv } from '../src/types.ts';

/** MCP で文書を所有する利用者の PAT。 */
const OWNER_PAT = `pmd_pat_${'a'.repeat(43)}`;

/** MCP で文書を所有しない利用者の PAT。所有者はパスコードの照合を省くため、分ける。 */
const VISITOR_PAT = `pmd_pat_${'b'.repeat(43)}`;

/** レート制限のキーを要求ごとに分けるための連番。 */
let clientNumber = 0;

/**
 * 全マイグレーションを適用した SQLite を D1 の形で包み、API を呼ぶ手段を返す。
 *
 * R2 は、すべてのキーに本文が存在するものとして扱う。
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

  const bucket = {
    head: async () => ({
      size: 100,
      httpMetadata: { contentType: 'text/markdown' },
    }),
    get: async () => ({ text: async () => '# 本文' }),
    put: async () => undefined,
    delete: async () => undefined,
  };

  const app = new Hono<AppEnv>();
  app.route('/api/documents', documentsRouter);
  app.route('/api/mcp', mcpRouter);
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

  /** パスコード保護の文書を登録する。 */
  const commit = (passcode: string) =>
    send('POST', '/api/documents', {
      title: 'パスコードの空白テスト',
      contentR2Key: `exp-7d/uploads/${crypto.randomUUID()}/content.md`,
      expiration: '7days',
      visibility: 'protected',
      passcode,
    });

  /** パスコードを照合する。 */
  const verify = (id: string, passcode: string) =>
    send('POST', `/api/documents/${id}/verify-passcode`, { passcode });

  /** PAT を登録し、MCP のツールを呼ぶ関数を返す。 */
  const connectMcp = async (pat: string, providerUserId: string) => {
    sqlite
      .prepare(
        `INSERT INTO user_api_tokens
           (id, user_id, name, token_hash, token_last4, scopes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        providerUserId,
        `github:${providerUserId}`,
        'テスト',
        await hashPat(pat),
        pat.slice(-4),
        '["documents:read","documents:write"]',
        new Date().toISOString(),
      );

    return async (name: string, args: Record<string, unknown>) => {
      const res = await send(
        'POST',
        '/api/mcp',
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name, arguments: args },
        },
        { Authorization: `Bearer ${pat}` },
      );
      const { result } = (await res.json()) as {
        result: { content: Array<{ text: string }>; isError?: boolean };
      };
      return {
        isError: result.isError === true,
        text: result.content[0].text,
      };
    };
  };

  /** 保存済みの文書の ID を 1 件返す。 */
  const documentId = (): string =>
    String(sqlite.prepare('SELECT id FROM documents').get()?.id);

  return { send, commit, verify, connectMcp, documentId, sqlite };
}

/** 登録済みの文書を作り、パスコードの更新を要求する関数と ID を返す。 */
async function commitEditable(api: ReturnType<typeof createApi>) {
  const res = await api.commit('initial-pass');
  assert.equal(res.status, 201);
  const { id, editToken } = (await res.json()) as DocumentCommitResponse;

  const update = (passcode: string, visibility?: 'public' | 'protected') =>
    api.send(
      'PUT',
      `/api/documents/${id}`,
      {
        title: '更新後',
        contentR2Key: `exp-7d/uploads/${crypto.randomUUID()}/content.md`,
        passcode,
        visibility,
      },
      { Authorization: `Bearer ${editToken}` },
    );

  return { id, update };
}

describe('パスコードの前後の空白', () => {
  test('前後に空白を付けて登録した文書は、空白なしのパスコードで解錠に成功。', async () => {
    const { commit, verify } = createApi();
    const committed = await commit(' abcd1234 ');
    assert.equal(committed.status, 201);
    const { id } = (await committed.json()) as DocumentCommitResponse;

    assert.equal((await verify(id, 'abcd1234')).status, 200);
  });

  test('照合に指定したパスコードの前後の空白は無視。', async () => {
    const { commit, verify } = createApi();
    const committed = await commit('abcd1234');
    const { id } = (await committed.json()) as DocumentCommitResponse;

    assert.equal((await verify(id, '  abcd1234\u3000')).status, 200);
    assert.equal((await verify(id, '    ')).status, 400);
  });

  test('登録の長さは、空白を除いた値で検査。', async () => {
    const { commit } = createApi();

    assert.equal((await commit('abcd123 ')).status, 400);
    assert.equal((await commit('    ')).status, 400);
    assert.equal((await commit(` ${'a'.repeat(32)} `)).status, 201);
    assert.equal((await commit(` ${'a'.repeat(33)} `)).status, 400);
  });

  test('更新で設定したパスコードは、空白の有無によらず解錠に成功。', async () => {
    const api = createApi();
    const { id, update } = await commitEditable(api);

    assert.equal((await update(' changed-pass ')).status, 200);

    assert.equal((await api.verify(id, 'changed-pass')).status, 200);
    assert.equal((await api.verify(id, ' changed-pass ')).status, 200);
  });

  test('更新の長さは、空白を除いた値で検査。', async () => {
    const api = createApi();
    const { id, update } = await commitEditable(api);

    assert.equal((await update('abcd123 ')).status, 400);
    assert.equal((await update(` ${'a'.repeat(32)} `)).status, 200);
    assert.equal((await api.verify(id, 'a'.repeat(32))).status, 200);
    assert.equal((await update(` ${'b'.repeat(33)} `)).status, 400);
    assert.equal((await api.verify(id, 'a'.repeat(32))).status, 200);
  });

  test('公開の文書を、空白だけのパスコードで保護に変える更新は拒否。', async () => {
    const api = createApi();
    const { update } = await commitEditable(api);
    assert.equal((await update('', 'public')).status, 200);

    assert.equal((await update('    ', 'protected')).status, 400);
  });

  test('空白だけのパスコードの更新は、設定済みの値を維持。', async () => {
    const api = createApi();
    const { id, update } = await commitEditable(api);

    assert.equal((await update('    ')).status, 200);

    assert.equal((await api.verify(id, 'initial-pass')).status, 200);
  });
});

describe('MCP のパスコードの前後の空白', () => {
  test('公開、更新、取得のいずれも、空白を除いた値を使用。', async () => {
    const api = createApi();
    const owner = await api.connectMcp(OWNER_PAT, 'owner');
    const visitor = await api.connectMcp(VISITOR_PAT, 'visitor');

    const published = await owner('publish_document', {
      title: '公開',
      content: '# 本文',
      visibility: 'protected',
      passcode: ' abcd1234 ',
    });
    assert.equal(published.isError, false, published.text);
    const id = api.documentId();
    assert.equal((await api.verify(id, 'abcd1234')).status, 200);

    const updated = await owner('update_document', {
      id,
      content: '# 更新',
      visibility: 'protected',
      passcode: ' changed-pass ',
    });
    assert.equal(updated.isError, false, updated.text);
    assert.equal((await api.verify(id, 'changed-pass')).status, 200);

    const fetched = await visitor('get_document', {
      id,
      passcode: ' changed-pass ',
    });
    assert.equal(fetched.isError, false, fetched.text);
  });

  test('空白を除くと 8 文字に満たないパスコードは拒否。', async () => {
    const api = createApi();
    const owner = await api.connectMcp(OWNER_PAT, 'owner');

    for (const passcode of ['abcd123 ', '    ']) {
      const result = await owner('publish_document', {
        title: '公開',
        content: '# 本文',
        visibility: 'protected',
        passcode,
      });
      assert.equal(result.isError, true, result.text);
      assert.match(result.text, /パスコードは8文字以上/);
    }
  });

  test('更新と取得も、長さは空白を除いた値で検査。', async () => {
    const api = createApi();
    const owner = await api.connectMcp(OWNER_PAT, 'owner');
    const visitor = await api.connectMcp(VISITOR_PAT, 'visitor');
    const published = await owner('publish_document', {
      title: '公開',
      content: '# 本文',
      visibility: 'protected',
      passcode: ` ${'a'.repeat(32)} `,
    });
    assert.equal(published.isError, false, published.text);
    const id = api.documentId();

    for (const [passcode, updateMessage, fetchMessage] of [
      ['abcd123 ', /パスコードは8文字以上/, null],
      ['    ', /パスコードは8文字以上/, /パスコードを指定してください/],
      [
        ` ${'b'.repeat(33)} `,
        /パスコードは32文字以内/,
        /パスコードは32文字以内/,
      ],
    ] as const) {
      const updated = await owner('update_document', {
        id,
        content: '# 更新',
        visibility: 'protected',
        passcode,
      });
      assert.equal(updated.isError, true, updated.text);
      assert.match(updated.text, updateMessage);

      // 取得の下限は空でないことだけで、最小文字数は課さない。
      const fetched = await visitor('get_document', { id, passcode });
      assert.equal(fetched.isError, true, fetched.text);
      if (fetchMessage) {
        assert.match(fetched.text, fetchMessage);
      }
    }

    assert.equal((await api.verify(id, 'a'.repeat(32))).status, 200);
  });

  test('最小文字数を引き上げる前に設定した短いパスコードでも、取得と照合に成功。', async () => {
    const api = createApi();
    const owner = await api.connectMcp(OWNER_PAT, 'owner');
    const visitor = await api.connectMcp(VISITOR_PAT, 'visitor');
    const published = await owner('publish_document', {
      title: '公開',
      content: '# 本文',
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    assert.equal(published.isError, false, published.text);
    const id = api.documentId();
    api.sqlite
      .prepare('UPDATE documents SET passcode_hash = ? WHERE id = ?')
      .run(await hashPasscode('abcd'), id);

    const fetched = await visitor('get_document', { id, passcode: 'abcd' });

    assert.equal(fetched.isError, false, fetched.text);
    assert.equal((await api.verify(id, 'abcd')).status, 200);
  });
});
