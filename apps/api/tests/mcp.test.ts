import assert from 'node:assert/strict';
import test, { beforeEach, describe } from 'node:test';
import {
  generatePat,
  hashPat,
  MAX_ATTACHMENTS_PER_DOCUMENT,
  MAX_SINGLE_FILE_SIZE,
  MAX_TOTAL_FILE_SIZE,
  type UserApiTokenRecord,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { hashPasscode, verifyPasscode } from '../src/lib/auth/passcode.ts';
import { defaultCacheStore } from '../src/lib/http/rate-limit.ts';
import { mcpRouter } from '../src/routes/mcp.ts';
import type { AppEnv, AuthenticatedDocument } from '../src/types.ts';

// 公開と更新の回数の制限が、テスト間で持ち越されないようにする。
beforeEach(() => {
  defaultCacheStore.clear();
});

/** テスト用 PAT トークン(正規仕様のBase62 43文字エントロピー)。 */
const TEST_VALID_PAT_ALL = generatePat();
const TEST_VALID_PAT_READ_ONLY = generatePat();
const TEST_VALID_PAT_USER_B = generatePat();

/** テスト用ユーザー識別子。 */
const USER_A_ID = 'github:123456';
const USER_B_ID = 'github:999999';

/** テスト用 R2 モックストレージ。 */
function createMockR2Bucket() {
  const store = new Map<
    string,
    { body: string | Uint8Array; contentType?: string }
  >();

  /** `put` を受けたキーの記録。保存の有無を、最終状態ではなく呼び出しで検査するために使う。 */
  const putKeys: string[] = [];
  /** 注入する失敗。判定が真を返すキーの操作は、保存や削除をせずに送出する。 */
  const failures: {
    put: ((key: string) => boolean) | null;
    delete: ((key: string) => boolean) | null;
  } = { put: null, delete: null };

  return {
    _store: store,
    _putKeys: putKeys,
    _failures: failures,
    async head(key: string) {
      if (store.has(key)) {
        return { key };
      }
      return null;
    },
    async get(key: string) {
      const item = store.get(key);
      if (!item) {
        return null;
      }
      return {
        key,
        // 実際の R2 は本体をストリームで返す。このモックは `put` が受け付ける形のまま返す。
        body: item.body,
        httpMetadata: { contentType: item.contentType },
        customMetadata: undefined,
        text: async () =>
          typeof item.body === 'string'
            ? item.body
            : new TextDecoder().decode(item.body),
        arrayBuffer: async () => {
          if (typeof item.body === 'string') {
            return new TextEncoder().encode(item.body).buffer;
          }
          return item.body.buffer;
        },
      };
    },
    async put(
      key: string,
      value: string | ArrayBuffer | ArrayBufferView,
      options?: { httpMetadata?: { contentType?: string } },
    ) {
      putKeys.push(key);
      if (failures.put?.(key)) {
        throw new Error(`R2 の保存に失敗: ${key}`);
      }
      let body: string | Uint8Array;
      if (typeof value === 'string') {
        body = value;
      } else if (value instanceof Uint8Array) {
        body = value;
      } else if (value instanceof ArrayBuffer) {
        body = new Uint8Array(value);
      } else {
        body = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
      }
      store.set(key, {
        body,
        contentType: options?.httpMetadata?.contentType,
      });
      return { key };
    },
    async delete(key: string) {
      if (failures.delete?.(key)) {
        throw new Error(`R2 の削除に失敗: ${key}`);
      }
      store.delete(key);
    },
  };
}

/** テスト用 D1 モックデータベース。 */
function createMockD1Database(
  tokens: UserApiTokenRecord[] = [],
  initialDocs: AuthenticatedDocument[] = [],
) {
  const tokenStore = [...tokens];
  const docStore = [...initialDocs];
  /** フォルダの記録。`folder_id` を持つ文書の保護の継承の検査に使う。 */
  const folderStore: Array<Record<string, unknown>> = [];
  const attachmentStore: Array<{
    id: string;
    document_id: string;
    file_name: string;
    file_size: number;
    mime_type: string;
    r2_key: string;
    created_at: string;
  }> = [];

  /**
   * 注入する失敗と割り込み。
   *
   * - `batchError`: `batch` はどの文も実行せずに送出する
   * - `batchErrorAfterCommit`: `batch` はすべての文を実行した後に送出する
   * - `beforeBatch`: `batch` の文を実行する直前に呼ぶ。並行した別の操作の確定を再現する
   * - `afterBatch`: `batch` の文を実行した直後、`batchErrorAfterCommit` の送出より前に呼ぶ
   * - `documentReadError`: 文書の取得 (`FROM documents WHERE id = ?`) を送出させる
   */
  const state: {
    batchError: Error | null;
    batchErrorAfterCommit: Error | null;
    beforeBatch: (() => void) | null;
    afterBatch: (() => void) | null;
    documentReadError: Error | null;
  } = {
    batchError: null,
    batchErrorAfterCommit: null,
    beforeBatch: null,
    afterBatch: null,
    documentReadError: null,
  };

  /**
   * 文の末尾にある、読み取った時点から文書が変わっていない条件を評価する。
   * 条件 (`id`、`updated_at`、`status` の照合) を持たない文は、常に真とする。
   */
  function documentUnchanged(sql: string, params: unknown[]) {
    if (!sql.includes('updated_at = ? AND status = ?')) {
      return true;
    }
    // 同時編集の貸出の条件がある場合は、末尾に現在日時の引数が加わる。
    const hasLease = sql.includes('collab_until');
    const [id, updatedAt, status] = hasLease
      ? params.slice(-4, -1)
      : params.slice(-3);
    const now = hasLease ? (params[params.length - 1] as string) : null;
    return docStore.some(
      (d) =>
        d.id === id &&
        d.updated_at === updatedAt &&
        d.status === status &&
        (now === null ||
          !(d as { collab_until?: string | null }).collab_until ||
          (d as { collab_until: string }).collab_until <= now),
    );
  }

  /**
   * `UPDATE documents SET 列 = ?, ... WHERE id = ?` を、SQL の列名に従って反映する。
   * 列の並びに依存しないように、SET 句から列名を読み取る。
   */
  function applyDocumentUpdate(sql: string, params: unknown[]) {
    const setClause = sql.slice(
      sql.indexOf(' SET ') + ' SET '.length,
      sql.indexOf(' WHERE '),
    );
    const columns = [...setClause.matchAll(/(\w+) = \?/g)].map(
      (match) => match[1],
    );
    const id = params[columns.length] as string;
    const doc = docStore.find((d) => d.id === id) as
      Record<string, unknown> | undefined;
    if (!doc) {
      return;
    }
    columns.forEach((column, index) => {
      doc[column] = params[index];
    });
  }

  return {
    _tokenStore: tokenStore,
    _docStore: docStore,
    _folderStore: folderStore,
    _attachmentStore: attachmentStore,
    _state: state,

    prepare(query: string) {
      const sqlNormalized = query.replace(/\s+/g, ' ').trim();
      let boundParams: unknown[] = [];

      const stmt = {
        _query: sqlNormalized,
        _boundParams: boundParams,

        bind(...params: unknown[]) {
          boundParams = params;
          stmt._boundParams = params;
          return this;
        },

        async first<T = unknown>(): Promise<T | null> {
          // PAT ハッシュ照合クエリ。
          if (
            sqlNormalized.includes('FROM user_api_tokens WHERE token_hash = ?')
          ) {
            const hash = boundParams[0] as string;
            const found = tokenStore.find((t) => t.token_hash === hash);
            return (found as unknown as T) ?? null;
          }

          // フォルダ取得クエリ。
          if (sqlNormalized.includes('FROM folders WHERE id = ?')) {
            const id = boundParams[0] as string;
            const found = folderStore.find((f) => f.id === id);
            return (found as unknown as T) ?? null;
          }

          // ドキュメント取得クエリ。
          if (sqlNormalized.includes('FROM documents WHERE id = ?')) {
            if (state.documentReadError) {
              throw state.documentReadError;
            }
            const id = boundParams[0] as string;
            const found = docStore.find((d) => d.id === id);
            return (found as unknown as T) ?? null;
          }

          return null;
        },

        async all<T = unknown>(): Promise<{ results: T[] }> {
          // 添付ファイル取得クエリ。
          if (
            sqlNormalized.includes('FROM attachments WHERE document_id = ?')
          ) {
            const docId = boundParams[0] as string;
            const list = attachmentStore.filter((a) => a.document_id === docId);
            return { results: list as unknown as T[] };
          }

          // 文書または添付が参照するキーの取得クエリ (`findReferencedR2Keys`)。
          if (sqlNormalized.includes('json_each')) {
            const keys = JSON.parse(boundParams[0] as string) as string[];
            const referenced = keys.filter(
              (key) =>
                docStore.some((d) => d.content_r2_key === key) ||
                attachmentStore.some((a) => a.r2_key === key),
            );
            return {
              results: referenced.map((key) => ({ r2_key: key })) as T[],
            };
          }

          return { results: [] };
        },

        async run(): Promise<{ success: boolean }> {
          // last_used_at 更新。
          if (
            sqlNormalized.includes(
              'UPDATE user_api_tokens SET last_used_at = ?',
            )
          ) {
            const lastUsedAt = boundParams[0] as string;
            const id = boundParams[1] as string;
            const token = tokenStore.find((t) => t.id === id);
            if (token) {
              token.last_used_at = lastUsedAt;
            }
            return { success: true };
          }

          // ドキュメント更新。
          if (sqlNormalized.includes('UPDATE documents SET')) {
            applyDocumentUpdate(sqlNormalized, boundParams);
            return { success: true };
          }

          return { success: true };
        },
      };

      return stmt;
    },

    async batch(
      statements: Array<{ _query: string; _boundParams: unknown[] }>,
    ) {
      if (state.batchError) {
        throw state.batchError;
      }
      state.beforeBatch?.();
      const results: Array<{ meta: { changes: number } }> = [];
      for (const statement of statements) {
        const params = statement._boundParams || [];
        const sql = statement._query || '';

        if (!documentUnchanged(sql, params)) {
          results.push({ meta: { changes: 0 } });
          continue;
        }
        results.push({ meta: { changes: 1 } });

        if (sql.includes('INSERT INTO documents')) {
          const [
            id,
            title,
            description,
            content_r2_key,
            expires_at,
            edit_token_hash,
            modify_token_hash,
            visibility,
            passcode_hash,
            owner_user_id,
            owner_provider,
            created_at,
            updated_at,
          ] = params as [
            string,
            string,
            string | null,
            string,
            string | null,
            string | null,
            string | null,
            string,
            string | null,
            string | null,
            string | null,
            string,
            string,
          ];

          docStore.push({
            id,
            title,
            description,
            content_r2_key,
            status: 'published',
            expires_at,
            edit_token_hash,
            modify_token_hash,
            visibility: visibility as AuthenticatedDocument['visibility'],
            passcode_hash,
            owner_user_id,
            owner_provider:
              owner_provider as AuthenticatedDocument['owner_provider'],
            created_at,
            updated_at,
          });
        } else if (sql.includes('INSERT INTO attachments')) {
          const [
            id,
            document_id,
            file_name,
            file_size,
            mime_type,
            r2_key,
            created_at,
          ] = params as [
            string,
            string,
            string,
            number,
            string,
            string,
            string,
          ];

          attachmentStore.push({
            id,
            document_id,
            file_name,
            file_size,
            mime_type,
            r2_key,
            created_at,
          });
        } else if (sql.includes('UPDATE documents SET')) {
          applyDocumentUpdate(sql, params);
        } else if (sql.includes('DELETE FROM attachments WHERE id = ?')) {
          const [attId] = params as [string];
          const idx = attachmentStore.findIndex((a) => a.id === attId);
          if (idx !== -1) {
            attachmentStore.splice(idx, 1);
          }
        }
      }
      state.afterBatch?.();
      if (state.batchErrorAfterCommit) {
        throw state.batchErrorAfterCommit;
      }
      return results;
    },
  };
}

/** テスト用 Hono アプリケーションを構築する。 */
function createTestApp(
  mockDb: ReturnType<typeof createMockD1Database>,
  mockR2: ReturnType<typeof createMockR2Bucket>,
) {
  const app = new Hono<AppEnv>();

  app.use('*', async (c, next) => {
    c.env = {
      ...c.env,
      DB: mockDb as unknown as D1Database,
      BUCKET: mockR2 as unknown as R2Bucket,
      FRONTEND_ORIGIN: 'https://test.patto-md.com',
    };
    await next();
  });

  app.route('/api/mcp', mcpRouter);
  app.route('/mcp', mcpRouter);

  return app;
}

describe('MCP エンドポイント認証および HTTP レベル検証', () => {
  let app: Hono<AppEnv>;

  test('テスト用データベースとアプリの初期化。', async () => {
    const tokenAllHash = await hashPat(TEST_VALID_PAT_ALL);
    const mockDb = createMockD1Database([
      {
        id: 'token-1',
        user_id: USER_A_ID,
        name: 'Claude Desktop',
        token_hash: tokenAllHash,
        token_last4: '2345',
        scopes: '["documents:read","documents:write"]',
        expires_at: null,
        last_used_at: null,
        created_at: new Date().toISOString(),
      },
    ]);
    const mockR2 = createMockR2Bucket();
    app = createTestApp(mockDb, mockR2);
  });

  test('認証ヘッダーなしの `POST` で 401 Unauthorized を返却すること。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
      }),
    });

    assert.strictEqual(res.status, 401);
    const body = (await res.json()) as { error: { message: string } };
    assert.strictEqual(body.error.message.includes('PATトークン'), true);
  });

  test('無効なトークンでの `POST` で 401 Unauthorized を返却すること。', async () => {
    const res = await app.request('/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer pmd_pat_invalidinvalidinvalidinvalidinvalid12',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
      }),
    });

    assert.strictEqual(res.status, 401);
  });

  test('`GET` リクエストに対して 405 Method Not Allowed を返却すること。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
      },
    });

    assert.strictEqual(res.status, 405);
  });
});

