import {
  DOCUMENT_MODIFIED_REASON,
  documentOwnershipResponseSchema,
  MAX_DOCUMENT_LIST_IDS,
  PRESIGNED_PUT_CONDITION_HEADER,
  PRESIGNED_PUT_CONDITION_VALUE,
  siteConfigResponseSchema,
  TURNSTILE_TOKEN_HEADER,
  type AuthUser,
  type CreatePatRequest,
  type CreatePatResponse,
  type DeletePatResponse,
  type DocumentClaimResponse,
  type DocumentCommitRequest,
  type DocumentCommitResponse,
  type DocumentExpiryFilter,
  type DocumentFolderSummary,
  type DocumentListResponse,
  type DocumentReportRequest,
  type DocumentReportResponse,
  type DocumentResponse,
  type DocumentUpdateRequest,
  type DocumentUpdateResponse,
  type DocumentVerifyPasscodeResponse,
  type FolderVerifyPasscodeResponse,
  type ExpirationPreset,
  type FolderDetailResponse,
  type FolderResponse,
  type SiteConfigResponse,
  type TagCountResponse,
  type UploadSignFileItem,
  type UploadSignOgpImage,
  type UploadSignResponse,
  type UserApiTokenListResponse,
} from '@patto-md/shared';

/**
 * APIのエンドポイントベースURLを取得する。
 * 環境変数 `PUBLIC_API_URL` が設定されている場合は優先して使用し、
 * 未設定時はローカル開発用デフォルトポート (`http://localhost:8787`) を使用する。
 *
 * @returns 正規化されたAPIベースURL。
 */
export function getApiBaseUrl(): string {
  if (
    typeof globalThis !== 'undefined' &&
    (globalThis as unknown as { __PATTO_API_URL__?: string }).__PATTO_API_URL__
  ) {
    return (
      globalThis as unknown as { __PATTO_API_URL__?: string }
    ).__PATTO_API_URL__!.replace(/\/+$/, '');
  }

  const envUrl = import.meta.env?.PUBLIC_API_URL;
  if (typeof envUrl === 'string' && envUrl.trim().length > 0) {
    return envUrl.trim().replace(/\/+$/, '');
  }

  return 'http://localhost:8787';
}

/**
 * サーバーサイド(SSR)実行時のAPIベースURLを解決する。
 *
 * 開発モード(`import.meta.env.DEV`)時はローカルAPI(`http://localhost:8787`)を優先し、
 * 本番環境ではCloudflare Workersランタイムの環境変数を参照する。
 *
 * @param locals - Astroの `locals` オブジェクト。
 * @returns 正規化されたAPIベースURL。
 */
export function resolveServerApiBaseUrl(locals?: unknown): string {
  if (import.meta.env.DEV) {
    const devUrl = import.meta.env.PUBLIC_API_URL;
    return typeof devUrl === 'string' && devUrl.trim().length > 0
      ? devUrl.trim().replace(/\/+$/, '')
      : 'http://localhost:8787';
  }

  const runtimeEnv = (
    locals as { runtime?: { env?: { PUBLIC_API_URL?: string } } } | undefined
  )?.runtime?.env;

  const runtimeUrl =
    runtimeEnv?.PUBLIC_API_URL || import.meta.env.PUBLIC_API_URL;
  if (typeof runtimeUrl === 'string' && runtimeUrl.trim().length > 0) {
    return runtimeUrl.trim().replace(/\/+$/, '');
  }

  return 'http://localhost:8787';
}

/**
 * Astro locals から Cloudflare Service Binding (`API`) の Fetcher 関数を取得する。
 * Service Binding が存在する場合は内部高速通信用の fetch を返し、
 * 存在しない環境(ローカル開発・テスト等)では標準のグローバル `fetch` を返す。
 *
 * @param locals - Astro の `locals` オブジェクト。
 * @returns リクエスト送信用の fetch 関数。
 */
export function getFetcher(locals?: unknown): typeof fetch {
  const service = (
    locals as
      { runtime?: { env?: { API?: { fetch: typeof fetch } } } } | undefined
  )?.runtime?.env?.API;

  if (service && typeof service.fetch === 'function') {
    return service.fetch.bind(service);
  }

  return fetch;
}

/**
 * API通信時のエラーを表現するクラス。
 */
export class ApiError extends Error {
  /** HTTPステータスコード。 */
  readonly status: number;
  /** 詳細情報オブジェクト。 */
  readonly details?: unknown;
  /** 回数の上限 (429) で断られたとき、`Retry-After` が示す、やり直せるまでの秒数。示されなかった場合は `undefined`。 */
  readonly retryAfterSeconds?: number;

