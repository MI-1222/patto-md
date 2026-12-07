/**
 * アセット配信の共通処理。
 *
 * API の配信と Web の中継が、同じキー検証と応答ヘッダーを使う。
 */

import { isAllowedMimeType } from './mime.ts';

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
 * @param storedContentType - 配信元が持つ `Content-Type`。
 * @param etag - オブジェクトの `ETag`。
 * @returns 応答ヘッダー。
 */
export function createAssetHeaders(
  storedContentType: string | null | undefined,
  etag: string | null | undefined,
): Headers {
  const mimeType = storedContentType?.split(';')[0].trim().toLowerCase();
  const headers = new Headers({
    'Cache-Control': 'public, max-age=31536000, immutable',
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