describe('MCP プロトコル・ハンドシェイクおよびツール一覧検証', () => {
  let app: Hono<AppEnv>;

  test('セットアップと初期化。', async () => {
    const tokenAllHash = await hashPat(TEST_VALID_PAT_ALL);
    const mockDb = createMockD1Database([
      {
        id: 'token-1',
        user_id: USER_A_ID,
        name: 'Cursor IDE',
        token_hash: tokenAllHash,
        token_last4: '2345',
        scopes: '["documents:read","documents:write"]',
        expires_at: null,
        last_used_at: null,
        created_at: new Date().toISOString(),
      },
    ]);
    const mockR2 = createMockR2Bucket();
    app = createTestApp(mockDb, mockR2);
  });

  test('`initialize` リクエストで 200 とサーバーケイパビリティが返却されること。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'test-client', version: '1.0' },
        },
      }),
    });

    assert.strictEqual(res.status, 200);
    const json = (await res.json()) as {
      result: { serverInfo: { name: string }; protocolVersion: string };
    };
    assert.strictEqual(json.result.serverInfo.name, 'patto-md');
  });

  test('`initialize` の応答に、運用規律の指示が含まれること。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'test-client', version: '1.0' },
        },
      }),
    });

    const json = (await res.json()) as { result: { instructions?: string } };
    const instructions = json.result.instructions ?? '';
    assert.match(instructions, /原則として有効期限付き/);
    assert.match(instructions, /無期限の文書を update_document で更新する前に/);
    assert.match(instructions, /delete_document は元に戻せません/);
    assert.match(instructions, /原本は、patto-md ではなく、ローカルの Git/);
    assert.match(
      instructions,
      /猶予の期間\(7 日\)内に限り、所有者とフォルダの所有者が取得できます/,
    );
    assert.match(instructions, /削除は、期限に関係なく/);
    assert.match(
      instructions,
      /フォルダは、人間が必要と認めた場合に manage_folder で作成/,
    );
    assert.match(
      instructions,
      /manage_folder でできるのは、作成\(parentId で子フォルダも作れます\)と、名前と説明の変更だけ/,
    );
    assert.match(instructions, /作成と変更の前に、名前、説明、公開範囲/);
    assert.match(instructions, /更新案の元にした取得の「更新日時」/);
    assert.match(instructions, /expectedUpdatedAt に指定/);
    assert.match(instructions, /手元の原稿から更新する場合/);
    assert.match(
      instructions,
      /指定しない更新は、取得の後の更新を検知せず、上書き/,
    );
    assert.match(
      instructions,
      /人間が内容を承認して無期限にした後に、元の文書を削除/,
    );
    assert.match(
      instructions,
      /画像を images で渡し直して公開してから、元を削除/,
    );
    assert.match(instructions, /無期限で公開し直します/);
    assert.match(
      instructions,
      /他の利用者のフォルダの ID は、その利用者から受け取ります/,
    );
    assert.match(instructions, /期限の延長\(再公開\)は、MCP にはありません/);
  });

  test('`tools/list` の説明に、運用規律が含まれること。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    });

    const json = (await res.json()) as {
      result: { tools: Array<{ name: string; description: string }> };
    };
    const descriptionOf = (name: string) =>
      json.result.tools.find((tool) => tool.name === name)?.description ?? '';
    assert.match(descriptionOf('publish_document'), /原則として有効期限付き/);
    assert.match(
      descriptionOf('publish_document'),
      /無期限\(never\)は、人間が/,
    );
    assert.match(
      descriptionOf('update_document'),
      /人間に確認するか、更新案を下書きとして提示/,
    );
    assert.match(
      descriptionOf('update_document'),
      /更新案の元にした取得の「更新日時」を expectedUpdatedAt に指定/,
    );
    assert.match(
      descriptionOf('update_document'),
      /拒否されたら、取得し直して他の更新を反映し/,
    );
    assert.match(
      descriptionOf('update_document'),
      /自分が所有するドキュメントのみ/,
    );
    assert.match(
      descriptionOf('update_document'),
      /同時編集中の文書は、本文を更新できず/,
    );
    assert.match(descriptionOf('manage_folder'), /公開範囲の既定が unlisted/);
    assert.match(
      descriptionOf('manage_folder'),
      /公開範囲の変更、パスコード保護、投稿の受け付け、URL\(slug\)と別名の変更、移動、削除はできません/,
    );
    assert.match(
      descriptionOf('manage_folder'),
      /名前、説明、公開範囲\(public は公開の一覧に載り、MCP からは戻せません\)を人間に確認/,
    );
    assert.match(descriptionOf('delete_document'), /元に戻せません/);
    assert.match(descriptionOf('delete_document'), /confirm に true/);
  });

  test('`tools/list` リクエストで `publish_document`, `update_document`, `get_document`, `list_documents`, `list_folders`, `manage_folder`, `delete_document`, `whoami` が返却されること。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/list',
      }),
    });

    assert.strictEqual(res.status, 200);
    const json = (await res.json()) as {
      result: { tools: Array<{ name: string; description: string }> };
    };

    const toolNames = json.result.tools.map((t) => t.name);
    assert.strictEqual(toolNames.includes('publish_document'), true);
    assert.strictEqual(toolNames.includes('update_document'), true);
    assert.strictEqual(toolNames.includes('get_document'), true);
    assert.strictEqual(toolNames.includes('list_documents'), true);
    assert.strictEqual(toolNames.includes('list_folders'), true);
    assert.strictEqual(toolNames.includes('manage_folder'), true);
    assert.strictEqual(toolNames.includes('remove_folder_tag'), true);
    assert.strictEqual(toolNames.includes('delete_document'), true);
    assert.strictEqual(toolNames.includes('whoami'), true);
  });

  test('`whoami` ツールを呼び出してユーザーID、トークン名、認可スコープが返却されること。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'whoami',
          arguments: {},
        },
      }),
    });

    assert.strictEqual(res.status, 200);
    const json = (await res.json()) as {
      result: {
        content: Array<{ type: string; text: string }>;
        isError?: boolean;
      };
    };

    assert.strictEqual(json.result.isError, undefined);
    const text = json.result.content[0].text;
    assert.strictEqual(text.includes(USER_A_ID), true);
    assert.strictEqual(text.includes('Cursor IDE'), true);
    assert.strictEqual(text.includes('documents:read'), true);
    assert.strictEqual(text.includes('documents:write'), true);
  });
});

