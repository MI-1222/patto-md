import {
  ALLOWED_TEXT_MIME_TYPES,
  createAssetHeaders,
  EXPIRATION_R2_PREFIX_MAP,
  MAX_SINGLE_FILE_SIZE,
  PRESIGNED_URL_EXPIRATION_SECONDS,
  type ExpirationPreset,
} from '@patto-md/shared';
import { AwsClient } from 'aws4fetch';

export { isValidR2Key } from '@patto-md/shared';

/** デフォルトのR2バケット名。 */
export const DEFAULT_R2_BUCKET_NAME = 'patto-md-r2';

/**
 * 有効期限プリセットに対応するR2オブジェクトキーのプレフィックスを取得する。
 *
 * @param expiration - 有効期限プリセット。
 * @returns R2オブジェクトキーのプレフィックス。
 */
export function getExpirationPrefix(expiration: ExpirationPreset): string {
  return EXPIRATION_R2_PREFIX_MAP[expiration] ?? 'exp-7d/';
}

/**
 * R2オブジェクトキーから有効期限プレフィックスを抽出する。
 *
 * @param key - R2オブジェクトキー。
 * @returns 抽出されたプレフィックス。プレフィックスが存在しない場合は `null`。
 */
export function extractExpirationPrefix(key: string): string | null {
  const match = key.match(/^(exp-(?:1d|7d|30d)\/|permanent\/)/);
  return match ? match[1] : null;
}

/**
 * ドキュメント情報から期待されるR2オブジェクトキーの失効プレフィックスを解決する。
 * 本文キーにプレフィックスが含まれる場合はそれを優先し、
 * 移行前のキー(temp/uploads/)等の場合は有効期限日時(expires_at)から算出する。
 *
 * @param doc - ドキュメントレコード情報。
 * @returns 期待される失効プレフィックス文字列。
 */
export function resolveDocumentExpectedPrefix(doc: {
  content_r2_key: string;
  expires_at: string | null;
  created_at?: string;
}): string {
  const extracted = extractExpirationPrefix(doc.content_r2_key);
  if (extracted) {
    return extracted;
  }

  if (doc.expires_at === null) {
    return 'permanent/';
  }

  if (doc.created_at) {
    const expiresMs = new Date(doc.expires_at).getTime();
    const createdMs = new Date(doc.created_at).getTime();
    const diffHours = (expiresMs - createdMs) / (1000 * 60 * 60);

    if (diffHours <= 36) {
      return 'exp-1d/';
    }
    if (diffHours <= 14 * 24) {
      return 'exp-7d/';
    }
    return 'exp-30d/';
  }

  return 'exp-7d/';
}

/**
 * 既存のR2オブジェクトキーのプレフィックスを新しいプレフィックスへ付け替える。
 *
 * @param oldKey - 付け替え元のR2オブジェクトキー。
 * @param newPrefix - 付け替え先のプレフィックス。
 * @returns 新しいプレフィックスが付与されたR2オブジェクトキー。
 */
export function migrateR2KeyPrefix(oldKey: string, newPrefix: string): string {
  const stripped = oldKey.replace(/^(?:exp-(?:1d|7d|30d)\/|permanent\/)/, '');
  const normalized = stripped.startsWith('temp/')
    ? stripped.slice('temp/'.length)
    : stripped;
  return `${newPrefix}${normalized}`;
}

/**
 * 指定のプレフィックスに、元のファイル名を持つ未使用のキーを作る。
 *
 * @param oldKey - ファイル名の取得元のキー。
 * @param newPrefix - 作るキーのプレフィックス。
 * @returns 新しい識別子を持つキー。
 */
export function createUniqueR2Key(oldKey: string, newPrefix: string): string {
  const fileName = oldKey.slice(oldKey.lastIndexOf('/') + 1);
  return `${newPrefix}uploads/${crypto.randomUUID()}/${fileName}`;
}

