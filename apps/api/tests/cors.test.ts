import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { resolveAllowedOrigin } from '../src/lib/http/cors.ts';

/** 本番の API が受けるリクエスト URL の例。 */
const API_URL = 'https://patto-md-api.example-user.workers.dev/api/health';

/** 上記の API と同じアカウントの Web のオリジン。 */
const WEB_ORIGIN = 'https://patto-md-web.example-user.workers.dev';

/** ローカル開発の API が受けるリクエスト URL の例。 */
const LOCAL_API_URL = 'http://localhost:8787/api/health';

/** ローカル開発用の Web のオリジン一覧。 */
const LOCAL_ORIGINS = ['http://localhost:4321', 'http://127.0.0.1:4321'];

describe('CORS オリジン判定処理 (`resolveAllowedOrigin`)', () => {
  test('同じアカウントの Web の `workers.dev` オリジンを許可すること。', () => {
    assert.strictEqual(resolveAllowedOrigin(WEB_ORIGIN, API_URL), WEB_ORIGIN);
  });

  test('指定した `FRONTEND_ORIGIN` を、末尾スラッシュの有無によらず許可すること。', () => {
    const origin = 'https://patto-md.example.com';
    for (const configured of [origin, `${origin}/`]) {
      assert.strictEqual(
        resolveAllowedOrigin(origin, API_URL, configured),
        origin,
        `FRONTEND_ORIGIN: ${configured}`,
      );
    }
  });

  test('`FRONTEND_ORIGIN` の指定時は、導出される `workers.dev` オリジンを拒否すること。', () => {
    assert.strictEqual(
      resolveAllowedOrigin(WEB_ORIGIN, API_URL, 'https://patto-md.example.com'),
      null,
    );
  });

  test('自分のフロントエンドではない `workers.dev` と `pages.dev` のオリジンを拒否すること。', () => {
    for (const origin of [
      'https://evil-site.attacker.workers.dev',
      'https://patto-md-web.attacker.workers.dev',
      'https://other-app.example-user.workers.dev',
      'https://abc123-patto-md-web.example-user.workers.dev',
      'https://patto-md-web.pages.dev',
      'https://feature-branch.patto-md-web.pages.dev',
    ]) {
      assert.strictEqual(
        resolveAllowedOrigin(origin, API_URL),
        null,
        `Origin: ${origin}`,
      );
    }
  });

  test('ローカルの API では、ローカル開発用オリジンを許可すること。', () => {
    for (const reqUrl of [LOCAL_API_URL, 'http://127.0.0.1:8787/api/health']) {
      for (const origin of LOCAL_ORIGINS) {
        assert.strictEqual(
          resolveAllowedOrigin(origin, reqUrl, 'https://patto-md.example.com'),
          origin,
          `${reqUrl} <- ${origin}`,
        );
      }
    }
  });

  test('本番の API では、ローカル開発用オリジンを拒否すること。', () => {
    for (const origin of LOCAL_ORIGINS) {
      assert.strictEqual(
        resolveAllowedOrigin(origin, API_URL),
        null,
        `Origin: ${origin}`,
      );
    }
  });

  test('Web のオリジンを導出できないホストでは、指定が無ければローカル開発用オリジンを拒否すること。', () => {
    for (const reqUrl of [
      'https://api.example.com/api/health',
      'https://my-api.example-user.workers.dev/api/health',
      'https://abc123-patto-md-api.example-user.workers.dev/api/health',
    ]) {
      for (const origin of LOCAL_ORIGINS) {
        assert.strictEqual(
          resolveAllowedOrigin(origin, reqUrl),
          null,
          `${reqUrl} <- ${origin}`,
        );
      }
    }
  });

  test('無関係なオリジン、スキーム違い、空文字を拒否すること。', () => {
    for (const origin of [
      'https://malicious-site.com',
      `${WEB_ORIGIN}.attacker.com`,
      WEB_ORIGIN.replace('https:', 'http:'),
      'null',
      '',
    ]) {
      assert.strictEqual(
        resolveAllowedOrigin(origin, API_URL),
        null,
        `Origin: ${JSON.stringify(origin)}`,
      );
    }
  });
});