describe('MCP publish_document ツール', () => {
  let app: Hono<AppEnv>;
  let mockDb: ReturnType<typeof createMockD1Database>;
  let mockR2: ReturnType<typeof createMockR2Bucket>;

  test('セットアップ。', async () => {
    const tokenAllHash = await hashPat(TEST_VALID_PAT_ALL);
    const tokenReadOnlyHash = await hashPat(TEST_VALID_PAT_READ_ONLY);

    mockDb = createMockD1Database([
      {
        id: 'token-write',
        user_id: USER_A_ID,
        name: 'Claude Desktop',
        token_hash: tokenAllHash,
        token_last4: '2345',
        scopes: '["documents:read","documents:write"]',
        expires_at: null,
        last_used_at: null,
        created_at: new Date().toISOString(),
      },
      {
        id: 'token-read-only',
        user_id: USER_A_ID,
        name: 'Reader',
        token_hash: tokenReadOnlyHash,
        token_last4: '2345',
        scopes: '["documents:read"]',
        expires_at: null,
        last_used_at: null,
        created_at: new Date().toISOString(),
      },
    ]);
    mockR2 = createMockR2Bucket();
    app = createTestApp(mockDb, mockR2);
  });

  test('テキストのみの Markdown を正常に公開できること。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 10,
        method: 'tools/call',
        params: {
          name: 'publish_document',
          arguments: {
            title: 'MCP テストドキュメント',
            content: '# MCP タイトル\nこれはテスト本文です。',
            description: 'MCP 要約です。',
            expiration: '7days',
            visibility: 'unlisted',
          },
        },
      }),
    });

    assert.strictEqual(res.status, 200);
    const json = (await res.json()) as {
      result: {
        content: Array<{ type: string; text: string }>;
        isError?: boolean;
      };
    };

    assert.strictEqual(json.result.isError, undefined);
    const replyText = json.result.content[0].text;
    assert.strictEqual(
      replyText.includes('ドキュメントを正常に公開しました。'),
      true,
    );
    assert.strictEqual(replyText.includes('MCP テストドキュメント'), true);
    assert.strictEqual(
      replyText.includes('https://test.patto-md.com/p/'),
      true,
    );

    // D1 レコードの確認。
    assert.strictEqual(mockDb._docStore.length, 1);
    const createdDoc = mockDb._docStore[0];
    assert.strictEqual(createdDoc.title, 'MCP テストドキュメント');
    assert.strictEqual(createdDoc.owner_user_id, '123456');
    assert.strictEqual(createdDoc.owner_provider, 'github');
    assert.strictEqual(createdDoc.visibility, 'unlisted');

    // R2 本文の確認。
    const r2Content = await mockR2.get(createdDoc.content_r2_key);
    assert.notStrictEqual(r2Content, null);
    const r2Text = await r2Content!.text();
    assert.strictEqual(r2Text, '# MCP タイトル\nこれはテスト本文です。');
  });

  test('添付画像付きの Markdown を公開し、本文内パスが置換されること。', async () => {
    const sampleImageBase64 =
      Buffer.from('FakeImageDataPNG').toString('base64');

    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 11,
        method: 'tools/call',
        params: {
          name: 'publish_document',
          arguments: {
            title: '画像付きドキュメント',
            content: '# 構成図\n![構成](./images/arch.png)\n完了。',
            images: [
              {
                path: './images/arch.png',
                base64Data: sampleImageBase64,
                mimeType: 'image/png',
              },
            ],
          },
        },
      }),
    });

    assert.strictEqual(res.status, 200);
    const json = (await res.json()) as {
      result: {
        content: Array<{ type: string; text: string }>;
        isError?: boolean;
      };
    };
    assert.strictEqual(json.result.isError, undefined);

    // 添付ファイルが保存されていること。
    assert.strictEqual(mockDb._attachmentStore.length, 1);
    const attachment = mockDb._attachmentStore[0];
    assert.strictEqual(attachment.file_name, 'arch.png');
    assert.strictEqual(attachment.mime_type, 'image/png');

    // R2 に画像が保存されていること。
    const imgObj = await mockR2.get(attachment.r2_key);
    assert.notStrictEqual(imgObj, null);

    // 本文内の画像パスが /api/assets/ に置換されていること。
    const doc = mockDb._docStore[mockDb._docStore.length - 1];
    const r2Text = await (await mockR2.get(doc.content_r2_key))!.text();
    assert.strictEqual(
      r2Text.includes(`/api/assets/${attachment.r2_key}`),
      true,
    );
    // 画像と本文が突き合うため、警告を添えない。
    assert.strictEqual(json.result.content[0]!.text.includes('警告'), false);
  });

  test('本文から参照されない画像と、渡されていない画像を、応答の警告で知らせる。', async () => {
    const sampleImageBase64 =
      Buffer.from('FakeImageDataPNG').toString('base64');

    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 12,
        method: 'tools/call',
        params: {
          name: 'publish_document',
          arguments: {
            title: '画像の食い違い',
            content:
              '# 図\n\n![構成](images/arch.png)\n\n[元画像](other.png)\n',
            images: [
              {
                path: 'other.png',
                base64Data: sampleImageBase64,
                mimeType: 'image/png',
              },
            ],
          },
        },
      }),
    });

    assert.strictEqual(res.status, 200);
    const json = (await res.json()) as {
      result: {
        content: Array<{ type: string; text: string }>;
        isError?: boolean;
      };
    };
    assert.strictEqual(json.result.isError, undefined);
    const text = json.result.content[0]!.text;
    assert.match(
      text,
      /本文の画像の記法 \(!\[説明\]\(パス\)\) から参照されていません。.*HTML の <img> は置換しない.*: other\.png/,
    );
    assert.match(text, /images で渡されていません。.*: images\/arch\.png/);

    // 画像でないリンクのリンク先は置換しない。
    const doc = mockDb._docStore[mockDb._docStore.length - 1];
    const r2Text = await (await mockR2.get(doc.content_r2_key))!.text();
    assert.strictEqual(
      r2Text,
      '# 図\n\n![構成](images/arch.png)\n\n[元画像](other.png)\n',
    );
  });

  test('`documents:write` スコープを持たないトークンではエラーになること。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_READ_ONLY}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 12,
        method: 'tools/call',
        params: {
          name: 'publish_document',
          arguments: {
            title: 'スコープ不足テスト',
            content: '本文',
          },
        },
      }),
    });

    assert.strictEqual(res.status, 200);
    const json = (await res.json()) as {
      result: {
        content: Array<{ type: string; text: string }>;
        isError?: boolean;
      };
    };
    assert.strictEqual(json.result.isError, true);
    assert.strictEqual(
      json.result.content[0].text.includes('documents:write'),
      true,
    );
  });

  test('`visibility: protected` 指定時にパスコードが未指定の場合はエラーになること。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 13,
        method: 'tools/call',
        params: {
          name: 'publish_document',
          arguments: {
            title: 'パスコード未指定保護テスト',
            content: '保護本文',
            visibility: 'protected',
          },
        },
      }),
    });

    assert.strictEqual(res.status, 200);
    const json = (await res.json()) as {
      result: {
        content: Array<{ type: string; text: string }>;
        isError?: boolean;
      };
    };
    assert.strictEqual(json.result.isError, true);
    assert.strictEqual(
      json.result.content[0].text.includes('パスコード'),
      true,
    );
  });
});