/**
 * 有効期限の変更で、オブジェクトを移す先のキーを決める。
 *
 * プレフィックスが変わる場合は、毎回新しい識別子を持つキーにする。
 * 手放したキー名を再び使うと、別の要求の遅れた削除が現在の実体に当たる。
 *
 * @param oldKey - 現在のR2オブジェクトキー。
 * @param newPrefix - 変更後のプレフィックス。
 * @returns 移動先のキー。プレフィックスを付け替えても変わらない場合は `oldKey`。
 */
export function relocateR2Key(oldKey: string, newPrefix: string): string {
  return migrateR2KeyPrefix(oldKey, newPrefix) === oldKey
    ? oldKey
    : createUniqueR2Key(oldKey, newPrefix);
}

/**
 * R2バケット内のオブジェクトを、指定のキーへコピーする。
 * 同一キーの場合は再PUTし、起算日(Creation Time)を更新する。
 *
 * コピー元は削除しない。参照の付け替えが失敗しても実体を失わないように、
 * 削除は呼び出し元が参照の更新後に行う。
 *
 * @param bucket - R2バケットバインディング。
 * @param sourceKey - コピー元のオブジェクトキー。
 * @param destinationKey - コピー先のオブジェクトキー。
 * @returns コピーした場合は true。コピー元が存在しない場合は false。
 */
export async function copyR2Object(
  bucket: R2Bucket,
  sourceKey: string,
  destinationKey: string,
): Promise<boolean> {
  const object = await bucket.get(sourceKey);
  if (!object) {
    return false;
  }

  await bucket.put(destinationKey, object.body, {
    httpMetadata: object.httpMetadata,
    customMetadata: object.customMetadata,
  });
  return true;
}

/**
 * ファイル名をサニタイズし、パストラバーサルや不正文字を排除する。
 *
 * 結果は、署名 URL、本文の `/api/assets/<key>`、配信の URL にエンコードせず埋め込まれる。
 * `#` は断片の開始とみなされ、`+` は署名で空白と扱われるため、ASCII の文字は
 * 英数字と `.`、`_`、`-` だけを残す。非 ASCII の文字は、制御文字、空白、対にならないサロゲートを除いて残す。
 * 対にならないサロゲートは、URL では U+FFFD になり、キーと保存先がずれる。
 * 連続するドットは、`isValidR2Key` がキーを拒否するため 1 つにまとめる。
 *
 * @param fileName 元のファイル名。
 * @returns サニタイズされた安全なファイル名。
 */
export function sanitizeFileName(fileName: string): string {
  /** パス区切り文字で分割し、最後の要素(ファイル名部分)を取得したベースファイル名。 */
  const baseName = fileName.split(/[/\\]/).pop() ?? '';

  /** 空白、記号、制御文字、対にならないサロゲートをアンダースコアに置換し、先頭のドットや端のアンダースコアを除去したファイル名。 */
  const sanitized = baseName
    .replace(/\s+/g, '_')
    .replace(/(?![A-Za-z0-9._-])\p{ASCII}|[\p{Cc}\p{Cs}]/gu, '_')
    .replace(/\.{2,}/g, '.')
    .replace(/^\.+/, '')
    .replace(/^_+|_+$/g, '');

  // ドットだけの名前は、URL のパスでは階層の移動とみなされる。
  return sanitized.length > 0 && !/^\.+$/.test(sanitized) ? sanitized : 'file';
}

/**
 * R2上に配置するオブジェクトキーを生成する。
 * 指定された有効期限プリセットに応じたライフサイクルプレフィックスを先頭に付与する。
 *
 * @param fileId - 一意なファイル識別子(UUID)。
 * @param fileName - 元のファイル名。
 * @param expiration - 有効期限プリセット(未指定時は `'7days'`)。
 * @returns R2オブジェクトキー。
 */
export function generateR2Key(
  fileId: string,
  fileName: string,
  expiration: ExpirationPreset = '7days',
): string {
  const safeName = sanitizeFileName(fileName);
  const prefix = getExpirationPrefix(expiration);
  return `${prefix}uploads/${fileId}/${safeName}`;
}

/** Presigned PUT URL生成のパラメータ定義。 */
export interface CreatePresignedPutUrlParams {
  /** Cloudflare アカウントID。 */
  accountId: string;

