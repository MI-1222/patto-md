import {
  folderResolveResponseSchema,
  PRESIGNED_PUT_CONDITION_HEADER,
  PRESIGNED_PUT_CONDITION_VALUE,
  type AuthMeResponse,
  type AuthUser,
  type DocumentCommitRequest,
  type DocumentCommitResponse,
  type ExpirationPreset,
  type UploadSignFileItem,
  type UploadSignResponse,
} from '@patto-md/shared';
import { readConfigFile } from './config.ts';

/**
 * ベース URL の指定を整える。前後の空白と、末尾のスラッシュを除く。
 *
 * @param value - 指定された URL。
 * @returns 整えた URL。指定が無い (未定義または空白だけ) 場合は `undefined`。
 */
function normalizeBaseUrl(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) {
    return undefined;
  }
  return trimmed.replace(/\/+$/, '');
}

/**
 * 接続先 API ベースURLを解決する。
 *
 * 優先順位:
 * 1. CLIコマンドライン引数 (`--api-url`)
 * 2. 環境変数 (`PATTO_API_URL`)
 * 3. 設定ファイル (`apiUrl`)
 *
 * 既定値は持たない。トークンを意図しない宛先へ送らないよう、どこにも指定が無い場合は `null` を返す。
 *
 * @param cliApiUrl - コマンドライン引数から渡されたAPI URL。
 * @param customConfigPath - テスト用等の明示的な設定ファイルパス。
 * @returns 解決された正規化済み API ベースURL。指定が無い場合は `null`。
 */
export async function resolveApiUrl(
  cliApiUrl?: string,
  customConfigPath?: string,
): Promise<string | null> {
  const fromCli = normalizeBaseUrl(cliApiUrl);
  if (fromCli !== undefined) {
    return fromCli;
  }

  const fromEnv = normalizeBaseUrl(process.env.PATTO_API_URL);
  if (fromEnv !== undefined) {
    return fromEnv;
  }

  const config = await readConfigFile(customConfigPath);
  return normalizeBaseUrl(config.apiUrl) ?? null;
}

/**
 * CLI実行に必要な接続先 API ベースURLを取得する。
 * 指定が無い場合は、指定方法の案内を含む例外をスローする。
 *
 * @param cliApiUrl - コマンドライン引数から渡されたAPI URL。
 * @param customConfigPath - テスト用等の明示的な設定ファイルパス。
 * @returns 解決された正規化済み API ベースURL。
 * @throws 接続先がどこにも指定されていない場合。
 */
export async function requireApiUrl(
  cliApiUrl?: string,
  customConfigPath?: string,
): Promise<string> {
  const apiUrl = await resolveApiUrl(cliApiUrl, customConfigPath);
  if (!apiUrl) {
    throw new Error(
      '接続先 API が設定されていません。' +
        "--api-url オプション、環境変数 PATTO_API_URL、または 'patto-md login --api-url <url>' で指定してください。",
    );
  }
  return apiUrl;
}

/**
 * 閲覧用フロントエンドベースURLを解決する。
 *
 * 優先順位:
 * 1. CLIコマンドライン引数 (`--frontend-url`)
 * 2. 環境変数 (`PATTO_FRONTEND_URL`)
 * 3. 設定ファイル (`frontendUrl`)
 * 4. API URLがローカルホストの場合は`http://localhost:4321`、`workers.dev`の場合はサブドメインから推測、それ以外はAPI URL
 *
 * @param cliFrontendUrl - コマンドライン引数から渡されたフロントエンドURL。
 * @param apiUrl - 解決済みのAPIベースURL。
 * @param customConfigPath - テスト用等の明示的な設定ファイルパス。
 * @returns 解決された正規化済みフロントエンドベースURL。
 */
export async function resolveFrontendUrl(
  cliFrontendUrl: string | undefined,
  apiUrl: string,
  customConfigPath?: string,
): Promise<string> {
  const fromCli = normalizeBaseUrl(cliFrontendUrl);
  if (fromCli !== undefined) {
    return fromCli;
  }

  const fromEnv = normalizeBaseUrl(process.env.PATTO_FRONTEND_URL);
  if (fromEnv !== undefined) {
    return fromEnv;
  }

  const config = await readConfigFile(customConfigPath);
  const fromConfig = normalizeBaseUrl(config.frontendUrl);
  if (fromConfig !== undefined) {
    return fromConfig;
  }

  if (apiUrl.includes('localhost') || apiUrl.includes('127.0.0.1')) {
    return 'http://localhost:4321';
  }

  if (apiUrl.includes('.workers.dev')) {
    return apiUrl.replace('patto-md-api.', 'patto-md-web.');
  }
  return apiUrl;
}