describe('MCP get_document ツール', () => {
  let app: Hono<AppEnv>;
  let mockDb: ReturnType<typeof createMockD1Database>;
  let mockR2: ReturnType<typeof createMockR2Bucket>;

  const DOC_PUBLIC_ID = 'slugPublic01';
  const DOC_PROTECTED_ID = 'slugProtect1';
  const DOC_SUSPENDED_ID = 'slugSuspend1';

  test('セットアップ。', async () => {
    const tokenAllHash = await hashPat(TEST_VALID_PAT_ALL);
    const tokenUserBHash = await hashPat(TEST_VALID_PAT_USER_B);
    const passcodeHash = await hashPasscode('secretPass123');

    mockDb = createMockD1Database(
      [
        {
          id: 'token-a',
          user_id: USER_A_ID,
          name: 'User A PAT',
          token_hash: tokenAllHash,
          token_last4: '2345',
          scopes: '["documents:read","documents:write"]',
          expires_at: null,
          last_used_at: null,
          created_at: new Date().toISOString(),
        },
        {
          id: 'token-b',
          user_id: USER_B_ID,
          name: 'User B PAT',
          token_hash: tokenUserBHash,
          token_last4: '6789',
          scopes: '["documents:read","documents:write"]',
          expires_at: null,
          last_used_at: null,
          created_at: new Date().toISOString(),
        },
      ],
      [
        {
          id: DOC_PUBLIC_ID,
          title: '公開ドキュメント',
          description: '公開要約',
          content_r2_key: 'exp-7d/uploads/uuid-pub/content.md',
          status: 'published',
          expires_at: null,
          edit_token_hash: null,
          modify_token_hash: null,
          visibility: 'public',
          passcode_hash: null,
          owner_user_id: '123456',
          owner_provider: 'github',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        {
          id: DOC_PROTECTED_ID,
          title: '保護ドキュメント',
          description: '保護要約',
          content_r2_key: 'exp-7d/uploads/uuid-prot/content.md',
          status: 'published',
          expires_at: null,
          edit_token_hash: null,
          modify_token_hash: null,
          visibility: 'protected',
          passcode_hash: passcodeHash,
          owner_user_id: '123456',
          owner_provider: 'github',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        {
          id: DOC_SUSPENDED_ID,
          title: '凍結ドキュメント',
          description: '凍結要約',
          content_r2_key: 'exp-7d/uploads/uuid-susp/content.md',
          status: 'suspended',
          expires_at: null,
          edit_token_hash: null,
          modify_token_hash: null,
          visibility: 'public',
          passcode_hash: null,
          owner_user_id: '123456',
          owner_provider: 'github',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      ],
    );

    mockR2 = createMockR2Bucket();
    await mockR2.put(
      'exp-7d/uploads/uuid-pub/content.md',
      '# 公開ドキュメント本文\n内容です。',
    );
    await mockR2.put(
      'exp-7d/uploads/uuid-prot/content.md',
      '# 保護ドキュメント機密本文\n秘密情報です。',
    );

    app = createTestApp(mockDb, mockR2);
  });

  test('公開ドキュメントを正常に取得できること。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 20,
        method: 'tools/call',
        params: {
          name: 'get_document',
          arguments: {
            id: DOC_PUBLIC_ID,
          },
        },
      }),
    });

    assert.strictEqual(res.status, 200);
    const json = (await res.json()) as {
      result: {
        content: Array<{ type: string; text: string }>;
        isError?: boolean;
      };
    };

    assert.strictEqual(json.result.isError, undefined);
    const text = json.result.content[0].text;
    assert.strictEqual(text.includes('# 公開ドキュメント'), true);
    assert.strictEqual(text.includes('公開ドキュメント本文'), true);
  });

  test('保護ドキュメントを所有者本人がパスコードなしで取得できること(バイパス)。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`, // User A は所有者
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 21,
        method: 'tools/call',
        params: {
          name: 'get_document',
          arguments: {
            id: DOC_PROTECTED_ID,
          },
        },
      }),
    });

    assert.strictEqual(res.status, 200);
    const json = (await res.json()) as {
      result: {
        content: Array<{ type: string; text: string }>;
        isError?: boolean;
      };
    };
    assert.strictEqual(json.result.isError, undefined);
    assert.strictEqual(
      json.result.content[0].text.includes('秘密情報です。'),
      true,
    );
  });

  test('第三者がパスコード未指定で保護ドキュメントを取得しようとした場合エラーになること。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_USER_B}`, // User B は第三者
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 22,
        method: 'tools/call',
        params: {
          name: 'get_document',
          arguments: {
            id: DOC_PROTECTED_ID,
          },
        },
      }),
    });

    assert.strictEqual(res.status, 200);
    const json = (await res.json()) as {
      result: {
        content: Array<{ type: string; text: string }>;
        isError?: boolean;
      };
    };
    assert.strictEqual(json.result.isError, true);
    assert.strictEqual(
      json.result.content[0].text.includes('パスコードで保護'),
      true,
    );
  });

  test('第三者が正しいパスコードを指定して保護ドキュメントを取得できること。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_USER_B}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 23,
        method: 'tools/call',
        params: {
          name: 'get_document',
          arguments: {
            id: DOC_PROTECTED_ID,
            passcode: 'secretPass123',
          },
        },
      }),
    });

    assert.strictEqual(res.status, 200);
    const json = (await res.json()) as {
      result: {
        content: Array<{ type: string; text: string }>;
        isError?: boolean;
      };
    };
    assert.strictEqual(json.result.isError, undefined);
    assert.strictEqual(
      json.result.content[0].text.includes('秘密情報です。'),
      true,
    );
  });

  describe('有効期限を過ぎた文書の猶予の期間', () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const DOC_GRACE_ID = 'slugGrace001';
    const DOC_PURGED_ID = 'slugPurged01';

    /** 指定の PAT で get_document を呼び、結果を返す。 */
    const callGetDocument = async (pat: string, id: string) => {
      const res = await app.request('/api/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${pat}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 50,
          method: 'tools/call',
          params: { name: 'get_document', arguments: { id } },
        }),
      });
      assert.strictEqual(res.status, 200);
      return (await res.json()) as {
        result: {
          content: Array<{ type: string; text: string }>;
          isError?: boolean;
        };
      };
    };

    test('セットアップ。', async () => {
      for (const [id, expiredDaysAgo] of [
        [DOC_GRACE_ID, 1],
        [DOC_PURGED_ID, 30],
      ] as const) {
        mockDb._docStore.push({
          id,
          title: '期限切れの文書',
          description: null,
          content_r2_key: `exp-7d/uploads/uuid-${id}/content.md`,
          status: 'published',
          expires_at: new Date(
            Date.now() - expiredDaysAgo * DAY_MS,
          ).toISOString(),
          edit_token_hash: null,
          modify_token_hash: null,
          visibility: 'public',
          passcode_hash: null,
          owner_user_id: '123456',
          owner_provider: 'github',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });
        await mockR2.put(
          `exp-7d/uploads/uuid-${id}/content.md`,
          '# 期限切れの本文',
        );
      }
    });

    test('猶予の期間内の文書は、所有者の PAT で取得でき、猶予の案内を含む。', async () => {
      const json = await callGetDocument(TEST_VALID_PAT_ALL, DOC_GRACE_ID);
      assert.notStrictEqual(json.result.isError, true);
      const text = json.result.content[0].text;
      assert.strictEqual(text.includes('期限切れの本文'), true);
      assert.strictEqual(text.includes('猶予期間'), true);
    });

    test('有効期限内の文書の応答は、猶予の案内を含まない。', async () => {
      const json = await callGetDocument(TEST_VALID_PAT_ALL, DOC_PUBLIC_ID);
      assert.notStrictEqual(json.result.isError, true);
      assert.strictEqual(
        json.result.content[0].text.includes('猶予期間'),
        false,
      );
    });

    test('フォルダのオーナーの PAT は、所属する猶予内の文書を取得でき、他人がオーナーのフォルダでは取得できない。', async () => {
      mockDb._folderStore.push(
        {
          id: 'folder-grace',
          slug: 'slug-folder-grace',
          title: 'フォルダ folder-grace',
          visibility: 'public',
          passcode_hash: null,
          owner_user_id: '999999',
          owner_provider: 'github',
        },
        {
          id: 'folder-grace-other',
          slug: 'slug-folder-grace-other',
          title: 'フォルダ folder-grace-other',
          visibility: 'public',
          passcode_hash: null,
          owner_user_id: '777777',
          owner_provider: 'github',
        },
      );
      const docInFolder = mockDb._docStore.find((d) => d.id === DOC_GRACE_ID);
      assert.ok(docInFolder);
      try {
        docInFolder.folder_id = 'folder-grace';
        const owned = await callGetDocument(
          TEST_VALID_PAT_USER_B,
          DOC_GRACE_ID,
        );
        assert.notStrictEqual(owned.result.isError, true);
        assert.strictEqual(
          owned.result.content[0].text.includes('猶予期間'),
          true,
        );

        docInFolder.folder_id = 'folder-grace-other';
        const foreign = await callGetDocument(
          TEST_VALID_PAT_USER_B,
          DOC_GRACE_ID,
        );
        assert.strictEqual(foreign.result.isError, true);
      } finally {
        docInFolder.folder_id = null;
      }
    });

    test('猶予の期間内の文書は、所有者でない PAT では有効期限切れの扱い。', async () => {
      const json = await callGetDocument(TEST_VALID_PAT_USER_B, DOC_GRACE_ID);
      assert.strictEqual(json.result.isError, true);
      assert.strictEqual(
        json.result.content[0].text.includes('有効期限切れ'),
        true,
      );
    });

    test('猶予の期間も過ぎた文書は、所有者の PAT でも有効期限切れの扱い。', async () => {
      const json = await callGetDocument(TEST_VALID_PAT_ALL, DOC_PURGED_ID);
      assert.strictEqual(json.result.isError, true);
      assert.strictEqual(
        json.result.content[0].text.includes('有効期限切れ'),
        true,
      );
    });
  });

  describe('パスコード保護のフォルダの文書', () => {
    const DOC_IN_FOLDER_ID = 'slugInFldr01';
    const DOC_IN_PUBLIC_FOLDER_ID = 'slugInPubF01';
    const DOC_IN_B_FOLDER_ID = 'slugInBFldr1';

    /** 指定の利用者の PAT で get_document を呼ぶ。 */
    const callGetDocument = async (
      pat: string,
      args: Record<string, unknown>,
    ) => {
      const res = await app.request('/api/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${pat}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 40,
          method: 'tools/call',
          params: { name: 'get_document', arguments: args },
        }),
      });
      assert.strictEqual(res.status, 200);
      return (await res.json()) as {
        result: {
          content: Array<{ type: string; text: string }>;
          isError?: boolean;
        };
      };
    };

    test('セットアップ。', async () => {
      const folderPasscodeHash = await hashPasscode('folderPass123');
      mockDb._folderStore.push(
        {
          id: 'folder-protected',
          slug: 'slug-folder-protected',
          title: 'フォルダ folder-protected',
          visibility: 'protected',
          effective_visibility: 'protected',
          access_root_id: 'folder-protected',
          passcode_hash: folderPasscodeHash,
          owner_user_id: '555555',
          owner_provider: 'github',
        },
        {
          id: 'folder-owned-by-b',
          slug: 'slug-folder-owned-by-b',
          title: 'フォルダ folder-owned-by-b',
          visibility: 'protected',
          effective_visibility: 'protected',
          access_root_id: 'folder-owned-by-b',
          passcode_hash: folderPasscodeHash,
          owner_user_id: '999999',
          owner_provider: 'github',
        },
        {
          id: 'folder-public',
          slug: 'slug-folder-public',
          title: 'フォルダ folder-public',
          visibility: 'public',
          effective_visibility: 'public',
          access_root_id: null,
          passcode_hash: null,
          owner_user_id: '555555',
          owner_provider: 'github',
        },
      );
      for (const [id, folderId, key] of [
        [
          DOC_IN_FOLDER_ID,
          'folder-protected',
          'exp-7d/uploads/uuid-fld/content.md',
        ],
        [
          DOC_IN_PUBLIC_FOLDER_ID,
          'folder-public',
          'exp-7d/uploads/uuid-pfld/content.md',
        ],
        [
          DOC_IN_B_FOLDER_ID,
          'folder-owned-by-b',
          'exp-7d/uploads/uuid-bfld/content.md',
        ],
      ] as const) {
        mockDb._docStore.push({
          id,
          title: 'フォルダの文書',
          description: null,
          content_r2_key: key,
          status: 'published',
          expires_at: null,
          edit_token_hash: null,
          modify_token_hash: null,
          visibility: 'public',
          passcode_hash: null,
          owner_user_id: '123456',
          owner_provider: 'github',
          folder_id: folderId,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });
        await mockR2.put(key, '# フォルダ内の本文\n内部情報です。');
      }
    });

    test('文書の所有者は、フォルダのパスコードなしで取得できること。', async () => {
      const json = await callGetDocument(TEST_VALID_PAT_ALL, {
        id: DOC_IN_FOLDER_ID,
      });
      assert.strictEqual(json.result.isError, undefined);
      assert.ok(json.result.content[0].text.includes('内部情報です。'));
    });

    test('第三者は、フォルダのパスコードが無いと取得できないこと。', async () => {
      const json = await callGetDocument(TEST_VALID_PAT_USER_B, {
        id: DOC_IN_FOLDER_ID,
      });
      assert.strictEqual(json.result.isError, true);
      assert.ok(json.result.content[0].text.includes('フォルダ'));
      assert.ok(!json.result.content[0].text.includes('内部情報です。'));
    });

    test('第三者は、誤ったパスコードでは取得できず、正しいフォルダのパスコードで取得できること。', async () => {
      const wrong = await callGetDocument(TEST_VALID_PAT_USER_B, {
        id: DOC_IN_FOLDER_ID,
        passcode: 'wrong-pass',
      });
      assert.strictEqual(wrong.result.isError, true);
      assert.ok(!wrong.result.content[0].text.includes('内部情報です。'));

      const right = await callGetDocument(TEST_VALID_PAT_USER_B, {
        id: DOC_IN_FOLDER_ID,
        passcode: 'folderPass123',
      });
      assert.strictEqual(right.result.isError, undefined);
      assert.ok(right.result.content[0].text.includes('内部情報です。'));
    });

    test('フォルダの所有者は、文書の所有者でなくても、パスコードなしで取得できること。', async () => {
      const json = await callGetDocument(TEST_VALID_PAT_USER_B, {
        id: DOC_IN_B_FOLDER_ID,
      });
      assert.strictEqual(json.result.isError, undefined);
      assert.ok(json.result.content[0].text.includes('内部情報です。'));
    });

    test('公開のフォルダの文書は、パスコードなしで取得できること。', async () => {
      const json = await callGetDocument(TEST_VALID_PAT_USER_B, {
        id: DOC_IN_PUBLIC_FOLDER_ID,
      });
      assert.strictEqual(json.result.isError, undefined);
    });
  });

  test('凍結ドキュメントの取得が拒絶されること。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 24,
        method: 'tools/call',
        params: {
          name: 'get_document',
          arguments: {
            id: DOC_SUSPENDED_ID,
          },
        },
      }),
    });

    assert.strictEqual(res.status, 200);
    const json = (await res.json()) as {
      result: {
        content: Array<{ type: string; text: string }>;
        isError?: boolean;
      };
    };
    assert.strictEqual(json.result.isError, true);
    assert.strictEqual(json.result.content[0].text.includes('凍結'), true);
  });
});

