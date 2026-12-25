/**
 * MCP の OAuth のトークンと失効のエンドポイントの、クライアント認証の Hono ミドルウェア。
 *
 * @module
 */

import { hashToken, timingSafeEqualHex } from '@patto-md/shared';
import type { Context, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { respondOAuthError } from '../lib/http/oauth-responses.ts';
import type { AppEnv } from '../types.ts';

/** 要求の本文の大きさの上限 (バイト)。 */
const MAX_FORM_BODY_BYTES = 16 * 1024;

/** 2 回以上の指定を誤りとするパラメータ。`resource` は複数の指定が認められている (RFC 8707)。 */
const SINGLE_PARAMETERS = [
  'grant_type',
  'code',
  'redirect_uri',
  'code_verifier',
  'refresh_token',
  'scope',
  'token',
  'token_type_hint',
  'client_id',
  'client_secret',
];

/** クライアントの資格情報。 */
interface ClientCredentials {
  clientId: string;
  clientSecret: string;
}

/**
 * `Authorization: Basic` の資格情報を取り出す。
 *
 * ID と Secret は、フォームの符号化をしてから連結した値である (RFC 6749 2.3.1)。
 *
 * @param encoded - `Basic ` の後の Base64 の文字列。
 * @returns 資格情報。読めない場合は `null`。
 */
function decodeBasicCredentials(encoded: string): ClientCredentials | null {
  const decode = (value: string) =>
    decodeURIComponent(value.replaceAll('+', ' '));
  try {
    const text = atob(encoded.trim());
    const separator = text.indexOf(':');
    if (separator < 0) {
      return null;
    }
    return {
      clientId: decode(text.slice(0, separator)),
      clientSecret: decode(text.slice(separator + 1)),
    };
  } catch {
    return null;
  }
}

/**
 * クライアント認証の失敗の応答を返す。
 *
 * @param c - 要求のコンテキスト。
 * @param usedBasic - `Authorization` で認証を試みた場合は `true`。`WWW-Authenticate` を付ける。
 */
function respondInvalidClient(
  c: Context<AppEnv>,
  usedBasic: boolean,
): Response {
  if (usedBasic) {
    c.header('WWW-Authenticate', 'Basic realm="patto-md"');
  }
  return respondOAuthError(c, 'invalid_client', 401);
}

/** 応答のキャッシュを禁じるヘッダーを付ける。 */
function forbidCaching(c: Context): void {
  c.header('Cache-Control', 'no-store');
  c.header('Pragma', 'no-cache');
}

/** フォームの本文を読み、クライアントを認証する。 */
const authenticateClient: MiddlewareHandler<AppEnv> = async (c, next) => {
  forbidCaching(c);

  const contentType = c.req.header('Content-Type') ?? '';
  if (
    contentType.split(';')[0]!.trim().toLowerCase() !==
    'application/x-www-form-urlencoded'
  ) {
    return respondOAuthError(c, 'invalid_request');
  }
  const form = new URLSearchParams(await c.req.text());
  if (SINGLE_PARAMETERS.some((name) => form.getAll(name).length > 1)) {
    return respondOAuthError(c, 'invalid_request');
  }

  const basic = /^Basic\s+(.*)$/i.exec(c.req.header('Authorization') ?? '');
  let credentials: ClientCredentials | null;
  if (basic) {
    // 認証の方式は、1 つの要求で 1 つに限る (RFC 6749 2.3)。
    if (form.has('client_secret')) {
      return respondOAuthError(c, 'invalid_request');
    }
    credentials = decodeBasicCredentials(basic[1]!);
    const formClientId = form.get('client_id');
    if (credentials && formClientId !== null) {
      if (formClientId !== credentials.clientId) {
        return respondOAuthError(c, 'invalid_request');
      }
    }
  } else {
    const clientId = form.get('client_id');
    const clientSecret = form.get('client_secret');
    credentials = clientId && clientSecret ? { clientId, clientSecret } : null;
  }
  if (!credentials) {
    return respondInvalidClient(c, basic !== null);
  }

  let client: { secret_hash: string } | null;
  try {
    client = await c.env.DB.prepare(
      'SELECT secret_hash FROM oauth_clients WHERE id = ?',
    )
      .bind(credentials.clientId)
      .first<{ secret_hash: string }>();
  } catch (error) {
    console.error('D1 からの OAuth クライアントの参照に失敗しました。', error);
    return respondOAuthError(c, 'server_error', 500);
  }
  if (
    !client ||
    !timingSafeEqualHex(
      await hashToken(credentials.clientSecret),
      client.secret_hash,
    )
  ) {
    return respondInvalidClient(c, basic !== null);
  }

  c.set('oauthClient', { clientId: credentials.clientId, form });
  return next();
};

/**
 * クライアント認証を必須とするミドルウェアを返す。
 *
 * `client_secret_post` と `client_secret_basic` を受け付ける。認証に成功した場合は、
 * `c.get('oauthClient')` に `client_id` とフォームの内容を保存する。
 * 本文は `application/x-www-form-urlencoded` に限り、大きすぎる本文は 413 になる。
 * 応答には、キャッシュを禁じるヘッダーを付ける。
 *
 * @returns Hono のミドルウェアの配列。
 */
export function createOAuthClientAuthMiddleware(): [
  MiddlewareHandler<AppEnv>,
  MiddlewareHandler<AppEnv>,
] {
  return [
    bodyLimit({
      maxSize: MAX_FORM_BODY_BYTES,
      onError: (c) => {
        forbidCaching(c);
        return c.json({ error: 'invalid_request' }, 413);
      },
    }),
    authenticateClient,
  ];
}
