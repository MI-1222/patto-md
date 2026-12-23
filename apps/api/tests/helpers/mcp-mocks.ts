/**
 * MCP のテストで使う、D1 と R2 のモック、テスト用の定数、アプリケーションの組み立て。
 */

import { generatePat, type UserApiTokenRecord } from '@patto-md/shared';
import { Hono } from 'hono';
import { mcpRouter } from '../../src/routes/mcp.ts';
import type { AppEnv, AuthenticatedDocument } from '../../src/types.ts';

/** テスト用 PAT トークン(正規仕様のBase62 43文字エントロピー)。 */
export const TEST_VALID_PAT_ALL = generatePat();

export const TEST_VALID_PAT_READ_ONLY = generatePat();

export const TEST_VALID_PAT_USER_B = generatePat();

/** テスト用ユーザー識別子。 */
export const USER_A_ID = 'github:123456';

export const USER_B_ID = 'github:999999';

/** テスト用 R2 モックストレージ。 */
export function createMockR2Bucket() {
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
export function createMockD1Database(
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
export function createTestApp(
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