  constructor(
    message: string,
    status: number,
    details?: unknown,
    options: { retryAfterSeconds?: number } = {},
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

/**
 * 更新が、編集の元にした版の後に他の更新があったために断られた (409) エラーか判定する。
 *
 * 更新の要求に `expectedUpdatedAt` を指定した場合に限り、API が返す。
 * 他の 409 (他の操作との競合、キーの重複) は含めない。
 *
 * @param error - 捕捉したエラー。
 * @returns 統合が要る断りなら `true`。
 */
export function isDocumentModifiedError(error: unknown): error is ApiError {
  if (!(error instanceof ApiError) || error.status !== 409) return false;
  const details = error.details;
  return (
    typeof details === 'object' &&
    details !== null &&
    (details as { reason?: unknown }).reason === DOCUMENT_MODIFIED_REASON
  );
}

/**
 * `Retry-After` ヘッダーの値を、秒数として読む。
 *
 * 秒数の形式のみを扱い、日時の形式や不正な値は `undefined` とする。
 * API は常に秒数で返す。
 *
 * @param value - ヘッダーの値。無ければ `null`。
 * @returns 0 以上の整数の秒数。読めない場合は `undefined`。
 */
export function parseRetryAfterSeconds(
  value: string | null,
): number | undefined {
  if (value === null || !/^\d+$/.test(value.trim())) {
    return undefined;
  }
  return Number.parseInt(value.trim(), 10);
}

/**
 * パスコード保護の文書で、本文が伏せられた応答を表すエラー。
 *
 * 本文を必要とする呼び出しが、空の本文を成功として扱わないようにするために投げる。
 * 解錠の画面の表示など、伏せられた状態を扱う呼び出しは、`fetchDocument` の `allowMasked` を指定して、例外にせず受け取る。
 */
export class ProtectedDocumentError extends ApiError {
  /** 本文と添付が伏せられた、保護文書の情報。 */
  readonly document: DocumentResponse;
  /** 原因のフォルダ。パスコード保護のフォルダが原因の場合に限り、文書自身の保護が原因なら `undefined`。 */
  readonly folder?: DocumentFolderSummary;

  constructor(
    document: DocumentResponse,
    message: string = 'このドキュメントはパスコードで保護されています。',
    folder?: DocumentFolderSummary,
  ) {
    super(message, 401);
    this.name = 'ProtectedDocumentError';
    this.document = document;
    this.folder = folder;
  }
}

/** 署名の要求で、更新する文書を示す情報。 */
export interface UploadSignDocumentAuth {
  /** 更新する文書の ID。 */
  documentId: string;
  /** 文書の編集用・更新用のトークン。 */
  token: string;
}

/**
 * サイト設定API (`GET /api/config`) を呼び出す。
 * 運用者がデプロイ時に設定した、画面の出し分けに必要な設定を返す。
 *
 * @param baseUrl - 接続先APIベースURL。未指定時は `getApiBaseUrl()` を使用する。
 * @param customFetch - 通信に使う関数。テストで差し替える。
 * @returns サイト設定。
 * @throws {ApiError} 接続、応答の状態、応答の形式のいずれかが不正な場合。
 */
export async function fetchSiteConfig(
  baseUrl: string = getApiBaseUrl(),
  customFetch: typeof fetch = fetch,
): Promise<SiteConfigResponse> {
  let response: Response;
  try {
    response = await customFetch(`${baseUrl}/api/config`, { method: 'GET' });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ApiError(`設定APIへの接続に失敗しました: ${detail}`, 0);
  }

  if (!response.ok) {
    throw new ApiError('サイト設定の取得に失敗しました。', response.status);
  }

  try {
    return siteConfigResponseSchema.parse(await response.json());
  } catch {
    throw new ApiError(
      'サイト設定の応答を解釈できませんでした。',
      response.status,
    );
  }
}

/**
 * アップロード署名発行API (`POST /api/upload/sign`) を呼び出す。
 *
 * @param files - 署名を要求するファイル一覧。
 * @param baseUrl - 接続先APIベースURL。未指定時は `getApiBaseUrl()` を使用する。
 * @param turnstileToken - Cloudflare Turnstile ボット検証トークン。
 * @param expiration - 有効期限プリセット。指定時は対応するプレフィックスが付与されたキーを発行する。
 * @param documentAuth - 更新する文書の ID とトークン。ログインせずにトークンで文書を更新するときに指定する。
 *   無期限の署名では必須で、匿名の作成を禁止するサイトでは、更新の署名を認めさせるために要る。
 * @param ogpImage - OGP 画像の署名の要求。添付とは別に署名される。
 * @returns 署名発行レスポンス。
 */
export async function requestUploadSign(
  files: UploadSignFileItem[],
  baseUrl: string = getApiBaseUrl(),
  turnstileToken?: string,
  expiration?: ExpirationPreset,
  documentAuth?: UploadSignDocumentAuth,
  ogpImage?: UploadSignOgpImage,
): Promise<UploadSignResponse> {
  const url = `${baseUrl}/api/upload/sign`;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (turnstileToken && turnstileToken.trim().length > 0) {
    headers[TURNSTILE_TOKEN_HEADER] = turnstileToken;
  }
  if (documentAuth) {
    headers.Authorization = `Bearer ${documentAuth.token}`;
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        files,
        ...(expiration ? { expiration } : {}),
        ...(documentAuth ? { documentId: documentAuth.documentId } : {}),
        ...(ogpImage ? { ogpImage } : {}),
      }),
      // API は別のオリジンにあるため、登録の要求と同じく、セッションの Cookie を明示して送る。
      credentials: 'include',
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ApiError(`署名APIへの接続に失敗しました: ${detail}`, 0);
  }

  if (!response.ok) {
    let errorMessage = '署名付きURLの発行に失敗しました。';
    let details: unknown;
    try {
      const errorJson = (await response.json()) as {
        error?: { message?: string; details?: unknown };
      };
      if (errorJson.error?.message) {
        errorMessage = errorJson.error.message;
      }
      details = errorJson.error?.details;
    } catch {
      /* noop */
    }
    throw new ApiError(errorMessage, response.status, details);
  }

  return (await response.json()) as UploadSignResponse;
}

/**
 * R2のPresigned PUT URLに対してバイナリを直接アップロードする。
 * 署名に含まれるヘッダー (`Content-Type` と、上書きを禁じる `If-None-Match: *`) を付け、ほかのヘッダーは付けない。
 * 同じキーにオブジェクトがあれば、R2 は 412 で拒否する。
 *
 * @param uploadUrl - 署名済みPUT URL。
 * @param fileOrBlob - アップロード対象のファイルまたはBlob実体。
 * @param mimeType - ファイルのMIMEタイプ。
 */