/** API通信エラーを表現するカスタムエラークラス。 */
export class CliApiError extends Error {
  /**
   * @param message - エラーの文言。
   */
  constructor(
    message: string,
    /** HTTP のステータス。通信に失敗した場合と、フォルダの解決の応答を解釈できない場合は `0`。 */
    public readonly statusCode: number,
    /** API が返したエラーの詳細。無い場合は `undefined`。 */
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'CliApiError';
  }
}

/**
 * `fetch` を呼び、通信そのものの失敗を `CliApiError` (ステータス 0) に変える。
 *
 * @param url - 要求先の URL。
 * @param init - `fetch` に渡す設定。
 * @param failureMessage - 通信に失敗したときの文言の前半。後ろに原因を続ける。
 * @returns 応答。ステータスは検査しない。
 * @throws {CliApiError} 通信に失敗した場合。
 */
async function fetchOrThrow(
  url: string,
  init: RequestInit,
  failureMessage: string,
): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new CliApiError(`${failureMessage}: ${detail}`, 0);
  }
}

/**
 * エラー応答の本文から、API が返した文言と詳細を読む。
 * 本文が JSON でない場合や、文言が無い場合は、渡された文言を使う。
 *
 * @param response - ステータスが成功でない応答。
 * @param fallbackMessage - API の文言が読めないときの文言。
 * @returns 文言と、API が返した詳細 (無い場合は `undefined`)。
 */
async function readApiError(
  response: Response,
  fallbackMessage: string,
): Promise<{ message: string; details: unknown }> {
  let message = fallbackMessage;
  let details: unknown;
  try {
    const errorJson = (await response.json()) as {
      error?: { message?: string; details?: unknown };
    };
    if (errorJson.error?.message) {
      message = errorJson.error.message;
    }
    details = errorJson.error?.details;
  } catch {
    /* noop */
  }
  return { message, details };
}

/**
 * R2 直接アップロード用 Presigned PUT URL の署名発行を要求する。
 *
 * @param files - アップロード対象のファイルメタデータ一覧。
 * @param expiration - 有効期限プリセット。
 * @param pat - パーソナルアクセストークン。
 * @param apiUrl - APIベースURL。
 * @returns 署名発行レスポンス。
 * @throws {CliApiError} 通信に失敗した場合と、応答が成功でない場合。
 * @throws 成功の応答の本文が JSON でない場合。
 */
export async function requestUploadSign(
  files: UploadSignFileItem[],
  expiration: ExpirationPreset,
  pat: string,
  apiUrl: string,
): Promise<UploadSignResponse> {
  const url = `${apiUrl}/api/upload/sign`;

  const response = await fetchOrThrow(
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${pat}`,
      },
      body: JSON.stringify({
        files,
        expiration,
      }),
    },
    '署名APIへの接続に失敗しました',
  );

  if (!response.ok) {
    const { message, details } = await readApiError(
      response,
      `署名URLの発行に失敗しました(${response.status})。`,
    );
    throw new CliApiError(message, response.status, details);
  }

  return (await response.json()) as UploadSignResponse;
}

/**
 * R2 Presigned PUT URL に対してバイナリを直接アップロードする。
 * SigV4 署名の整合性を保つため、署名に含まれるヘッダー (`Content-Type` と、上書きを禁じる `If-None-Match: *`) だけを付ける。
 * 同じキーにオブジェクトがあれば、R2 は 412 で拒否する。
 *
 * @param uploadUrl - 署名済みPUT URL。
 * @param body - アップロードするバイナリデータ (`Buffer` または `Uint8Array`)。
 * @param mimeType - 署名時と同一のMIMEタイプ。
 * @throws {CliApiError} 通信に失敗した場合と、応答が成功でない場合。
 */
export async function uploadDirectToR2(
  uploadUrl: string,
  body: Buffer | Uint8Array,
  mimeType: string,
): Promise<void> {
  const response = await fetchOrThrow(
    uploadUrl,
    {
      method: 'PUT',
      headers: {
        'Content-Type': mimeType,
        [PRESIGNED_PUT_CONDITION_HEADER]: PRESIGNED_PUT_CONDITION_VALUE,
      },
      body: body as unknown as BodyInit,
    },
    'ストレージへの直接転送に失敗しました',
  );

  if (!response.ok) {
    throw new CliApiError(
      `ストレージへのアップロードに失敗しました(${response.status})。`,
      response.status,
    );
  }
}

/**
 * ドキュメント確定コミットAPIを呼び出す。
 *
 * @param payload - コミット要求パラメータ。
 * @param pat - パーソナルアクセストークン。
 * @param apiUrl - APIベースURL。
 * @returns 確定コミットレスポンス。
 * @throws {CliApiError} 通信に失敗した場合と、応答が成功でない場合。
 * @throws 成功の応答の本文が JSON でない場合。
 */
export async function commitDocument(
  payload: DocumentCommitRequest,
  pat: string,
  apiUrl: string,
): Promise<DocumentCommitResponse> {
  const url = `${apiUrl}/api/documents`;

  const response = await fetchOrThrow(
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${pat}`,
      },
      body: JSON.stringify(payload),
    },
    'コミットAPIへの接続に失敗しました',
  );

  if (!response.ok) {
    const { message, details } = await readApiError(
      response,
      `ドキュメントの保存に失敗しました(${response.status})。`,
    );
    throw new CliApiError(message, response.status, details);
  }

  return (await response.json()) as DocumentCommitResponse;
}

