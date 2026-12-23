/**
 * アセットのキーと配信の共通処理。
 *
 * API の配信と Web の中継が、同じキー検証と応答ヘッダーを使う。
 * キーの生成は API の署名の発行が使い、クライアントは本文の置換後の大きさを求めるのに使う。
 *
 * @module
 */

import {
  EXPIRATION_R2_PREFIX_MAP,
  type ExpirationPreset,
} from '../constants/expiration.ts';
import { isAllowedMimeType } from './mime.ts';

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

/**
 * 仮のキーに使うファイル ID。
 *
 * API はファイル ID に `crypto.randomUUID()` (36 文字の UUID) を使う。
 * 仮の ID も同じ 36 文字で、Markdown のリンク先でエスケープされない文字 (16 進数とハイフン) だけからなる。
 */
const PLACEHOLDER_FILE_ID = '00000000-0000-4000-8000-000000000000';

/**
 * 署名で発行されるキーと同じ長さの仮のキーを作る。
 *
 * 本文の画像の URL (`/api/assets/<key>`) はキーで決まり、キーは署名の発行で決まる。
 * 本文の署名では画像の URL を置換した後の大きさを申告するため、
 * クライアントは署名の前にこのキーで置換して、置換後の大きさを求める。
 * ファイル名と有効期限は、署名の要求で申告する値と同じものを渡す。
 *
 * @param fileName - 署名の要求で申告するファイル名。
 * @param expiration - 署名の要求で申告する有効期限プリセット (未指定時は API と同じく `'7days'`)。
 * @returns 発行されるキーと同じ長さの仮のキー。
 */
export function generatePlaceholderR2Key(
  fileName: string,
  expiration?: ExpirationPreset,
): string {
  return generateR2Key(PLACEHOLDER_FILE_ID, fileName, expiration);
}

/**
 * R2オブジェクトキーが許容形式に適合しているかを判定する。
 * パストラバーサルを防ぎ、有効期限プレフィックス(`exp-1d/`, `exp-7d/`, `exp-30d/`, `permanent/`)
 * または移行前互換プレフィックス(`temp/`)で始まる正規パス形式かを検証する。
 *
 * URL の解析はタブと改行を取り除き、`%2e` を `.` とみなす。パスの遡りやクエリの混入を防ぐため、
 * タブ、改行、`%`、`?`、`.` だけの区間も拒否する。これらは、生成するキーには現れない。
 * キーを URL のパスに連結する場合は、この検証に加えて区間ごとのエンコードが必要である。
 *
 * @param key - 検証対象のR2キー文字列。
 * @returns 形式が正当な場合は `true`、それ以外は `false`。
 */
export function isValidR2Key(key: string): boolean {
  if (!key || typeof key !== 'string') {
    return false;
  }
  if (key.includes('..') || key.startsWith('/') || key.includes('\\')) {
    return false;
  }
  if (/[\t\n\r%?]/.test(key) || key.split('/').includes('.')) {
    return false;
  }
  return /^(?:(?:exp-(?:1d|7d|30d)|permanent)\/(?:temp\/)?|temp\/)uploads\/.+$/.test(
    key,
  );
}

/**
 * アセット配信用の応答ヘッダーを組み立てる。
 *
 * 保存されている `Content-Type` はアップロードする側が自由に指定できるため、信用しない。
 * 許可リストの型は、パラメータを除いた値から組み立て直して返し、
 * それ以外は `application/octet-stream` の添付ファイルにする。
 * SVG は画像として表示できる必要があるため許可し、直接開いた場合のスクリプトは CSP の `sandbox` で止める。
 *
 * `Cache-Control` は、配信の可否を確かめた側が決める。
 * 削除や凍結を配信に反映できるように、長期のキャッシュを既定にしない。
 *
 * @param storedContentType - 配信元が持つ `Content-Type`。
 * @param etag - オブジェクトの `ETag`。
 * @param cacheControl - 応答の `Cache-Control`。
 * @returns 応答ヘッダー。
 */
export function createAssetHeaders(
  storedContentType: string | null | undefined,
  etag: string | null | undefined,
  cacheControl: string,
): Headers {
  const mimeType = storedContentType?.split(';')[0].trim().toLowerCase();
  const headers = new Headers({
    'Cache-Control': cacheControl,
    'Content-Security-Policy':
      "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    'X-Content-Type-Options': 'nosniff',
  });

  if (isAllowedMimeType(mimeType)) {
    headers.set(
      'Content-Type',
      mimeType.startsWith('text/') ? `${mimeType}; charset=utf-8` : mimeType,
    );
  } else {
    headers.set('Content-Type', 'application/octet-stream');
    headers.set('Content-Disposition', 'attachment');
  }

  if (etag) {
    headers.set('ETag', etag);
  }

  return headers;
}