export async function uploadToR2(
  uploadUrl: string,
  fileOrBlob: Blob | File,
  mimeType: string,
): Promise<void> {
  let response: Response;
  try {
    response = await fetch(uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': mimeType,
        [PRESIGNED_PUT_CONDITION_HEADER]: PRESIGNED_PUT_CONDITION_VALUE,
      },
      body: fileOrBlob,
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ApiError(`ストレージへの転送に失敗しました: ${detail}`, 0);
  }

  if (!response.ok) {
    throw new ApiError(
      `ストレージへのアップロードに失敗しました(${response.status})。`,
      response.status,
    );
  }
}

/**
 * ドキュメント確定コミットAPI (`POST /api/documents`) を呼び出す。
 *
 * @param payload - コミット要求パラメータ。
 * @param baseUrl - 接続先APIベースURL。未指定時は `getApiBaseUrl()` を使用する。
 * @returns 確定コミットレスポンス。
 */
export async function commitDocument(
  payload: DocumentCommitRequest,
  baseUrl: string = getApiBaseUrl(),
): Promise<DocumentCommitResponse> {
  const url = `${baseUrl}/api/documents`;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      // API は別のオリジンにあるため、ログイン中の公開を所有者に結び付けるようにセッションの Cookie を送る。
      credentials: 'include',
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ApiError(`コミットAPIへの接続に失敗しました: ${detail}`, 0);
  }

  if (!response.ok) {
    let errorMessage = 'ドキュメントの保存に失敗しました。';
    let details: unknown;
    try {
      const errorJson = (await response.json()) as {
        error?: { message?: string; details?: unknown };
      };
      if (errorJson.error?.message) {
        errorMessage = errorJson.error.message;
      }
      details = errorJson.error?.details;
    } catch {
      /* noop */
    }
    throw new ApiError(errorMessage, response.status, details);
  }

  return (await response.json()) as DocumentCommitResponse;
}

/**
 * ドキュメント更新API (`PUT /api/documents/:id`) を呼び出す。
 *
 * @param id - ドキュメントID(`Slug`)。
 * @param payload - 更新パラメータ。
 * @param token - 認可トークン(`edit` または `modify` トークン)。トークンを持たないログイン中の所有者は `null` とし、セッションの Cookie で認可させる。
 * @param baseUrl - 接続先APIベースURL。未指定時は `getApiBaseUrl()` を使用する。
 * @returns ドキュメント更新レスポンス。
 */
export async function updateDocument(
  id: string,
  payload: DocumentUpdateRequest,
  token: string | null,
  baseUrl: string = getApiBaseUrl(),
): Promise<DocumentUpdateResponse> {
  /** ドキュメント更新APIのエンドポイントURL。 */
  const url = `${baseUrl}/api/documents/${id}`;

  /** 認可トークンを含むリクエストヘッダー。トークンが無い場合は、Cookie のセッションに認可を任せる。 */
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'PUT',
      headers,
      body: JSON.stringify(payload),
      // API は別のオリジンにあるため、セッションの Cookie を明示して送る。
      credentials: 'include',
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ApiError(
      `ドキュメント更新APIへの接続に失敗しました: ${detail}`,
      0,
    );
  }

  if (!response.ok) {
    let errorMessage = 'ドキュメントの更新に失敗しました。';
    let details: unknown;
    try {
      const errorJson = (await response.json()) as {
        error?: { message?: string; details?: unknown };
      };
      if (errorJson.error?.message) {
        errorMessage = errorJson.error.message;
      }
      details = errorJson.error?.details;
    } catch {
      /* noop */
    }
    throw new ApiError(errorMessage, response.status, details);
  }

  return (await response.json()) as DocumentUpdateResponse;
}

/** ドキュメント取得APIのレスポンス型。 */
export interface FetchDocumentResult {
  /** ドキュメントの詳細データ。 */
  document: DocumentResponse;
  /** レスポンスの `Cache-Control` ヘッダー値。 */
  cacheControl: string | null;
  /**
   * 本文が伏せられた原因のフォルダ。
   * `allowMasked` で受け取った、パスコード保護のフォルダが原因の 401 に限り、それ以外は `undefined`。
   * これがある場合に求めるのは、文書ではなくフォルダのパスコードである。
   */
  protectedFolder?: DocumentFolderSummary;
}

/**
 * ドキュメント詳細取得API (`GET /api/documents/:id`) を呼び出し、ドキュメント情報とキャッシュ制御ヘッダーを取得する。
 * パスコード保護ドキュメントで未認証(401)の場合は、本文が伏せられた応答として `ProtectedDocumentError` を投げる。
 * 伏せられた状態の保護メタデータを受け取りたい場合 (解錠の画面の表示など) は、`allowMasked` を指定する。
 *
 * @param id - ドキュメントID(`Slug`)。
 * @param baseUrl - 接続先APIのベースURL。未指定時は `getApiBaseUrl()` の戻り値を使用する。
 * @param customFetch - リクエスト送信に使用するカスタム fetch 関数(`Service Binding` 等)。
 * @param options - 認証 `Cookie` または `Bearer` トークンなどの追加オプション。
 *   `omitCredentials` を指定すると、ブラウザが自動で付ける `Cookie` を送らない。
 *   閲覧用の `Cookie` やセッションによる認可を除き、`Bearer` トークンだけの有効性を確かめる場合に使う。
 *   `includeCredentials` を指定すると、別のオリジンの API へもセッションの `Cookie` を送る。
 *   トークンを持たないログイン中の所有者が、保護文書の本文を取得する場合に使う。
 *   `allowMasked` を指定すると、本文が伏せられた保護文書の 401 を、例外にせず `isProtected` の文書として返す。
 *   `metaOnly` を指定すると、本文の全体と添付を読まず、題名や OGP の材料だけを求める (`content` は空文字列)。
 * @returns ドキュメント詳細および `Cache-Control` ヘッダー値を含むオブジェクト。
 */