describe('MCP update_document ツール', () => {
  let app: Hono<AppEnv>;
  let mockDb: ReturnType<typeof createMockD1Database>;
  let mockR2: ReturnType<typeof createMockR2Bucket>;

  const TARGET_DOC_ID = 'slugUpdate01';

  test('セットアップ。', async () => {
    const tokenAllHash = await hashPat(TEST_VALID_PAT_ALL);
    const tokenUserBHash = await hashPat(TEST_VALID_PAT_USER_B);

    mockDb = createMockD1Database(
      [
        {
          id: 'token-a',
          user_id: USER_A_ID,
          name: 'User A',
          token_hash: tokenAllHash,
          token_last4: '2345',
          scopes: '["documents:read","documents:write"]',
          expires_at: null,
          last_used_at: null,
          created_at: new Date().toISOString(),
        },
        {
          id: 'token-b',
          user_id: USER_B_ID,
          name: 'User B',
          token_hash: tokenUserBHash,
          token_last4: '6789',
          scopes: '["documents:read","documents:write"]',
          expires_at: null,
          last_used_at: null,
          created_at: new Date().toISOString(),
        },
      ],
      [
        {
          id: TARGET_DOC_ID,
          title: '更新前タイトル',
          description: '更新前概要',
          content_r2_key: 'exp-7d/uploads/uuid-up/content.md',
          status: 'published',
          expires_at: null,
          edit_token_hash: null,
          modify_token_hash: null,
          visibility: 'unlisted',
          passcode_hash: null,
          owner_user_id: '123456',
          owner_provider: 'github',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      ],
    );

    mockR2 = createMockR2Bucket();
    await mockR2.put('exp-7d/uploads/uuid-up/content.md', '# 旧本文');

    app = createTestApp(mockDb, mockR2);
  });

  test('所有者本人が本文とタイトルを正常に更新できること。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 30,
        method: 'tools/call',
        params: {
          name: 'update_document',
          arguments: {
            id: TARGET_DOC_ID,
            title: '更新後タイトル',
            content: '# 更新後本文\n新しくなりました。',
          },
        },
      }),
    });

    assert.strictEqual(res.status, 200);
    const json = (await res.json()) as {
      result: {
        content: Array<{ type: string; text: string }>;
        isError?: boolean;
      };
    };
    assert.strictEqual(json.result.isError, undefined);
    assert.strictEqual(
      json.result.content[0].text.includes('正常に更新しました'),
      true,
    );

    // D1 タイトルが更新されていること。
    const doc = mockDb._docStore.find((d) => d.id === TARGET_DOC_ID);
    assert.strictEqual(doc?.title, '更新後タイトル');

    // D1 が指す R2 の本文が書き換わっていること。
    const r2Text = await (await mockR2.get(doc!.content_r2_key))!.text();
    assert.strictEqual(r2Text, '# 更新後本文\n新しくなりました。');
  });

  test('本文更新により参照されなくなった古い添付ファイルレコードが削除され、継続参照されるレコードは保持されること。', async () => {
    // 既存の添付レコードを2件登録 (1件は継続参照、1件は本文から削除)
    mockDb._attachmentStore.push(
      {
        id: 'att-kept',
        document_id: TARGET_DOC_ID,
        file_name: 'kept.png',
        file_size: 1024,
        mime_type: 'image/png',
        r2_key: 'exp-7d/uploads/uuid-up/kept.png',
        created_at: new Date().toISOString(),
      },
      {
        id: 'att-removed',
        document_id: TARGET_DOC_ID,
        file_name: 'removed.png',
        file_size: 2048,
        mime_type: 'image/png',
        r2_key: 'exp-7d/uploads/uuid-up/removed.png',
        created_at: new Date().toISOString(),
      },
    );

    // kept.png のみを含み、removed.png を含まない本文で更新
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 301,
        method: 'tools/call',
        params: {
          name: 'update_document',
          arguments: {
            id: TARGET_DOC_ID,
            content:
              '# 更新ドキュメント\n\n![継続画像](/api/assets/exp-7d/uploads/uuid-up/kept.png)',
          },
        },
      }),
    });

    assert.strictEqual(res.status, 200);

    // 添付ファイルテーブルの検証
    const remainingAttIds = mockDb._attachmentStore
      .filter((a) => a.document_id === TARGET_DOC_ID)
      .map((a) => a.id);

    assert.strictEqual(remainingAttIds.includes('att-kept'), true);
    assert.strictEqual(remainingAttIds.includes('att-removed'), false);
  });

  test('有効期限を過ぎた文書と、有効期限の日時が不正な文書は、所有者でも更新できないこと。', async () => {
    const cases = [
      {
        id: 'slugUpdExp01',
        expiresAt: new Date(Date.now() - 1000).toISOString(),
      },
      { id: 'slugUpdExp02', expiresAt: 'invalid-date' },
    ];
    for (const { id, expiresAt } of cases) {
      mockDb._docStore.push({
        id,
        title: '期限切れの文書',
        description: null,
        content_r2_key: `exp-7d/uploads/uuid-${id}/content.md`,
        status: 'published',
        expires_at: expiresAt,
        edit_token_hash: null,
        modify_token_hash: null,
        visibility: 'unlisted',
        passcode_hash: null,
        owner_user_id: '123456',
        owner_provider: 'github',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
      await mockR2.put(`exp-7d/uploads/uuid-${id}/content.md`, '# 旧本文');

      const res = await app.request('/api/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 32,
          method: 'tools/call',
          params: {
            name: 'update_document',
            arguments: { id, title: '更新後タイトル', content: '# 更新後本文' },
          },
        }),
      });

      assert.strictEqual(res.status, 200);
      const json = (await res.json()) as {
        result: {
          content: Array<{ type: string; text: string }>;
          isError?: boolean;
        };
      };
      assert.strictEqual(json.result.isError, true, `${id} を更新できた。`);
      assert.match(json.result.content[0].text, /有効期限切れ/);
      assert.strictEqual(
        mockDb._docStore.find((d) => d.id === id)?.title,
        '期限切れの文書',
      );
    }
  });

  test('他人の PAT で更新しようとした場合に IDOR 防御により拒絶されること。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_USER_B}`, // User B は所有者ではない
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 31,
        method: 'tools/call',
        params: {
          name: 'update_document',
          arguments: {
            id: TARGET_DOC_ID,
            content: '# 不正改ざん本文',
          },
        },
      }),
    });

    assert.strictEqual(res.status, 200);
    const json = (await res.json()) as {
      result: {
        content: Array<{ type: string; text: string }>;
        isError?: boolean;
      };
    };
    assert.strictEqual(json.result.isError, true);
    assert.strictEqual(
      json.result.content[0].text.includes('所有者が一致しません'),
      true,
    );
  });

  test('`visibility: protected` への変更時にパスコードが未指定の場合はエラーになること。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 32,
        method: 'tools/call',
        params: {
          name: 'update_document',
          arguments: {
            id: TARGET_DOC_ID,
            content: '# 更新本文',
            visibility: 'protected',
          },
        },
      }),
    });

    assert.strictEqual(res.status, 200);
    const json = (await res.json()) as {
      result: {
        content: Array<{ type: string; text: string }>;
        isError?: boolean;
      };
    };
    assert.strictEqual(json.result.isError, true);
    assert.strictEqual(
      json.result.content[0].text.includes('パスコード'),
      true,
    );
  });

  test('`update_document` で新規画像を追加し、順次保存と Markdown 内パス置換が正常に行われること。', async () => {
    const newImageBase64 = Buffer.from('New Image Bytes', 'utf-8').toString(
      'base64',
    );

    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 33,
        method: 'tools/call',
        params: {
          name: 'update_document',
          arguments: {
            id: TARGET_DOC_ID,
            content: '# 更新本文\n![新図](./images/diagram.png)',
            images: [
              {
                path: './images/diagram.png',
                base64Data: newImageBase64,
                mimeType: 'image/png',
              },
            ],
          },
        },
      }),
    });

    assert.strictEqual(res.status, 200);
    const json = (await res.json()) as {
      result: {
        content: Array<{ type: string; text: string }>;
        isError?: boolean;
      };
    };
    assert.strictEqual(json.result.isError, undefined);

    // 新規画像が D1 attachments に登録されていること
    const newAtt = mockDb._attachmentStore.find(
      (a) => a.file_name === 'diagram.png',
    );
    assert.notStrictEqual(newAtt, undefined);
    assert.strictEqual(newAtt?.mime_type, 'image/png');

    // R2 に新規画像が保存されていること
    const imgObj = await mockR2.get(newAtt!.r2_key);
    assert.notStrictEqual(imgObj, null);

    // D1 が指す R2 の本文内の画像パスが置換されていること
    const doc = mockDb._docStore.find((d) => d.id === TARGET_DOC_ID);
    const r2Text = await (await mockR2.get(doc!.content_r2_key))!.text();
    assert.strictEqual(r2Text.includes(`/api/assets/${newAtt!.r2_key}`), true);
  });
});

