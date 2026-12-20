/** `JWT_SECRET` が未設定の場合の、秘密鍵の解決の単体テスト。 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { AUTH_SESSION_COOKIE_NAME } from '@patto-md/shared';
import app from '../src/index.ts';
import { createSessionToken } from '../src/lib/auth/session.ts';
import { resolveJwtSecret } from '../src/lib/auth/view-token.ts';
import type { AppBindings } from '../src/types.ts';

/** `wrangler types` が本番の値に固定する型を外して、任意の `ENVIRONMENT` を持つ環境を作る。 */
const createEnv = (values: Record<string, string>): Partial<AppBindings> =>
  values as Partial<AppBindings>;

const missingSecretError = { message: 'JWT_SECRET が設定されていません。' };

describe('resolveJwtSecret', () => {
  test('本番で `JWT_SECRET` が無ければ、R2 の鍵があってもエラー。', () => {
    assert.throws(
      () =>
        resolveJwtSecret({
          ENVIRONMENT: 'production',
          R2_SECRET_ACCESS_KEY: 'test-r2-secret',
        }),
      missingSecretError,
    );
  });

  test('指定漏れや綴り違いの `ENVIRONMENT` では、代用せずエラー。', () => {
    const environments: Record<string, string>[] = [
      {},
      { ENVIRONMENT: '' },
      { ENVIRONMENT: 'Development' },
      { ENVIRONMENT: 'dev' },
    ];
    for (const values of environments) {
      assert.throws(
        () => resolveJwtSecret(createEnv(values)),
        missingSecretError,
      );
    }
    assert.throws(() => resolveJwtSecret(undefined), missingSecretError);
  });

  test('本番で `JWT_SECRET` が空文字列の場合はエラー。', () => {
    assert.throws(
      () => resolveJwtSecret({ ENVIRONMENT: 'production', JWT_SECRET: '' }),
      missingSecretError,
    );
  });

  test('本番で `JWT_SECRET` があれば、その値を返却。', () => {
    assert.equal(
      resolveJwtSecret({
        ENVIRONMENT: 'production',
        JWT_SECRET: 'test-jwt-secret',
      }),
      'test-jwt-secret',
    );
  });

  test('開発環境では、R2 の鍵か固定の文字列で代用。', () => {
    assert.equal(
      resolveJwtSecret(
        createEnv({
          ENVIRONMENT: 'development',
          R2_SECRET_ACCESS_KEY: 'test-r2-secret',
        }),
      ),
      'patto_jwt_test-r2-secret',
    );
    assert.equal(
      resolveJwtSecret(createEnv({ ENVIRONMENT: 'development' })),
      'patto-md-default-view-secret-key-change-in-production',
    );
  });
});

describe('本番で `JWT_SECRET` が無い場合のリクエスト', () => {
  test('固定の文字列で署名したセッションは受け付けず、500 を返却。', async (t) => {
    const errorLog = t.mock.method(console, 'error', () => {});
    t.mock.method(console, 'log', () => {});
    const { token } = await createSessionToken(
      {
        provider: 'github',
        providerUserId: '1',
        username: 'forged-user',
        avatarUrl: null,
      },
      'patto-md-default-view-secret-key-change-in-production',
    );

    const response = await app.request(
      '/api/auth/me',
      { headers: { Cookie: `${AUTH_SESSION_COOKIE_NAME}=${token}` } },
      { ENVIRONMENT: 'production' },
    );

    assert.equal(response.status, 500);
    assert.equal(errorLog.mock.callCount(), 1);
    assert.equal(
      (errorLog.mock.calls[0]!.arguments[1] as Error).message,
      missingSecretError.message,
    );
  });
});