export async function fetchDocument(
  id: string,
  baseUrl: string = getApiBaseUrl(),
  customFetch: typeof fetch = fetch,
  options?: {
    cookie?: string | null;
    token?: string | null;
    omitCredentials?: boolean;
    includeCredentials?: boolean;
    allowMasked?: boolean;
    metaOnly?: boolean;
  },
): Promise<FetchDocumentResult> {
  /** ドキュメント詳細取得APIのエンドポイントURL。 */
  const url = `${baseUrl}/api/documents/${id}${options?.metaOnly ? '?view=meta' : ''}`;

  const headers: Record<string, string> = {};
  if (options?.cookie) {
    headers.Cookie = options.cookie;
  }
  if (options?.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  let response: Response;
  try {
    response = await customFetch(url, {
      method: 'GET',
      headers,
      ...(options?.omitCredentials
        ? { credentials: 'omit' as const }
        : options?.includeCredentials
          ? { credentials: 'include' as const }
          : {}),
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ApiError(
      `ドキュメント取得APIへの接続に失敗しました: ${detail}`,
      0,
    );
  }

  if (!response.ok) {
    let errorMessage = 'ドキュメントの取得に失敗しました。';
    let details: unknown;
    let maskedDocument: DocumentResponse | undefined;
    let protectedFolder: DocumentFolderSummary | undefined;
    try {
      const errorJson = (await response.json()) as {
        error?: { message?: string; details?: unknown };
        document?: DocumentResponse;
        folder?: DocumentFolderSummary;
      };

      if (response.status === 401 && errorJson.document?.isProtected) {
        maskedDocument = errorJson.document;
        protectedFolder = errorJson.folder;
      }

      if (errorJson.error?.message) {
        errorMessage = errorJson.error.message;
      }
      details = errorJson.error?.details;
    } catch {
      /* noop */
    }

    if (maskedDocument) {
      if (options?.allowMasked) {
        return {
          document: maskedDocument,
          cacheControl: 'private, no-cache, no-store',
          protectedFolder,
        };
      }
      throw new ProtectedDocumentError(
        maskedDocument,
        errorMessage,
        protectedFolder,
      );
    }
    throw new ApiError(errorMessage, response.status, details);
  }

  /** APIから取得したドキュメント詳細レスポンス。 */
  const document = (await response.json()) as DocumentResponse;
  /** レスポンスから取得した `Cache-Control` ヘッダー値。 */
  const cacheControl = response.headers.get('cache-control');

  return {
    document,
    cacheControl,
  };
}

/**
 * パスコード照合API (`POST /api/documents/:id/verify-passcode`) を呼び出す。
 *
 * @param id - ドキュメントID(`Slug`)。
 * @param passcode - 入力されたパスコード文字列。
 * @param baseUrl - 接続先APIベースURL。未指定時は `getApiBaseUrl()` を使用する。
 * @returns パスコード照合レスポンス。
 */
export async function verifyPasscode(
  id: string,
  passcode: string,
  baseUrl: string = getApiBaseUrl(),
): Promise<DocumentVerifyPasscodeResponse> {
  const url = `${baseUrl}/api/documents/${id}/verify-passcode`;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers,
      credentials: 'include',
      body: JSON.stringify({ passcode }),
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ApiError(`パスコード照合APIへの接続に失敗しました: ${detail}`, 0);
  }

  if (!response.ok) {
    let errorMessage = 'パスコードの照合に失敗しました。';
    let details: unknown;
    try {
      const errorJson = (await response.json()) as {
        error?: { message?: string; details?: unknown };
      };
      if (errorJson.error?.message) {
        errorMessage = errorJson.error.message;
      }
      details = errorJson.error?.details;
    } catch {
      /* noop */
    }
    throw new ApiError(errorMessage, response.status, details);
  }

  return (await response.json()) as DocumentVerifyPasscodeResponse;
}

/** ドキュメント一覧取得オプションの定義。 */
export interface FetchDocumentsParams {
  /** 取得するページ番号(1始まり)。 */
  page?: number;
  /** 1ページあたりの取得件数。 */
  limit?: number;
  /**
   * 絞り込み対象のドキュメントID配列。
   *
   * 重複を除いて先頭から `MAX_DOCUMENT_LIST_IDS` 件までを送る。
   * 新しい順に並べて渡せば、上限を超えた分は古い文書から外れる。
   */
  ids?: string[];
  /** ログイン中ユーザー自身の所有ドキュメントのみを取得するかどうか。 */
  mine?: boolean;
  /**
   * タグで絞る式(タグ1件の指定も可)。
   *
   * 空白区切りは AND、`|` は OR、括弧はグループ、タグの直前の `-` は除外。
   * 前後が空白だけの場合は、指定がないものとして扱う。
   */
  tag?: string;
  /** このフォルダ(正規の slug または別名)の文書だけに絞る。 */
  folder?: string;
  /** `folder` の子孫のフォルダの文書も含めるかどうか。`folder` を指定しない場合は無視される。 */
  descendants?: boolean;
  /**
   * 有効期限の状態で絞る。`approaching` は期限が近いもの、`grace` は期限を過ぎて猶予の期間内にあるもの。
   * API が `mine` との併用だけを受け付けるため、`mine` でなければ送らない。
   */
  expiry?: Exclude<DocumentExpiryFilter, 'never'>;
  /**
   * 題名に含まれる文字列で絞る(部分一致)。
   *
   * API が `folder` か `mine` との併用だけを受け付けるため、どちらも指定しない場合は送らない。
   * 前後が空白だけの場合は、指定がないものとして扱う。
   */
  q?: string;
  /** 接続先APIのベースURL。 */
  baseUrl?: string;
  /** リクエスト送信に使用するカスタム fetch 関数(Service Binding 等)。 */
  customFetch?: typeof fetch;
}

/** ドキュメント一覧取得結果の型定義。 */
export interface FetchDocumentsResult {
  /** ドキュメント一覧レスポンスデータ。 */
  data: DocumentListResponse;
  /** レスポンスの `Cache-Control` ヘッダー値。 */
  cacheControl: string | null;
}

/**
 * ドキュメント一覧取得API (`GET /api/documents`) を呼び出し、一覧データとキャッシュ制御ヘッダーを取得する。
 *
 * @param params - 取得オプション。
 * @returns 一覧データおよび `Cache-Control` ヘッダー値を含むオブジェクト。
 */
export async function fetchDocuments(
  params: FetchDocumentsParams = {},
): Promise<FetchDocumentsResult> {
  const {
    page,
    limit,
    ids,
    mine,
    tag,
    folder,
    descendants,
    expiry,
    q,
    baseUrl = getApiBaseUrl(),
    customFetch = fetch,
  } = params;

  const query = new URLSearchParams();
  if (page !== undefined && page > 0) {
    query.set('page', String(page));
  }
  if (limit !== undefined && limit > 0) {
    query.set('limit', String(limit));
  }
  if (mine) {
    query.set('mine', 'true');
  } else if (ids && ids.length > 0) {
    const limitedIds = [...new Set(ids)].slice(0, MAX_DOCUMENT_LIST_IDS);
    query.set('ids', limitedIds.join(','));
  }
  const trimmedTag = tag?.trim();
  if (trimmedTag) {
    query.set('tag', trimmedTag);
  }
  if (folder) {
    query.set('folder', folder);
    if (descendants) {
      query.set('descendants', 'true');
    }
  }
  if (expiry && mine) {
    query.set('expiry', expiry);
  }
  const trimmedQuery = q?.trim();
  if (trimmedQuery && (mine || folder)) {
    query.set('q', trimmedQuery);
  }

  const queryString = query.toString();
  /** リクエスト先のエンドポイントURL。 */
  const url = `${baseUrl}/api/documents${queryString ? `?${queryString}` : ''}`;

  let response: Response;
  try {
    const fetchOptions: RequestInit = {
      method: 'GET',
    };
    // 自分の文書と、パスコード保護のフォルダの閲覧には、Cookie が要る。
    if (mine || folder) {
      fetchOptions.credentials = 'include';
    }
    response = await customFetch(url, fetchOptions);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ApiError(
      `ドキュメント一覧取得APIへの接続に失敗しました: ${detail}`,
      0,
    );
  }

  if (!response.ok) {
    let errorMessage = 'ドキュメント一覧の取得に失敗しました。';
    let details: unknown;
    try {
      const errorJson = (await response.json()) as {
        error?: { message?: string; details?: unknown };
      };
      if (errorJson.error?.message) {
        errorMessage = errorJson.error.message;
      }
      details = errorJson.error?.details;
    } catch {}
    throw new ApiError(errorMessage, response.status, details);
  }

  const data = (await response.json()) as DocumentListResponse;
  const cacheControl = response.headers.get('cache-control');

  return {
    data,
    cacheControl,
  };
}

/** タグの件数の取得オプションの定義。 */
export interface FetchTagCountsParams {
  /** ログイン中ユーザー自身の所有ドキュメントの範囲で数えるかどうか。 */
  mine?: boolean;
  /** このフォルダ(正規の slug または別名)の文書の範囲で数える。 */
  folder?: string;
  /** `folder` の子孫のフォルダの文書も数えるかどうか。`folder` を指定しない場合は無視される。 */
  descendants?: boolean;
  /** このタグの先頭の文字列で絞る(前方一致)。 */
  q?: string;
  /** 返すタグの最大件数。 */
  limit?: number;
  /** 接続先APIのベースURL。 */
  baseUrl?: string;
  /** リクエスト送信に使用するカスタム fetch 関数(Service Binding 等)。 */
  customFetch?: typeof fetch;
}

/** タグの件数の取得結果の型定義。 */
export interface FetchTagCountsResult {
  /** タグと件数の一覧と、件数を数えた範囲の種類。 */
  data: TagCountResponse;
  /** レスポンスの `Cache-Control` ヘッダー値。 */
  cacheControl: string | null;
}

/**
 * タグの件数取得API (`GET /api/tags`) を呼び出し、範囲の文書に付くタグを件数の多い順に取得する。
 *
 * 件数は、範囲の文書全体で数える(タグの絞り込みの式では絞らない)。
 * 通信の回数を抑えるため、呼び出し側は、利用者が候補の一覧を開いたときに一度だけ呼び、結果を範囲ごとに覚える。
 *
 * @param params - 取得オプション。
 * @returns 件数の一覧および `Cache-Control` ヘッダー値を含むオブジェクト。
 */
export async function fetchTagCounts(
  params: FetchTagCountsParams = {},
): Promise<FetchTagCountsResult> {
  const {
    mine,
    folder,
    descendants,
    q,
    limit,
    baseUrl = getApiBaseUrl(),
    customFetch = fetch,
  } = params;

  const query = new URLSearchParams();
  if (mine) {
    query.set('mine', 'true');
  }
  if (folder) {
    query.set('folder', folder);
    if (descendants) {
      query.set('descendants', 'true');
    }
  }
  if (q) {
    query.set('q', q);
  }
  if (limit !== undefined && limit > 0) {
    query.set('limit', String(limit));
  }

  const queryString = query.toString();
  /** リクエスト先のエンドポイントURL。 */
  const url = `${baseUrl}/api/tags${queryString ? `?${queryString}` : ''}`;

  let response: Response;
  try {
    const fetchOptions: RequestInit = { method: 'GET' };
    if (mine || folder) {
      fetchOptions.credentials = 'include';
    }
    response = await customFetch(url, fetchOptions);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ApiError(`タグの件数取得APIへの接続に失敗しました: ${detail}`, 0);
  }

  if (!response.ok) {
    let errorMessage = 'タグの件数の取得に失敗しました。';
    let details: unknown;
    try {
      const errorJson = (await response.json()) as {
        error?: { message?: string; details?: unknown };
      };
      if (errorJson.error?.message) {
        errorMessage = errorJson.error.message;
      }
      details = errorJson.error?.details;
    } catch {}
    throw new ApiError(errorMessage, response.status, details);
  }

  const data = (await response.json()) as TagCountResponse;
  return { data, cacheControl: response.headers.get('cache-control') };
}

/** パスコード保護のフォルダで、閲覧の認証が無いときに返る、名前と保護の状態。 */
export type ProtectedFolderSummary = Pick<
  FolderResponse,
  'id' | 'slug' | 'title' | 'isProtected'
>;

/**
 * パスコード保護のフォルダで、閲覧の認証が無く、名前と保護の状態だけが返された応答を表すエラー。
 *
 * 呼び出し側は、これを捕まえて、パスコードの入力画面を出す。
 */
export class ProtectedFolderError extends ApiError {
  /** 名前と保護の状態だけを持つ、フォルダの情報。 */
  readonly folder: ProtectedFolderSummary;

  constructor(
    folder: ProtectedFolderSummary,
    message: string = 'このフォルダはパスコードで保護されています。',
  ) {
    super(message, 401);
    this.name = 'ProtectedFolderError';
    this.folder = folder;
  }
}

/** フォルダ取得のオプション。 */
export interface FetchFolderParams {
  /** 正規の slug または別名。 */
  slug: string;
  /** 接続先APIのベースURL。 */
  baseUrl?: string;
  /** リクエスト送信に使用するカスタム fetch 関数(Service Binding 等)。 */
  customFetch?: typeof fetch;
  /** サーバー側の描画で、閲覧者の `Cookie` ヘッダーを引き継ぐための値。 */
  cookie?: string | null;
}

/** フォルダ取得の結果。 */
export interface FetchFolderResult {
  /** フォルダの詳細と、祖先、子フォルダ。 */
  data: FolderDetailResponse;
  /** レスポンスの `Cache-Control` ヘッダー値。 */
  cacheControl: string | null;
}

/**
 * フォルダ取得API (`GET /api/folders/:slug`) を呼び出す。
 *
 * パスコード保護のフォルダで閲覧の認証が無い場合は、名前と保護の状態を持つ `ProtectedFolderError` を投げる。
 * 閲覧の認証と所有者の確認に Cookie が要るため、ブラウザからは認証情報を含めて送る。
 *
 * @param params - 取得オプション。
 * @returns フォルダの詳細と `Cache-Control` ヘッダー値。
 * @throws {ProtectedFolderError} パスコードの認証が必要なとき。
 * @throws {ApiError} 取得に失敗したとき。接続に失敗した場合のステータスは 0。
 */
export async function fetchFolder(
  params: FetchFolderParams,
): Promise<FetchFolderResult> {
  const {
    slug,
    baseUrl = getApiBaseUrl(),
    customFetch = fetch,
    cookie,
  } = params;
  const url = `${baseUrl}/api/folders/${encodeURIComponent(slug)}`;

  const headers: Record<string, string> = {};
  if (cookie) {
    headers.Cookie = cookie;
  }

  let response: Response;
  try {
    response = await customFetch(url, {
      method: 'GET',
      headers,
      credentials: 'include',
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ApiError(`フォルダ取得APIへの接続に失敗しました: ${detail}`, 0);
  }

  if (!response.ok) {
    let errorMessage = 'フォルダの取得に失敗しました。';
    let details: unknown;
    let protectedFolder: ProtectedFolderSummary | undefined;
    try {
      const errorJson = (await response.json()) as {
        error?: { message?: string; details?: unknown };
        folder?: ProtectedFolderSummary;
      };
      if (errorJson.error?.message) {
        errorMessage = errorJson.error.message;
      }
      details = errorJson.error?.details;
      protectedFolder = errorJson.folder;
    } catch {
      /* noop */
    }
    if (response.status === 401 && protectedFolder) {
      throw new ProtectedFolderError(protectedFolder, errorMessage);
    }
    throw new ApiError(errorMessage, response.status, details);
  }

  const data = (await response.json()) as FolderDetailResponse;
  return { data, cacheControl: response.headers.get('cache-control') };
}

/**
 * 保護のフォルダのパスコード照合API (`POST /api/folders/:slug/verify-passcode`) を呼び出す。
 *
 * 成功すると、閲覧の認証の Cookie が設定される。
 *
 * @param slug - 正規の slug または別名。
 * @param passcode - 入力されたパスコード。
 * @param baseUrl - 接続先APIのベースURL。
 * @returns 照合の結果。
 * @throws {ApiError} 照合に失敗したとき。パスコードの不一致は 401、回数の超過は 429。
 */
export async function verifyFolderPasscode(
  slug: string,
  passcode: string,
  baseUrl: string = getApiBaseUrl(),
): Promise<FolderVerifyPasscodeResponse> {
  const url = `${baseUrl}/api/folders/${encodeURIComponent(slug)}/verify-passcode`;

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ passcode }),
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ApiError(`パスコード照合APIへの接続に失敗しました: ${detail}`, 0);
  }

  if (!response.ok) {
    let errorMessage = 'パスコードの照合に失敗しました。';
    let details: unknown;
    try {
      const errorJson = (await response.json()) as {
        error?: { message?: string; details?: unknown };
      };
      if (errorJson.error?.message) {
        errorMessage = errorJson.error.message;
      }
      details = errorJson.error?.details;
    } catch {
      /* noop */
    }
    throw new ApiError(errorMessage, response.status, details);
  }

  return (await response.json()) as FolderVerifyPasscodeResponse;
}

/**
 * 匿名ドキュメントの所有権移譲API (`POST /api/documents/:id/claim`) を呼び出す。
 *
 * @param id - 対象ドキュメントID(`slug`)。
 * @param editToken - 特権管理トークン(`edit_token`)。
 * @param baseUrl - 接続先APIのベースURL。
 * @returns 所有権移譲完了レスポンス。
 */
export async function claimDocument(
  id: string,
  editToken: string,
  baseUrl: string = getApiBaseUrl(),
): Promise<DocumentClaimResponse> {
  const url = `${baseUrl}/api/documents/${id}/claim`;

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      credentials: 'include',
      body: JSON.stringify({ editToken }),
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ApiError(`所有権移譲APIへの接続に失敗しました: ${detail}`, 0);
  }

  if (!response.ok) {
    let errorMessage = '所有権の移譲に失敗しました。';
    let details: unknown;
    try {
      const errorJson = (await response.json()) as {
        error?: { message?: string; details?: unknown };
      };
      if (errorJson.error?.message) {
        errorMessage = errorJson.error.message;
      }
      details = errorJson.error?.details;
    } catch {}
    throw new ApiError(errorMessage, response.status, details);
  }

  return (await response.json()) as DocumentClaimResponse;
}