describe('MCP update_document の失敗時に公開中の本文を保つ', () => {
  const DOC_ID = 'slugKeepBody';
  const OLD_CONTENT_KEY = 'exp-7d/uploads/uuid-keep/content.md';
  const OLD_CONTENT = '# 公開中の本文';
  const IMAGE = {
    path: './images/new.png',
    base64Data: Buffer.from('New Image Bytes', 'utf-8').toString('base64'),
    mimeType: 'image/png',
  };

  /** パスコードの無い限定公開の文書を 1 件持つアプリを作る。 */
  async function setup() {
    const mockDb = createMockD1Database(
      [
        {
          id: 'token-keep',
          user_id: USER_A_ID,
          name: 'User A',
          token_hash: await hashPat(TEST_VALID_PAT_ALL),
          token_last4: '2345',
          scopes: '["documents:read","documents:write"]',
          expires_at: null,
          last_used_at: null,
          created_at: new Date().toISOString(),
        },
      ],
      [
        {
          id: DOC_ID,
          title: '公開中',
          description: null,
          content_r2_key: OLD_CONTENT_KEY,
          status: 'published',
          expires_at: null,
          edit_token_hash: null,
          modify_token_hash: null,
          visibility: 'unlisted',
          passcode_hash: null,
          owner_user_id: '123456',
          owner_provider: 'github',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      ],
    );
    const mockR2 = createMockR2Bucket();
    await mockR2.put(OLD_CONTENT_KEY, OLD_CONTENT);
    mockR2._putKeys.length = 0;
    const app = createTestApp(mockDb, mockR2);

    /** `update_document` を呼び、結果の本文とエラーの有無を返す。 */
    const update = async (args: Record<string, unknown>) => {
      const res = await app.request('/api/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'update_document',
            arguments: { id: DOC_ID, ...args },
          },
        }),
      });
      const json = (await res.json()) as {
        result: { content: Array<{ text: string }>; isError?: boolean };
      };
      return {
        isError: json.result.isError === true,
        text: json.result.content[0].text,
      };
    };

    const doc = () => mockDb._docStore.find((d) => d.id === DOC_ID)!;
    return { mockDb, mockR2, update, doc };
  }

  /** R2 と D1 が更新前の状態のままであることを検査する。 */
  async function assertUnchanged({
    mockDb,
    mockR2,
    doc,
  }: Awaited<ReturnType<typeof setup>>) {
    assert.deepEqual([...mockR2._store.keys()], [OLD_CONTENT_KEY]);
    assert.equal(
      await (await mockR2.get(OLD_CONTENT_KEY))!.text(),
      OLD_CONTENT,
    );
    assert.equal(doc().content_r2_key, OLD_CONTENT_KEY);
    assert.equal(doc().visibility, 'unlisted');
    assert.equal(mockDb._attachmentStore.length, 0);
  }

  test('パスコードの無い文書を protected にする更新は、画像と本文を保存せずに拒否。', async () => {
    const context = await setup();

    const result = await context.update({
      content: '# 保護する本文\n![新図](./images/new.png)',
      visibility: 'protected',
      images: [IMAGE],
    });

    assert.equal(result.isError, true, result.text);
    assert.match(result.text, /パスコードの指定が必須/);
    // 保存してから削除するのではなく、保存より前に拒否する。
    assert.deepEqual(context.mockR2._putKeys, []);
    await assertUnchanged(context);
  });

  test('本文の保存に失敗した場合は、公開中の本文を変えず、保存した画像を削除。', async () => {
    const context = await setup();
    context.mockR2._failures.put = (key) => key.endsWith('/content.md');

    const result = await context.update({
      content: '# 新しい本文\n![新図](./images/new.png)',
      images: [IMAGE],
    });

    assert.equal(result.isError, true, result.text);
    assert.match(result.text, /Markdown 本文の更新に失敗/);
    await assertUnchanged(context);
  });

  test('D1 の更新に失敗した場合は、公開中の本文を変えず、保存した本文と画像を削除。', async () => {
    const context = await setup();
    context.mockDb._state.batchError = new Error('D1 の障害');

    const result = await context.update({
      content: '# 新しい本文\n![新図](./images/new.png)',
      images: [IMAGE],
    });

    assert.equal(result.isError, true, result.text);
    assert.match(result.text, /ドキュメント情報の更新に失敗/);
    await assertUnchanged(context);
  });

  test('更新に成功した場合は、本文を同じ接頭辞の新しいキーへ保存して切り替え、旧キーを削除。', async () => {
    const { mockR2, update, doc } = await setup();

    const result = await update({ content: '# 新しい本文' });

    assert.equal(result.isError, false, result.text);
    const newKey = doc().content_r2_key;
    assert.notEqual(newKey, OLD_CONTENT_KEY);
    assert.match(newKey, /^exp-7d\/uploads\/[^/]+\/content\.md$/);
    assert.equal(await (await mockR2.get(newKey))!.text(), '# 新しい本文');
    assert.equal(await mockR2.get(OLD_CONTENT_KEY), null);
  });

  test('旧本文のキーを他の文書が参照している場合は、旧キーを削除しない。', async () => {
    const { mockDb, mockR2, update, doc } = await setup();
    mockDb._docStore.push({
      ...doc(),
      id: 'slugSharesKey',
      owner_user_id: '999999',
    });

    const result = await update({ content: '# 新しい本文' });

    assert.equal(result.isError, false, result.text);
    assert.notEqual(doc().content_r2_key, OLD_CONTENT_KEY);
    assert.equal(
      await (await mockR2.get(OLD_CONTENT_KEY))!.text(),
      OLD_CONTENT,
    );
  });

  test('旧本文の削除に失敗しても、切り替えた更新は成功を返す。', async () => {
    const { mockR2, update, doc } = await setup();
    mockR2._failures.delete = (key) => key === OLD_CONTENT_KEY;

    const result = await update({ content: '# 新しい本文' });

    assert.equal(result.isError, false, result.text);
    assert.match(result.text, /正常に更新しました/);
    const newKey = doc().content_r2_key;
    assert.notEqual(newKey, OLD_CONTENT_KEY);
    assert.equal(await (await mockR2.get(newKey))!.text(), '# 新しい本文');
  });

  test('読み取った後に別の操作が文書を確定した場合は、更新を中止し、保存した本文と画像を削除。', async () => {
    const { mockDb, mockR2, update, doc } = await setup();
    // 新しい本文が参照しない既存の添付。中止した更新は、この行も削除しない。
    mockDb._attachmentStore.push({
      id: 'att-existing',
      document_id: DOC_ID,
      file_name: 'old.png',
      file_size: 1,
      mime_type: 'image/png',
      r2_key: 'exp-7d/uploads/uuid-keep/old.png',
      created_at: new Date().toISOString(),
    });
    const renewedKey = 'permanent/uploads/uuid-renewed/content.md';
    // 有効期限の延長が、本文を別の接頭辞のキーへ移して確定した状態を再現する。
    mockDb._state.beforeBatch = () => {
      Object.assign(doc(), {
        content_r2_key: renewedKey,
        expires_at: null,
        updated_at: new Date(Date.now() + 1000).toISOString(),
      });
      mockR2._store.set(renewedKey, { body: OLD_CONTENT });
      mockR2._store.delete(OLD_CONTENT_KEY);
    };

    const result = await update({
      content: '# 新しい本文\n![新図](./images/new.png)',
      images: [IMAGE],
    });

    assert.equal(result.isError, true, result.text);
    assert.match(result.text, /競合/);
    assert.equal(doc().content_r2_key, renewedKey);
    assert.deepEqual([...mockR2._store.keys()], [renewedKey]);
    assert.deepEqual(
      mockDb._attachmentStore.map((attachment) => attachment.id),
      ['att-existing'],
    );
  });

  test('D1 が確定した後に例外を返した場合は、読み直して確定を確かめ、成功を返す。', async () => {
    const { mockDb, mockR2, update, doc } = await setup();
    mockDb._state.batchErrorAfterCommit = new Error('確定後の切断');

    const result = await update({ content: '# 新しい本文' });

    assert.equal(result.isError, false, result.text);
    const newKey = doc().content_r2_key;
    assert.notEqual(newKey, OLD_CONTENT_KEY);
    assert.equal(await (await mockR2.get(newKey))!.text(), '# 新しい本文');
  });

  test('D1 の例外の後に読み直しも失敗した場合は、保存した本文を削除せずにエラーを返す。', async () => {
    const { mockDb, mockR2, update, doc } = await setup();
    mockDb._state.batchErrorAfterCommit = new Error('確定後の切断');
    mockDb._state.beforeBatch = () => {
      mockDb._state.documentReadError = new Error('読み直しの失敗');
    };

    const result = await update({
      content: '# 新しい本文\n![新図](./images/new.png)',
      images: [IMAGE],
    });

    assert.equal(result.isError, true, result.text);
    const newKey = doc().content_r2_key;
    assert.notEqual(newKey, OLD_CONTENT_KEY);
    assert.match(await (await mockR2.get(newKey))!.text(), /^# 新しい本文\n/);
    // 確定したかが分からないため、旧本文も画像も削除しない。
    assert.equal(
      await (await mockR2.get(OLD_CONTENT_KEY))!.text(),
      OLD_CONTENT,
    );
    const [image] = mockDb._attachmentStore;
    assert.notEqual(await mockR2.get(image.r2_key), null);
  });

  test('D1 の例外の後に別の操作が確定していた場合は、その操作が参照する画像を削除しない。', async () => {
    const { mockDb, mockR2, update, doc } = await setup();
    const editedKey = 'exp-7d/uploads/uuid-edited/content.md';
    mockDb._state.batchErrorAfterCommit = new Error('確定後の切断');
    // この更新の確定の直後に、Web の編集が本文を差し替え、添付はそのまま引き継いだ状態を再現する。
    mockDb._state.afterBatch = () => {
      doc().content_r2_key = editedKey;
    };

    const result = await update({
      content: '# 新しい本文\n![新図](./images/new.png)',
      images: [IMAGE],
    });

    assert.equal(result.isError, true, result.text);
    const [image] = mockDb._attachmentStore;
    assert.notEqual(await mockR2.get(image.r2_key), null);
    // どの文書も参照しない新しい本文は削除する。
    const storedContentKeys = mockR2._putKeys.filter((key) =>
      key.endsWith('/content.md'),
    );
    assert.equal(storedContentKeys.length, 1);
    assert.equal(await mockR2.get(storedContentKeys[0]), null);
  });
});