  /** R2 API トークンのアクセスキーID。 */
  accessKeyId: string;

  /** R2 API トークンのシークレットアクセスキー。 */
  secretAccessKey: string;

  /** 対象のR2バケット名。 */
  bucketName?: string;

  /** R2上の保存先オブジェクトキー。 */
  r2Key: string;

  /** PUT で送る `Content-Type`。署名に含め、異なる値の PUT は R2 が拒否する。 */
  contentType: string;

  /** PUT する本体のバイト数。指定時は署名に含め、異なる大きさの PUT は R2 が拒否する。 */
  contentLength?: number;

  /** 署名の有効期限(秒単位)。未指定時はデフォルト値を使用する。 */
  expiresInSeconds?: number;
}

/**
 * R2への直接アップロード(HTTP PUT)用Presigned URLを生成する。
 *
 * @param params 署名生成パラメータ。
 * @returns 署名済みアップロードURL。
 */
export async function createPresignedPutUrl(
  params: CreatePresignedPutUrlParams,
): Promise<string> {
  const bucketName = params.bucketName || DEFAULT_R2_BUCKET_NAME;
  const expiresIn = params.expiresInSeconds ?? PRESIGNED_URL_EXPIRATION_SECONDS;

  const endpointUrl = new URL(
    `https://${params.accountId}.r2.cloudflarestorage.com/${bucketName}/${params.r2Key}`,
  );
  endpointUrl.searchParams.set('X-Amz-Expires', expiresIn.toString());

  const client = new AwsClient({
    accessKeyId: params.accessKeyId,
    secretAccessKey: params.secretAccessKey,
    service: 's3',
    region: 'auto',
  });

  const headers: Record<string, string> = {
    'Content-Type': params.contentType,
  };
  if (params.contentLength !== undefined) {
    headers['Content-Length'] = String(params.contentLength);
  }

  /** クエリストリング形式でSigV4署名を付与したリクエスト。 */
  const signedRequest = await client.sign(endpointUrl.toString(), {
    method: 'PUT',
    headers,
    aws: {
      signQuery: true,
      // 既定では `Content-Type` と `Content-Length` が署名の対象から外れる。
      allHeaders: true,
    },
  });

  return signedRequest.url;
}

/** R2クライアント認証情報の定義。 */
export interface R2ClientCredentials {
  accountId?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  bucketName?: string;
}

/**
 * 読み取りのフォールバックに使う S3 互換 API の資格情報を、環境変数から解決する。
 *
 * 署名付き PUT はローカル開発でも実ストレージへ保存するが、バインディングが読むのは
 * ローカルの R2 である。この差を埋めるためのフォールバックなので、開発環境に限る。
 * 本番も署名用の資格情報を持つため、資格情報の有無ではなく `ENVIRONMENT` で判定する。
 * 指定漏れや綴り違いで本番が外部へ要求しないように、開発環境を明示した場合だけ返す。
 *
 * @param env - Workers の環境変数。
 * @returns 資格情報。`ENVIRONMENT` が `development` でない場合は `undefined`。
 */
export function resolveR2FallbackCredentials(env: {
  ENVIRONMENT?: string;
  CLOUDFLARE_ACCOUNT_ID?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  R2_BUCKET_NAME?: string;
}): R2ClientCredentials | undefined {
  if (env.ENVIRONMENT !== 'development') {
    return undefined;
  }

  return {
    accountId: env.CLOUDFLARE_ACCOUNT_ID,
    accessKeyId: env.R2_ACCESS_KEY_ID,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    bucketName: env.R2_BUCKET_NAME,
  };
}