/**
 * 現在ログイン中ユーザーの情報取得API (`GET /api/auth/me`) を呼び出す。
 *
 * 未ログインは、`user: null` の応答か 401 の応答で表す。
 * API の障害 (5xx など)、通信の失敗、応答の本文を解釈できない場合は、未ログインとは区別して例外にする。
 *
 * @param baseUrl - 接続先APIのベースURL。
 * @param customFetch - SSR実行時等に使用するカスタムfetch関数。
 * @param cookieHeader - SSR実行時に転送するCookie文字列(任意)。
 * @returns ログイン中ユーザー情報。未認証時は `null`。
 * @throws {ApiError} 未ログインとは判断できない失敗の場合。通信の失敗は `status` が 0。
 */
export async function fetchCurrentUser(
  baseUrl: string = getApiBaseUrl(),
  customFetch: typeof fetch = fetch,
  cookieHeader?: string,
): Promise<AuthUser | null> {
  const url = `${baseUrl}/api/auth/me`;

  const requestOptions: RequestInit = {
    method: 'GET',
    credentials: 'include',
  };
  if (cookieHeader) {
    requestOptions.headers = {
      Cookie: cookieHeader,
    };
  }

  let response: Response;
  try {
    response = await customFetch(url, requestOptions);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ApiError(`認証APIへの接続に失敗しました: ${detail}`, 0);
  }

  if (response.status === 401) {
    return null;
  }
  if (!response.ok) {
    throw new ApiError('ログイン状態の取得に失敗しました。', response.status);
  }

  try {
    const json = (await response.json()) as { user?: AuthUser | null };
    return json.user ?? null;
  } catch {
    throw new ApiError(
      'ログイン状態の応答を解釈できませんでした。',
      response.status,
    );
  }
}

