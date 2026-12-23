/**
 * PAT のテストで使う、テスト用のユーザー、JWT シークレット、D1 と R2 のモック。
 */

import type { AuthUser, UserApiTokenRecord } from '@patto-md/shared';
import type { AuthenticatedDocument } from '../../src/types.ts';

/** テスト用 JWT シークレット。 */
export const TEST_JWT_SECRET = 'test-jwt-secret-key-32bytes-long-for-testing';

/** テスト用ダミーユーザー。 */
export const testUserA: AuthUser = {
  provider: 'github',
  providerUserId: 'user-github-12345',
  username: 'patto-tester',
  avatarUrl: null,
};

export const testUserB: AuthUser = {
  provider: 'discord',
  providerUserId: 'user-discord-99999',
  username: 'other-user',
  avatarUrl: null,
};

/**
 * テスト用インメモリ D1 データベースを生成する。
 *
 * @param initialTokens - 初期投入するトークンレコード配列。
 * @param initialDocs - 初期投入するドキュメントレコード配列。
 */
export function createMockD1Database(
  initialTokens: Partial<UserApiTokenRecord>[] = [],
  initialDocs: AuthenticatedDocument[] = [],
) {
  const tokenStore = initialTokens.map((t) => ({
    id: t.id ?? 'default-id',
    user_id: t.user_id ?? 'default-user',
    name: t.name ?? 'default-name',
    token_hash: t.token_hash ?? 'defaulthash',
    token_last4:
      t.token_last4 ?? (t.token_hash ? t.token_hash.slice(-4) : '0000'),
    scopes: t.scopes ?? '["documents:read"]',
    expires_at: t.expires_at ?? null,
    last_used_at: t.last_used_at ?? null,
    created_at: t.created_at ?? new Date().toISOString(),
  })) as UserApiTokenRecord[];
  const docStore = [...initialDocs];
  const updatedTokens: Array<{ id: string; lastUsedAt: string }> = [];

  const mockDb = {
    _tokenStore: tokenStore,
    _docStore: docStore,
    _updatedTokens: updatedTokens,

    prepare(query: string) {
      let boundParams: unknown[] = [];

      return {
        bind(...params: unknown[]) {
          boundParams = params;
          return this;
        },

        async first<T = unknown>(): Promise<T | null> {
          const sql = query.replace(/\s+/g, ' ').trim();

          // PAT ハッシュ照合クエリ。
          if (sql.includes('FROM user_api_tokens WHERE token_hash = ?')) {
            const hash = boundParams[0] as string;
            const found = tokenStore.find((t) => t.token_hash === hash);
            return (found as unknown as T) ?? null;
          }

          // ドキュメント取得クエリ。
          if (sql.includes('FROM documents WHERE id = ?')) {
            const id = boundParams[0] as string;
            const found = docStore.find((d) => d.id === id);
            return (found as unknown as T) ?? null;
          }

          return null;
        },

        async all<T = unknown>(): Promise<{ results: T[] }> {
          const sql = query.replace(/\s+/g, ' ').trim();

          // ユーザー別 PAT 一覧取得クエリ。
          if (sql.includes('FROM user_api_tokens WHERE user_id = ?')) {
            const userId = boundParams[0] as string;
            const list = tokenStore
              .filter((t) => t.user_id === userId)
              .sort(
                (a, b) =>
                  new Date(b.created_at).getTime() -
                  new Date(a.created_at).getTime(),
              );
            return { results: list as unknown as T[] };
          }

          // ドキュメント一覧取得クエリ。
          if (sql.includes('FROM documents')) {
            const list = docStore.map((doc) => ({
              id: doc.id,
              title: doc.title,
              description: doc.description,
              expires_at: doc.expires_at,
              visibility: doc.visibility,
              created_at: doc.created_at,
              attachment_count: 0,
            }));
            return { results: list as unknown as T[] };
          }

          // 添付ファイル取得クエリ。
          if (sql.includes('FROM attachments WHERE document_id = ?')) {
            return { results: [] };
          }

          return { results: [] };
        },

        async run(): Promise<{ meta: { changes: number } }> {
          const sql = query.replace(/\s+/g, ' ').trim();

          // PAT レコードの挿入処理。
          if (sql.includes('INSERT INTO user_api_tokens')) {
            const [
              id,
              userId,
              name,
              tokenHash,
              tokenLast4,
              scopesJson,
              expiresAt,
              createdAt,
            ] = boundParams as [
              string,
              string,
              string,
              string,
              string,
              string,
              string | null,
              string,
            ];
            tokenStore.push({
              id,
              user_id: userId,
              name,
              token_hash: tokenHash,
              token_last4: tokenLast4,
              scopes: scopesJson,
              expires_at: expiresAt,
              last_used_at: null,
              created_at: createdAt,
            });
            return { meta: { changes: 1 } };
          }

          // PAT レコードの削除処理。
          if (sql.includes('DELETE FROM user_api_tokens WHERE id = ?')) {
            const [id, userId] = boundParams as [string, string];
            const index = tokenStore.findIndex(
              (t) => t.id === id && t.user_id === userId,
            );
            if (index !== -1) {
              tokenStore.splice(index, 1);
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          }

          // PAT の `last_used_at` 更新処理。
          if (sql.includes('UPDATE user_api_tokens SET last_used_at = ?')) {
            const [lastUsedAt, id] = boundParams as [string, string];
            const found = tokenStore.find((t) => t.id === id);
            if (found) {
              found.last_used_at = lastUsedAt;
              updatedTokens.push({ id, lastUsedAt });
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          }

          // ドキュメントの論理削除処理。
          if (sql.includes('UPDATE documents SET status = ?')) {
            return { meta: { changes: 1 } };
          }

          return { meta: { changes: 0 } };
        },
      };
    },

    async batch(statements: Array<{ run?: () => Promise<unknown> }>) {
      for (const stmt of statements) {
        if (typeof stmt.run === 'function') {
          await stmt.run();
        }
      }
      return [];
    },
  };

  return mockDb as unknown as D1Database & {
    _tokenStore: UserApiTokenRecord[];
    _docStore: AuthenticatedDocument[];
    _updatedTokens: Array<{ id: string; lastUsedAt: string }>;
  };
}

/** テスト用 R2 バケットモック。 */
export function createMockR2Bucket() {
  return {
    async head() {
      return {
        key: 'test-key',
        size: 100,
        httpMetadata: { contentType: 'text/markdown' },
      };
    },
    async get() {
      return {
        text: async () => '# Test Document Content',
        body: null,
      };
    },
    async put() {
      return {};
    },
    async delete() {
      return {};
    },
  };
}
