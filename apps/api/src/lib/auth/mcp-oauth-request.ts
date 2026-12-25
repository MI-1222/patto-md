/**
 * MCP の OAuth の認可の要求 (クエリ) の検査と、接続元への戻り先の組み立て。
 *
 * クライアントと戻り先 (`client_id`、`redirect_uri`) の照合は D1 が要るため、呼び出し側が行う。
 *
 * @module
 */

import { TOKEN_SCOPES, type TokenScope } from '@patto-md/shared';
import { areAllowedMcpResources } from './mcp-oauth.ts';

/** 接続元へ `error` で返す、認可の要求の誤りの種類 (RFC 6749、RFC 8707)。 */
export type AuthorizationErrorCode =
  | 'access_denied'
  | 'invalid_request'
  | 'unsupported_response_type'
  | 'invalid_scope'
  | 'invalid_target';

/** 認可の要求の検査の結果。 */
export type AuthorizationRequestResult =
  | {
      ok: true;
      /** 要求された権限。`TOKEN_SCOPES` の順で、重複は無い。 */
      scopes: TokenScope[];
      /** PKCE の `code_challenge` (`S256`)。 */
      codeChallenge: string;
    }
  | {
      ok: false;
      error: AuthorizationErrorCode;
      /** 画面に出す誤りの内容。 */
      message: string;
    };

/** 2 回以上の指定を誤りとするパラメータ。`resource` は複数の指定が認められている (RFC 8707)。 */
const SINGLE_PARAMETERS = [
  'response_type',
  'scope',
  'state',
  'code_challenge',
  'code_challenge_method',
];

/** `S256` の `code_challenge` の形式 (SHA-256 の URL セーフな Base64)。 */
const CODE_CHALLENGE_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/**
 * 1 回だけ指定されたパラメータの値を返す。
 *
 * @param params - 要求のパラメータ。
 * @param name - パラメータの名前。
 * @returns 値。指定が無いか、2 回以上の場合は `null`。
 */
export function readSingleParam(
  params: URLSearchParams,
  name: string,
): string | null {
  const values = params.getAll(name);
  return values.length === 1 ? values[0]! : null;
}

/**
 * `client_id` と `redirect_uri` を除く、認可の要求の内容を検査する。
 *
 * PKCE (`S256`) は必須とする。`scope` の指定が無い場合は、すべての権限の要求とする。
 *
 * @param params - 認可の要求のパラメータ。
 * @param apiOrigin - API のオリジン。`resource` の照合に使う。
 * @returns 要求された権限と `code_challenge`。誤りがある場合は、その種類と内容。
 */
export function validateAuthorizationRequest(
  params: URLSearchParams,
  apiOrigin: string,
): AuthorizationRequestResult {
  const invalid = (
    error: AuthorizationErrorCode,
    message: string,
  ): AuthorizationRequestResult => ({ ok: false, error, message });

  if (SINGLE_PARAMETERS.some((name) => params.getAll(name).length > 1)) {
    return invalid('invalid_request', '要求のパラメータが重複しています。');
  }

  const responseType = params.get('response_type');
  if (responseType === null) {
    return invalid('invalid_request', '応答の形式の指定がありません。');
  }
  if (responseType !== 'code') {
    return invalid(
      'unsupported_response_type',
      '対応していない応答の形式です。',
    );
  }

  const codeChallenge = params.get('code_challenge') ?? '';
  if (
    params.get('code_challenge_method') !== 'S256' ||
    !CODE_CHALLENGE_PATTERN.test(codeChallenge)
  ) {
    return invalid(
      'invalid_request',
      'PKCE (S256) の指定がないか、形式が不正です。',
    );
  }

  const requested = (params.get('scope') ?? '').split(' ').filter(Boolean);
  if (
    requested.some(
      (scope) => !(TOKEN_SCOPES as readonly string[]).includes(scope),
    )
  ) {
    return invalid('invalid_scope', '対応していない権限が指定されています。');
  }

  if (!areAllowedMcpResources(params.getAll('resource'), apiOrigin)) {
    return invalid(
      'invalid_target',
      '接続先の指定が、このサーバーのMCPではありません。',
    );
  }

  return {
    ok: true,
    scopes:
      requested.length === 0
        ? [...TOKEN_SCOPES]
        : TOKEN_SCOPES.filter((scope) => requested.includes(scope)),
    codeChallenge,
  };
}

/**
 * 認可の結果を付けた、接続元への戻り先を組み立てる。
 *
 * `state` は、要求に 1 回だけ指定されていれば、そのまま返す。
 *
 * @param redirectUri - 登録済みのリダイレクト URI。
 * @param params - 認可の要求のパラメータ。
 * @param result - 認可コードか、誤りの種類。
 * @returns 戻り先の URL。
 */
export function buildClientRedirectUrl(
  redirectUri: string,
  params: URLSearchParams,
  result: { code: string } | { error: AuthorizationErrorCode },
): string {
  const url = new URL(redirectUri);
  for (const [name, value] of Object.entries(result)) {
    url.searchParams.set(name, value as string);
  }
  const state = readSingleParam(params, 'state');
  if (state !== null) {
    url.searchParams.set('state', state);
  }
  return url.toString();
}
