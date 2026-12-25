/**
 * MCP の OAuth 認可のメタデータ (`/.well-known/`) の検査。
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import app from '../src/index.ts';
import type { AppBindings } from '../src/types.ts';

const API_ORIGIN = 'https://api.example.test';
const WEB_ORIGIN = 'https://web.example.test';
const ALL_SCOPES = ['documents:read', 'documents:write', 'documents:delete'];

/** 認証の情報を一切持たずに、メタデータを取得する。 */
async function getMetadata(
  path: string,
  options: { origin?: string; frontendOrigin?: string } = {},
): Promise<Response> {
  const { origin = API_ORIGIN, frontendOrigin = WEB_ORIGIN } = options;
  return app.request(`${origin}${path}`, {}, {
    FRONTEND_ORIGIN: frontendOrigin,
  } as unknown as AppBindings);
}

describe('認可サーバーのメタデータ', () => {
  test('認証なしの取得に成功。', async () => {
    const res = await getMetadata('/.well-known/oauth-authorization-server');

    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), {
      issuer: API_ORIGIN,
      authorization_endpoint: `${WEB_ORIGIN}/oauth/authorize`,
      token_endpoint: `${API_ORIGIN}/api/oauth/token`,
      revocation_endpoint: `${API_ORIGIN}/api/oauth/revoke`,
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: [
        'client_secret_post',
        'client_secret_basic',
      ],
      revocation_endpoint_auth_methods_supported: [
        'client_secret_post',
        'client_secret_basic',
      ],
      scopes_supported: ALL_SCOPES,
    });
  });

  test('Web のオリジンの指定が無い workers.dev では、認可の画面を同じアカウントの Web に向けることに成功。', async () => {
    const res = await getMetadata('/.well-known/oauth-authorization-server', {
      origin: 'https://patto-md-api.example-user.workers.dev',
      frontendOrigin: '',
    });

    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.issuer, 'https://patto-md-api.example-user.workers.dev');
    assert.equal(
      body.authorization_endpoint,
      'https://patto-md-web.example-user.workers.dev/oauth/authorize',
    );
  });
});

describe('保護されたリソースのメタデータ', () => {
  const cases = [
    {
      path: '/.well-known/oauth-protected-resource',
      resource: `${API_ORIGIN}/api/mcp`,
    },
    {
      path: '/.well-known/oauth-protected-resource/api/mcp',
      resource: `${API_ORIGIN}/api/mcp`,
    },
    {
      path: '/.well-known/oauth-protected-resource/mcp',
      resource: `${API_ORIGIN}/mcp`,
    },
  ];

  for (const { path, resource } of cases) {
    test(`${path} の認証なしの取得に成功。`, async () => {
      const res = await getMetadata(path);

      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), {
        resource,
        authorization_servers: [API_ORIGIN],
        scopes_supported: ALL_SCOPES,
        bearer_methods_supported: ['header'],
      });
    });
  }

  test('示すリソースが MCP を受け付けることに成功。', async () => {
    for (const { resource } of cases) {
      const res = await app.request(resource, { method: 'POST' }, {
        FRONTEND_ORIGIN: WEB_ORIGIN,
      } as unknown as AppBindings);

      // 認証が無いことによる 401 で、未検出の 404 ではない。
      assert.equal(res.status, 401, resource);
    }
  });

  test('MCP 以外のパスを付けた取得の拒否に成功。', async () => {
    const res = await getMetadata(
      '/.well-known/oauth-protected-resource/api/documents',
    );

    assert.equal(res.status, 404);
  });
});
