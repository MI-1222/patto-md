/**
 * OAuth 認可で使うテーブルの制約の検査。
 */

import assert from 'node:assert/strict';
import type { DatabaseSync } from 'node:sqlite';
import test, { describe } from 'node:test';
import { createSqliteD1 } from './helpers/sqlite-d1.ts';

const EXPIRES_AT = '2030-01-01T00:00:00.000Z';

/** クライアントの行を 1 件入れる。 */
function insertClient(sqlite: DatabaseSync, id: string | null): void {
  sqlite
    .prepare(
      `INSERT INTO oauth_clients (id, user_id, name, secret_hash, redirect_uri)
       VALUES (?, 'github:1', 'name', 'secret-hash', 'https://example.test/r/1')`,
    )
    .run(id);
}

/** 認可コードの行を 1 件入れる。 */
function insertCode(
  sqlite: DatabaseSync,
  codeHash: string | null,
  clientId: string,
): void {
  sqlite
    .prepare(
      `INSERT INTO oauth_authorization_codes
         (code_hash, client_id, user_id, redirect_uri, scopes, code_challenge, expires_at)
       VALUES (?, ?, 'github:1', 'https://example.test/r/1', '[]', 'challenge', ?)`,
    )
    .run(codeHash, clientId, EXPIRES_AT);
}

/** 許可の行を 1 件入れる。 */
function insertGrant(
  sqlite: DatabaseSync,
  id: string | null,
  clientId: string,
  refreshTokenHash: string,
  codeHash: string | null = `code-of-${id}`,
): void {
  sqlite
    .prepare(
      `INSERT INTO oauth_grants
         (id, client_id, user_id, scopes, refresh_token_hash, authorization_code_hash, expires_at)
       VALUES (?, ?, 'github:1', '[]', ?, ?, ?)`,
    )
    .run(id, clientId, refreshTokenHash, codeHash, EXPIRES_AT);
}

/** テーブルの行数。 */
function countRows(sqlite: DatabaseSync, table: string): number {
  return Number(
    sqlite.prepare(`SELECT COUNT(*) AS total FROM ${table}`).get()?.total,
  );
}

describe('OAuth のテーブル', () => {
  test('クライアントの削除に連動した、そのクライアントのコードと許可だけの削除に成功。', () => {
    const { sqlite } = createSqliteD1();
    insertClient(sqlite, 'client-a');
    insertClient(sqlite, 'client-b');
    insertCode(sqlite, 'code-a', 'client-a');
    insertCode(sqlite, 'code-b', 'client-b');
    insertGrant(sqlite, 'grant-a', 'client-a', 'refresh-a');
    insertGrant(sqlite, 'grant-b', 'client-b', 'refresh-b');

    sqlite.prepare(`DELETE FROM oauth_clients WHERE id = 'client-a'`).run();

    assert.deepStrictEqual(
      sqlite
        .prepare('SELECT code_hash FROM oauth_authorization_codes')
        .all()
        .map((row) => row.code_hash),
      ['code-b'],
    );
    assert.deepStrictEqual(
      sqlite
        .prepare('SELECT id FROM oauth_grants')
        .all()
        .map((row) => row.id),
      ['grant-b'],
    );
  });

  test('存在しないクライアントのコードと許可の登録の拒否に成功。', () => {
    const { sqlite } = createSqliteD1();

    assert.throws(
      () => insertCode(sqlite, 'code', 'missing'),
      /FOREIGN KEY constraint failed/,
    );
    assert.throws(
      () => insertGrant(sqlite, 'grant', 'missing', 'refresh'),
      /FOREIGN KEY constraint failed/,
    );
    assert.strictEqual(countRows(sqlite, 'oauth_authorization_codes'), 0);
    assert.strictEqual(countRows(sqlite, 'oauth_grants'), 0);
  });

  test('認可コードとリフレッシュトークンのハッシュの重複の拒否に成功。', () => {
    const { sqlite } = createSqliteD1();
    insertClient(sqlite, 'client-a');
    insertCode(sqlite, 'code', 'client-a');
    insertGrant(sqlite, 'grant-a', 'client-a', 'refresh');

    assert.throws(
      () => insertCode(sqlite, 'code', 'client-a'),
      /UNIQUE constraint failed/,
    );
    assert.throws(
      () => insertGrant(sqlite, 'grant-b', 'client-a', 'refresh'),
      /UNIQUE constraint failed: oauth_grants\.refresh_token_hash/,
    );
  });

  test('1 つの認可コードからの 2 件目の許可の拒否に成功。', () => {
    const { sqlite } = createSqliteD1();
    insertClient(sqlite, 'client-a');
    insertGrant(sqlite, 'grant-a', 'client-a', 'refresh-a', 'code');

    assert.throws(
      () => insertGrant(sqlite, 'grant-b', 'client-a', 'refresh-b', 'code'),
      /UNIQUE constraint failed: oauth_grants\.authorization_code_hash/,
    );
    assert.throws(
      () => insertGrant(sqlite, 'grant-c', 'client-a', 'refresh-c', null),
      /NOT NULL constraint failed: oauth_grants\.authorization_code_hash/,
    );
  });

  test('認可コードの行を消した後の、許可の保持と、コードのハッシュでの特定に成功。', () => {
    const { sqlite } = createSqliteD1();
    insertClient(sqlite, 'client-a');
    insertCode(sqlite, 'code', 'client-a');
    insertGrant(sqlite, 'grant-a', 'client-a', 'refresh-a', 'code');
    insertGrant(sqlite, 'grant-b', 'client-a', 'refresh-b', 'other');

    sqlite.prepare('DELETE FROM oauth_authorization_codes').run();

    assert.strictEqual(countRows(sqlite, 'oauth_grants'), 2);
    const revoke = 'DELETE FROM oauth_grants WHERE authorization_code_hash = ?';
    const plan = sqlite
      .prepare(`EXPLAIN QUERY PLAN ${revoke}`)
      .all('code')
      .map((row) => String(row.detail))
      .join('\n');
    assert.match(plan, /idx_oauth_grants_authorization_code/);
    sqlite.prepare(revoke).run('code');
    assert.deepStrictEqual(
      sqlite
        .prepare('SELECT id FROM oauth_grants')
        .all()
        .map((row) => row.id),
      ['grant-b'],
    );
  });

  test('NULL の主キーの拒否に成功。', () => {
    const { sqlite } = createSqliteD1();
    insertClient(sqlite, 'client-a');

    assert.throws(
      () => insertClient(sqlite, null),
      /NOT NULL constraint failed: oauth_clients\.id/,
    );
    assert.throws(
      () => insertCode(sqlite, null, 'client-a'),
      /NOT NULL constraint failed: oauth_authorization_codes\.code_hash/,
    );
    assert.throws(
      () => insertGrant(sqlite, null, 'client-a', 'refresh'),
      /NOT NULL constraint failed: oauth_grants\.id/,
    );
  });

  test('クライアント単位の期限切れの削除での索引の使用に成功。', () => {
    const { sqlite } = createSqliteD1();

    for (const table of ['oauth_authorization_codes', 'oauth_grants']) {
      const plan = sqlite
        .prepare(
          `EXPLAIN QUERY PLAN
           DELETE FROM ${table} WHERE client_id = ? AND expires_at <= ?`,
        )
        .all('client-a', EXPIRES_AT)
        .map((row) => String(row.detail))
        .join('\n');
      assert.match(
        plan,
        /idx_oauth_\w+_client \(client_id=\? AND expires_at<\?\)/,
        table,
      );
    }
  });
});