/**
 * 文書の所有者の照会API (`GET /api/documents/:id/ownership`) を呼び出す。
 *
 * ログイン中のユーザー (セッションの Cookie) が、文書の所有者かを返す。
 * トークンを持たない端末で、所有者に編集の権限を与えるかを決めるために使う。
 *
 * @param id - ドキュメントID(`Slug`)。
 * @param baseUrl - 接続先APIのベースURL。未指定時は `getApiBaseUrl()` を使用する。
 * @returns 所有者であれば `true`。未ログインや所有者以外は `false`。
 * @throws {ApiError} 照会に失敗した場合。所有者でないとは区別する。通信の失敗は `status` が 0。
 */
export async function fetchDocumentOwnership(
  id: string,
  baseUrl: string = getApiBaseUrl(),
): Promise<boolean> {
  const url = `${baseUrl}/api/documents/${id}/ownership`;

  let response: Response;
  try {
    response = await fetch(url, { method: 'GET', credentials: 'include' });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ApiError(`所有者の照会APIへの接続に失敗しました: ${detail}`, 0);
  }

  if (!response.ok) {
    let errorMessage = '文書の所有者の照会に失敗しました。';
    try {
      const errorJson = (await response.json()) as {
        error?: { message?: string };
      };
      if (errorJson.error?.message) {
        errorMessage = errorJson.error.message;
      }
    } catch {
      /* noop */
    }
    throw new ApiError(errorMessage, response.status);
  }

  let json: unknown;
  try {
    json = await response.json();
  } catch {
    throw new ApiError(
      '所有者の照会の応答を解釈できませんでした。',
      response.status,
    );
  }
  const parsed = documentOwnershipResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new ApiError('所有者の照会の応答の形式が不正です。', response.status);
  }
  return parsed.data.isOwner;
}