/**
 * フォルダの slug (正規の値と別名のどちらでも可) から、フォルダの ID を引く (`GET /api/folders/:slug/resolve`)。
 *
 * この API は、フォルダの内容と保護の状態を返さず、認証も要らない。投稿の権限は、登録の要求のときに API が確かめる。
 *
 * @param slug - 正規の slug または別名。
 * @param apiUrl - APIベースURL。
 * @returns フォルダの ID と、正規の slug (別名で引いた場合も、正規の値)。
 * @throws {CliApiError} フォルダが無い場合 (404) や、通信に失敗した場合。
 */
export async function resolveFolder(
  slug: string,
  apiUrl: string,
): Promise<{ id: string; slug: string }> {
  const url = `${apiUrl}/api/folders/${encodeURIComponent(slug)}/resolve`;

  const response = await fetchOrThrow(
    url,
    { method: 'GET' },
    'フォルダの解決APIへの接続に失敗しました',
  );

  if (response.status === 404) {
    throw new CliApiError(`フォルダが見つかりません: ${slug}`, response.status);
  }
  if (!response.ok) {
    const { message } = await readApiError(
      response,
      `フォルダの解決に失敗しました(${response.status})。`,
    );
    throw new CliApiError(message, response.status);
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  const parsed = folderResolveResponseSchema.safeParse(data);
  if (!parsed.success || parsed.data.id === '') {
    throw new CliApiError('フォルダの解決の応答を解釈できませんでした。', 0);
  }
  return { id: parsed.data.id, slug: parsed.data.slug };
}

/** CLIで扱う認証済みユーザー詳細情報型。 */
export interface CurrentUserInfo extends AuthUser {
  /** PAT認可スコープ一覧(任意)。 */
  scopes?: string[];
  /** PATトークン名(任意)。 */
  tokenName?: string;
}

/**
 * PATを用いてログイン中ユーザー情報を取得する (`GET /api/auth/me`)。
 *
 * @param pat - パーソナルアクセストークン。
 * @param apiUrl - APIベースURL。
 * @returns 認証成功時はユーザー情報(スコープ・トークン名含む)、未認証・無効・接続失敗時は `null`。
 */
export async function fetchCurrentUser(
  pat: string,
  apiUrl: string,
): Promise<CurrentUserInfo | null> {
  const url = `${apiUrl}/api/auth/me`;

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${pat}`,
      },
    });

    if (!response.ok) {
      return null;
    }

    const data = (await response.json()) as AuthMeResponse;
    if (!data.user) {
      return null;
    }

    return {
      ...data.user,
      scopes: data.scopes,
      tokenName: data.tokenName,
    };
  } catch {
    return null;
  }
}

/**
 * PATの有効性およびAPIサーバーとの疎通を確認する。
 * `GET /api/auth/me` を呼び出し、有効なユーザー情報が返却されるかを判定する。
 *
 * @param pat - パーソナルアクセストークン。
 * @param apiUrl - APIベースURL。
 * @returns 疎通および認可成功時は `true`、認証失敗または無効な場合は `false`。
 */
export async function verifyPatConnectivity(
  pat: string,
  apiUrl: string,
): Promise<boolean> {
  const user = await fetchCurrentUser(pat, apiUrl);
  return user !== null;
}