describe('MCP update_document のパスコード、添付の上限と参照', () => {
  const DOC_ID = 'slugLimits01';
  const CONTENT_KEY = 'exp-7d/uploads/uuid-limits/content.md';
  const IMAGE = {
    path: './images/new.png',
    base64Data: Buffer.from('New Image Bytes', 'utf-8').toString('base64'),
    mimeType: 'image/png',
  };

  /** 文書を 1 件持つアプリを作る。 */
  async function setup(
    options: { visibility?: 'unlisted' | 'protected'; passcode?: string } = {},
  ) {
    const { visibility = 'unlisted', passcode } = options;
    const mockDb = createMockD1Database(
      [
        {
          id: 'token-limits',
          user_id: USER_A_ID,
          name: 'User A',
          token_hash: await hashPat(TEST_VALID_PAT_ALL),
          token_last4: '2345',
          scopes: '["documents:read","documents:write"]',
          expires_at: null,
          last_used_at: null,
          created_at: new Date().toISOString(),
        },
      ],
      [
        {
          id: DOC_ID,
          title: '上限の検査',
          description: null,
          content_r2_key: CONTENT_KEY,
          status: 'published',
          expires_at: null,
          edit_token_hash: null,
          modify_token_hash: null,
          visibility,
          passcode_hash: passcode ? await hashPasscode(passcode) : null,
          owner_user_id: '123456',
          owner_provider: 'github',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      ],
    );
    const mockR2 = createMockR2Bucket();
    await mockR2.put(CONTENT_KEY, '# 本文');
    mockR2._putKeys.length = 0;
    const app = createTestApp(mockDb, mockR2);

    /** 既存の添付を登録し、本文から参照するための記法を返す。 */
    const addAttachments = (count: number, fileSize: number) => {
      const markdown: string[] = [];
      for (let index = 0; index < count; index++) {
        const key = `exp-7d/uploads/att-${index}/a.png`;
        mockDb._attachmentStore.push({
          id: `att-${index}`,
          document_id: DOC_ID,
          file_name: 'a.png',
          file_size: fileSize,
          mime_type: 'image/png',
          r2_key: key,
          created_at: new Date().toISOString(),
        });
        markdown.push(`![図](/api/assets/${key})`);
      }
      return markdown.join('\n');
    };

    /** `update_document` を呼び、結果の本文とエラーの有無を返す。 */
    const update = async (args: Record<string, unknown>) => {
      const res = await app.request('/api/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'update_document',
            arguments: { id: DOC_ID, ...args },
          },
        }),
      });
      const json = (await res.json()) as {
        result: { content: Array<{ text: string }>; isError?: boolean };
      };
      return {
        isError: json.result.isError === true,
        text: json.result.content[0].text,
      };
    };

    const doc = () => mockDb._docStore.find((d) => d.id === DOC_ID)!;
    return { mockDb, mockR2, addAttachments, update, doc };
  }

  test('visibility を省いて passcode だけを指定すると、保護文書のパスコードを変える。', async () => {
    const { update, doc } = await setup({
      visibility: 'protected',
      passcode: 'old-pass-1',
    });

    const result = await update({ content: '# 更新', passcode: 'new-pass-2' });

    assert.equal(result.isError, false, result.text);
    assert.equal(doc().visibility, 'protected');
    assert.equal(
      await verifyPasscode('new-pass-2', doc().passcode_hash!),
      true,
    );
    assert.equal(
      await verifyPasscode('old-pass-1', doc().passcode_hash!),
      false,
    );
  });

  test('保護でない文書に passcode だけを指定しても、パスコードを設定しない。', async () => {
    const { update, doc } = await setup();

    const result = await update({ content: '# 更新', passcode: 'new-pass-2' });

    assert.equal(result.isError, false, result.text);
    assert.equal(doc().visibility, 'unlisted');
    assert.equal(doc().passcode_hash, null);
  });

  test('更新後の添付が件数の上限を超える場合は、画像を保存せずに拒否。', async () => {
    const { mockDb, mockR2, addAttachments, update } = await setup();
    const kept = addAttachments(MAX_ATTACHMENTS_PER_DOCUMENT, 1);

    const result = await update({
      content: `${kept}\n![新図](./images/new.png)`,
      images: [IMAGE],
    });

    assert.equal(result.isError, true, result.text);
    assert.match(result.text, new RegExp(`${MAX_ATTACHMENTS_PER_DOCUMENT} 件`));
    assert.deepEqual([...mockR2._store.keys()], [CONTENT_KEY]);
    assert.equal(mockDb._attachmentStore.length, MAX_ATTACHMENTS_PER_DOCUMENT);
  });

  test('更新後の添付が合計サイズの上限を超える場合は、画像を保存せずに拒否。', async () => {
    const { mockDb, mockR2, addAttachments, update } = await setup();
    const count = MAX_TOTAL_FILE_SIZE / MAX_SINGLE_FILE_SIZE;
    const kept = addAttachments(count, MAX_SINGLE_FILE_SIZE);

    const result = await update({
      content: `${kept}\n![新図](./images/new.png)`,
      images: [IMAGE],
    });

    assert.equal(result.isError, true, result.text);
    assert.match(result.text, /合計サイズ/);
    assert.deepEqual([...mockR2._store.keys()], [CONTENT_KEY]);
    assert.equal(mockDb._attachmentStore.length, count);
  });

  test('エンコードした URL で参照する添付の行は、更新で削除しない。', async () => {
    const { mockDb, update } = await setup();
    const key = 'exp-7d/uploads/uuid-encoded/図 1.png';
    mockDb._attachmentStore.push({
      id: 'att-encoded',
      document_id: DOC_ID,
      file_name: '図 1.png',
      file_size: 1,
      mime_type: 'image/png',
      r2_key: key,
      created_at: new Date().toISOString(),
    });

    const result = await update({
      content: `![図](/api/assets/${encodeURI(key)})`,
    });

    assert.equal(result.isError, false, result.text);
    assert.deepEqual(
      mockDb._attachmentStore.map((attachment) => attachment.id),
      ['att-encoded'],
    );
  });

  test('本文が参照しなくなる添付は数えず、上限ちょうどまで追加できる。', async () => {
    const { addAttachments, update, mockDb } = await setup();
    addAttachments(MAX_ATTACHMENTS_PER_DOCUMENT, 1);

    const result = await update({
      content: '![新図](./images/new.png)',
      images: [IMAGE],
    });

    assert.equal(result.isError, false, result.text);
    assert.equal(mockDb._attachmentStore.length, 1);
  });
});