/**
 * ログアウトAPI (`POST /api/auth/logout`) を呼び出す。
 *
 * @param baseUrl - 接続先APIのベースURL。
 * @returns ログアウト結果。
 */
export async function logout(
  baseUrl: string = getApiBaseUrl(),
): Promise<{ success: boolean }> {
  const url = `${baseUrl}/api/auth/logout`;

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      credentials: 'include',
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ApiError(`ログアウトAPIへの接続に失敗しました: ${detail}`, 0);
  }

  if (!response.ok) {
    throw new ApiError('ログアウトに失敗しました。', response.status);
  }

  return (await response.json()) as { success: boolean };
}

/**
 * ドキュメント通報API (`POST /api/documents/:id/report`) を呼び出す。
 *
 * @param id - 通報対象のドキュメントID (`Slug`)。
 * @param payload - 通報内容 (理由、補足詳細)。
 * @param turnstileToken - Turnstile検証トークン。
 * @param baseUrl - 接続先APIのベースURL。
 * @returns 通報受付レスポンス。
 */
export async function reportDocument(
  id: string,
  payload: DocumentReportRequest,
  turnstileToken: string,
  baseUrl: string = getApiBaseUrl(),
): Promise<DocumentReportResponse> {
  const url = `${baseUrl}/api/documents/${encodeURIComponent(id)}/report`;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    [TURNSTILE_TOKEN_HEADER]: turnstileToken,
  };

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ApiError(`通報APIへの接続に失敗しました: ${detail}`, 0);
  }

  if (!response.ok) {
    let errorMessage = '通報の送信に失敗しました。';
    try {
      const errorJson = (await response.json()) as {
        error?: { message?: string; details?: unknown };
      };
      if (errorJson.error?.message) {
        errorMessage = errorJson.error.message;
      }
    } catch {
      // JSONパース失敗時はデフォルトエラーメッセージを使用する。
    }

    throw new ApiError(errorMessage, response.status);
  }

  return (await response.json()) as DocumentReportResponse;
}