/**
 * S3 互換 API のオブジェクトの URL を組み立てる。
 *
 * キーをそのまま連結すると、URL の解析がタブの除去や `%2e%2e` の解釈でパスを遡り、
 * バケットの一覧や別のバケットを指す要求に署名してしまう。区間ごとにエンコードして防ぐ。
 *
 * ただし、読み取る位置は `createPresignedPutUrl` の保存先と一致させる必要がある。
 * `sanitizeFileName` は `#` と `+` を残さないが、これらを含むキーで保存済みの実体も読む。
 * 保存先の URL では `#` 以降が断片として落ちるため、ここでも落とす。
 * `+` と `%2B` は署名で区別されるので、`+` はそのまま残す。
 *
 * @param accountId - Cloudflare アカウントID。
 * @param bucketName - R2バケット名。
 * @param key - R2オブジェクトキー。
 * @returns オブジェクトの URL。
 * @throws キーに `.` か `..` の区間がある場合は `Error`、対にならないサロゲートがある場合は `URIError`。
 */
function createS3ObjectUrl(
  accountId: string,
  bucketName: string,
  key: string,
): string {
  const segments = key.split('#', 1)[0].split('/');
  if (segments.some((segment) => segment === '.' || segment === '..')) {
    throw new Error('R2 キーにドットの区間があります。');
  }
  const encodedKey = segments
    .map((segment) => encodeURIComponent(segment).replaceAll('%2B', '+'))
    .join('/');
  return `https://${accountId}.r2.cloudflarestorage.com/${bucketName}/${encodedKey}`;
}

/** R2 に保存されたオブジェクトの属性。 */
export interface R2ObjectAttributes {
  /** 本体のバイト数。 */
  size: number;

  /** 保存時の `Content-Type`。 */
  contentType: string | undefined;
}

/**
 * R2オブジェクトの大きさと型を、本体を読まずに取得する。
 * Workersバインディング(`bucket.head`)による確認を優先し、
 * 検出できず `creds` がある場合は、実ストレージへのHEADリクエストによるフォールバック確認を行う。
 *
 * @param bucket - Workers R2バケットバインディング。
 * @param key - 検証対象のR2キー文字列。
 * @param creds - `resolveR2FallbackCredentials` で解決した資格情報。
 * @returns オブジェクトの属性。存在しない場合や確認に失敗した場合は null。
 */
export async function headR2Object(
  bucket: R2Bucket,
  key: string,
  creds?: R2ClientCredentials,
): Promise<R2ObjectAttributes | null> {
  try {
    const head = await bucket.head(key);
    if (head !== null) {
      return { size: head.size, contentType: head.httpMetadata?.contentType };
    }
  } catch (error) {
    console.warn(`バインディング経由のHEAD確認エラー (${key}):`, error);
  }

  // ローカル開発環境向けフォールバック: S3互換APIによる実ストレージHEAD確認。
  if (creds?.accountId && creds?.accessKeyId && creds?.secretAccessKey) {
    try {
      const bucketName = creds.bucketName || DEFAULT_R2_BUCKET_NAME;
      const url = createS3ObjectUrl(creds.accountId, bucketName, key);
      const client = new AwsClient({
        accessKeyId: creds.accessKeyId,
        secretAccessKey: creds.secretAccessKey,
        service: 's3',
        region: 'auto',
      });
      const response = await client.fetch(url, { method: 'HEAD' });
      if (response.status === 200) {
        return {
          size: Number(response.headers.get('Content-Length') || NaN),
          contentType: response.headers.get('Content-Type') ?? undefined,
        };
      }
    } catch (fallbackError) {
      console.warn(
        `S3互換HEADフォールバック確認エラー (${key}):`,
        fallbackError,
      );
    }
  }

  return null;
}

/**
 * 保存された添付ファイルが、登録の申告と一致するかを判定する。
 *
 * @param object - 保存されたオブジェクトの属性。
 * @param declared - 申告された大きさと型。
 * @returns 大きさと型の両方が一致する場合は true。
 */
export function matchesDeclaredAttachment(
  object: R2ObjectAttributes,
  declared: { fileSize: number; mimeType: string },
): boolean {
  return (
    object.size === declared.fileSize &&
    object.contentType === declared.mimeType
  );
}

/**
 * 保存されたオブジェクトを、本文として登録できるかを判定する。
 *
 * 本文は署名で大きさを縛らず、登録の申告にも大きさと型が無いため、上限と許可する型で判定する。
 * 型のパラメータ (`charset` 等) は無視する。
 *
 * @param object - 保存されたオブジェクトの属性。
 * @returns テキストの型で、単一ファイルの上限以下の場合は true。
 */