describe('MCP update_document ツールと OGP 画像', () => {
  const OGP_KEY = 'exp-7d/uploads/uuid-ogp/og.png';
  const CONTENT_KEY = 'exp-7d/uploads/uuid-ogp-doc/content.md';

  /** OGP 画像を持つ文書と、実体を載せた MCP のアプリを作る。 */
  async function setup() {
    const mockDb = createMockD1Database(
      [
        {
          id: 'token-a',
          user_id: USER_A_ID,
          name: 'User A',
          token_hash: await hashPat(TEST_VALID_PAT_ALL),
          token_last4: '2345',
          scopes: '["documents:read","documents:write"]',
          expires_at: null,
          last_used_at: null,
          created_at: new Date().toISOString(),
        },
      ],
      [
        {
          id: 'slugOgp00001',
          title: '更新前タイトル',
          description: '更新前概要',
          content_r2_key: CONTENT_KEY,
          status: 'published',
          expires_at: null,
          edit_token_hash: null,
          modify_token_hash: null,
          visibility: 'unlisted',
          passcode_hash: null,
          owner_user_id: '123456',
          owner_provider: 'github',
          ogp_image_key: OGP_KEY,
          ogp_image_size: 4321,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      ],
    );
    const mockR2 = createMockR2Bucket();
    await mockR2.put(CONTENT_KEY, '# 旧本文');
    await mockR2.put(OGP_KEY, 'PNG');
    const app = createTestApp(mockDb, mockR2);

    const update = async (args: Record<string, unknown>) => {
      const res = await app.request('/api/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'update_document',
            arguments: { id: 'slugOgp00001', ...args },
          },
        }),
      });
      const json = (await res.json()) as {
        result: { isError?: boolean; content: Array<{ text: string }> };
      };
      assert.notEqual(json.result.isError, true, json.result.content[0].text);
    };
    const ogpColumns = () => {
      const doc = mockDb._docStore.find((d) => d.id === 'slugOgp00001');
      return { key: doc?.ogp_image_key, size: doc?.ogp_image_size };
    };
    return { update, ogpColumns, mockR2, mockDb, app };
  }

  for (const [name, args] of [
    ['題名を変える', { title: '別の題名' }],
    ['説明を変える', { description: '別の概要' }],
    ['説明を空にする', { description: '' }],
    [
      'パスコード保護に切り替える',
      { visibility: 'protected', passcode: 'abcd1234' },
    ],
  ] as const) {
    test(`${name}更新は、OGP 画像を外して実体を削除。`, async () => {
      const { update, ogpColumns, mockR2 } = await setup();

      await update({ content: '# 新本文', ...args });

      assert.deepEqual(ogpColumns(), { key: null, size: 0 });
      assert.equal(mockR2._store.has(OGP_KEY), false);
    });
  }

  test('更新が競合して中止された場合は、OGP 画像の列も実体も変えない。', async () => {
    const { app, mockDb, mockR2, ogpColumns } = await setup();
    mockDb._state.beforeBatch = () => {
      const doc = mockDb._docStore.find((d) => d.id === 'slugOgp00001');
      if (doc) {
        doc.updated_at = '2030-01-01T00:00:00.000Z';
      }
    };

    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'update_document',
          arguments: { id: 'slugOgp00001', title: '別の題名', content: '# 新' },
        },
      }),
    });
    const json = (await res.json()) as { result: { isError?: boolean } };

    assert.equal(json.result.isError, true);
    assert.deepEqual(ogpColumns(), { key: OGP_KEY, size: 4321 });
    assert.equal(mockR2._store.has(OGP_KEY), true);
  });

  for (const [name, args] of [
    ['本文だけ', {}],
    [
      '同じ題名と同じ説明を指定',
      { title: '更新前タイトル', description: '更新前概要' },
    ],
    ['公開範囲を公開に変える', { visibility: 'public' }],
  ] as const) {
    test(`${name}の更新は、OGP 画像を保つ。`, async () => {
      const { update, ogpColumns, mockR2 } = await setup();

      await update({ content: '# 新本文', ...args });

      assert.deepEqual(ogpColumns(), { key: OGP_KEY, size: 4321 });
      assert.equal(mockR2._store.has(OGP_KEY), true);
    });
  }
});