/**
 * ログイン中ユーザーが発行したパーソナルアクセストークン(PAT)一覧を取得する。
 *
 * @param baseUrl - 接続先APIのベースURL。
 * @param customFetch - SSR実行時等に使用するカスタムfetch関数。
 * @returns 発行済みトークン一覧レスポンス。
 */
export async function fetchUserTokens(
  baseUrl: string = getApiBaseUrl(),
  customFetch: typeof fetch = fetch,
): Promise<UserApiTokenListResponse> {
  const url = `${baseUrl}/api/user/tokens`;

  let response: Response;
  try {
    response = await customFetch(url, {
      method: 'GET',
      credentials: 'include',
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ApiError(`PAT一覧APIへの接続に失敗しました: ${detail}`, 0);
  }

  if (!response.ok) {
    let errorMessage = 'PAT一覧の取得に失敗しました。';
    try {
      const errorJson = (await response.json()) as {
        error?: { message?: string };
      };
      if (errorJson.error?.message) {
        errorMessage = errorJson.error.message;
      }
    } catch {
      // JSONパース失敗時はデフォルトメッセージを使用。
    }
    throw new ApiError(errorMessage, response.status);
  }

  return (await response.json()) as UserApiTokenListResponse;
}

/**
 * ログイン中ユーザーに対して新規パーソナルアクセストークン(PAT)を発行する。
 * 平文トークンは本レスポンスでのみ返却され、以降は二度と取得できない。
 *
 * @param payload - 新規発行パラメータ(名前、スコープ配列、有効期限プリセット)。
 * @param baseUrl - 接続先APIのベースURL。
 * @param customFetch - SSR実行時等に使用するカスタムfetch関数。
 * @returns 平文トークンを含む新規発行レスポンス。
 */
export async function createUserToken(
  payload: CreatePatRequest,
  baseUrl: string = getApiBaseUrl(),
  customFetch: typeof fetch = fetch,
): Promise<CreatePatResponse> {
  const url = `${baseUrl}/api/user/tokens`;

  let response: Response;
  try {
    response = await customFetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      credentials: 'include',
      body: JSON.stringify(payload),
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ApiError(`PAT発行APIへの接続に失敗しました: ${detail}`, 0);
  }

  if (!response.ok) {
    let errorMessage = 'PATの発行に失敗しました。';
    try {
      const errorJson = (await response.json()) as {
        error?: { message?: string };
      };
      if (errorJson.error?.message) {
        errorMessage = errorJson.error.message;
      }
    } catch {
      // JSONパース失敗時はデフォルトメッセージを使用。
    }
    throw new ApiError(errorMessage, response.status);
  }

  return (await response.json()) as CreatePatResponse;
}

/**
 * 指定されたIDのパーソナルアクセストークン(PAT)を失効・物理削除する。
 *
 * @param id - 失効対象トークンの一意識別子(UUID)。
 * @param baseUrl - 接続先APIのベースURL。
 * @param customFetch - SSR実行時等に使用するカスタムfetch関数。
 * @returns 削除完了レスポンス。
 */
export async function deleteUserToken(
  id: string,
  baseUrl: string = getApiBaseUrl(),
  customFetch: typeof fetch = fetch,
): Promise<DeletePatResponse> {
  const url = `${baseUrl}/api/user/tokens/${encodeURIComponent(id)}`;

  let response: Response;
  try {
    response = await customFetch(url, {
      method: 'DELETE',
      credentials: 'include',
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ApiError(`PAT失効APIへの接続に失敗しました: ${detail}`, 0);
  }

  if (!response.ok) {
    let errorMessage = 'PATの失効に失敗しました。';
    try {
      const errorJson = (await response.json()) as {
        error?: { message?: string };
      };
      if (errorJson.error?.message) {
        errorMessage = errorJson.error.message;
      }
    } catch {
      // JSONパース失敗時はデフォルトメッセージを使用。
    }
    throw new ApiError(errorMessage, response.status);
  }

  return (await response.json()) as DeletePatResponse;
}