export function isAcceptableContentObject(object: R2ObjectAttributes): boolean {
  const essence = object.contentType?.split(';', 1)[0].trim().toLowerCase();
  return (
    object.size <= MAX_SINGLE_FILE_SIZE &&
    ALLOWED_TEXT_MIME_TYPES.some((type) => type === essence)
  );
}

/**
 * R2からオブジェクトのテキスト(Markdown本文等)を取得する。
 * Workersバインディングを優先し、検出できず `creds` がある場合はS3互換APIからフォールバック取得する。
 *
 * @param bucket - Workers R2バケットバインディング。
 * @param key - 取得対象のR2キー文字列。
 * @param creds - `resolveR2FallbackCredentials` で解決した資格情報。
 * @returns テキスト文字列。取得できなかった場合は null。
 */
export async function getR2Text(
  bucket: R2Bucket,
  key: string,
  creds?: R2ClientCredentials,
): Promise<string | null> {
  try {
    const object = await bucket.get(key);
    if (object !== null) {
      return await object.text();
    }
  } catch (error) {
    console.warn(`バインディング経由のテキスト取得エラー (${key}):`, error);
  }

  // ローカル開発環境向けフォールバック: S3互換APIによる実ストレージGET取得。
  if (creds?.accountId && creds?.accessKeyId && creds?.secretAccessKey) {
    try {
      const bucketName = creds.bucketName || DEFAULT_R2_BUCKET_NAME;
      const url = createS3ObjectUrl(creds.accountId, bucketName, key);
      const client = new AwsClient({
        accessKeyId: creds.accessKeyId,
        secretAccessKey: creds.secretAccessKey,
        service: 's3',
        region: 'auto',
      });
      const response = await client.fetch(url, { method: 'GET' });
      if (response.status === 200) {
        return await response.text();
      }
    } catch (fallbackError) {
      console.warn(
        `S3互換GETフォールバック取得エラー (${key}):`,
        fallbackError,
      );
    }
  }

  return null;
}

/**
 * R2からアセットのレスポンス(画像ストリーミング等)を取得する。
 * Workersバインディングを優先し、検出できず `creds` がある場合はS3互換APIからフォールバック取得する。
 *
 * @param bucket - Workers R2バケットバインディング。
 * @param key - 取得対象のR2キー文字列。
 * @param creds - `resolveR2FallbackCredentials` で解決した資格情報。
 * @returns Response オブジェクトまたは null。
 */
export async function getR2AssetResponse(
  bucket: R2Bucket,
  key: string,
  creds?: R2ClientCredentials,
): Promise<Response | null> {
  try {
    const object = await bucket.get(key);
    if (object !== null) {
      const headers = createAssetHeaders(
        object.httpMetadata?.contentType,
        object.httpEtag,
      );
      return new Response(object.body, { headers });
    }
  } catch (error) {
    console.warn(`バインディング経由のアセット取得エラー (${key}):`, error);
  }

  // ローカル開発環境向けフォールバック: S3互換APIによる実ストレージGET取得。
  if (creds?.accountId && creds?.accessKeyId && creds?.secretAccessKey) {
    try {
      const bucketName = creds.bucketName || DEFAULT_R2_BUCKET_NAME;
      const url = createS3ObjectUrl(creds.accountId, bucketName, key);
      const client = new AwsClient({
        accessKeyId: creds.accessKeyId,
        secretAccessKey: creds.secretAccessKey,
        service: 's3',
        region: 'auto',
      });
      const response = await client.fetch(url, { method: 'GET' });
      if (response.status === 200) {
        const headers = createAssetHeaders(
          response.headers.get('Content-Type'),
          response.headers.get('ETag'),
        );
        return new Response(response.body, {
          status: 200,
          headers,
        });
      }
    } catch (fallbackError) {
      console.warn(`S3互換アセット取得エラー (${key}):`, fallbackError);
    }
  }

  return null;
}
