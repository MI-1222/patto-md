/**
 * 画像の参照のパスの正規化と、URL の判定のユーティリティ。
 * Node.js の組み込みモジュールに依存せず、ブラウザ、Node.js、Workers のいずれでも動く。
 *
 * @module
 */

/**
 * 外部URLや特殊スキーム(http, https, data, blob, mailto等)であるかを判定する。
 * Windows のドライブレター付きの絶対パス (`C:\...`) は、スキームに似るが外部とみなさない。
 *
 * @param url - 判定対象のURL文字列。
 * @returns 外部リソースまたはスキップ対象の場合はtrue。
 */
export function isExternalUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) {
    return true;
  }

  // プロトコル相対URLおよびページ内アンカーの除外。
  if (trimmed.startsWith('//') || trimmed.startsWith('#')) {
    return true;
  }

  // Windows のドライブレター付きの絶対パス (`C:\...`、`C:/...`) は、スキームではなくローカルのパスとして扱う。
  if (/^[a-z]:[\\/]/i.test(trimmed)) {
    return false;
  }

  // 一般的なURIスキーム構文(http:, https:, data:, blob:, mailto: 等)の検出。
  return /^[a-z][a-z0-9+.-]*:/i.test(trimmed);
}

/** 公開済みの画像の配信パスの接頭辞。公開と更新の処理は、本文の画像の参照をこの形に置き換える。 */
export const HOSTED_ASSET_PATH_PREFIX = '/api/assets/';

/**
 * 公開済みの画像の配信パス (`/api/assets/...`) であるかを判定する。
 * 公開した文書をダウンロードした Markdown に現れる。ローカルのファイルとしては照合しない。
 * キーの無いもの (`/api/assets/` だけのもの) は配信パスとみなさない。
 *
 * @param url - 判定対象のURL文字列。
 * @returns 配信パスの場合は true。
 */
export function isHostedAssetUrl(url: string): boolean {
  const trimmed = url.trim();
  return (
    trimmed.startsWith(HOSTED_ASSET_PATH_PREFIX) &&
    /^[^/?#\s]/.test(trimmed.slice(HOSTED_ASSET_PATH_PREFIX.length))
  );
}

/**
 * 照合のキーにするため、パスを NFC に正規化し、`` \ `` を `/` に置き換え、前後の空白を除く。
 * macOS のファイル名 (NFD) と、本文に書いた名前 (NFC) の差を吸収する。
 *
 * @param path - 対象のパス。
 * @returns 正規化したパス。
 */
export function normalizeMatchKey(path: string): string {
  return path.normalize('NFC').replace(/\\/g, '/').trim();
}

/**
 * URL文字列をパス部分とクエリ・ハッシュ部分に分離する。
 *
 * @param url - 対象URL文字列。
 * @returns パス部分とパラメータ部分のオブジェクト。
 */
export function splitUrl(url: string): {
  pathname: string;
  queryAndHash: string;
} {
  const queryIndex = url.indexOf('?');
  const hashIndex = url.indexOf('#');

  let splitIndex = -1;
  if (queryIndex !== -1 && hashIndex !== -1) {
    splitIndex = Math.min(queryIndex, hashIndex);
  } else if (queryIndex !== -1) {
    splitIndex = queryIndex;
  } else if (hashIndex !== -1) {
    splitIndex = hashIndex;
  }

  if (splitIndex === -1) {
    return { pathname: url, queryAndHash: '' };
  }

  return {
    pathname: url.slice(0, splitIndex),
    queryAndHash: url.slice(splitIndex),
  };
}

/**
 * 安全にパーセントエンコーディングをデコードする。
 * 不正なエンコーディングが含まれていても例外を送出せずフォールバックする。
 *
 * @param str - デコード対象文字列。
 * @returns デコード後の文字列。
 */
export function safeDecodeUri(str: string): string {
  try {
    return decodeURIComponent(str);
  } catch {
    try {
      return decodeURI(str);
    } catch {
      return str;
    }
  }
}

/**
 * ファイルパスから配置ディレクトリ(親ディレクトリパス)を抽出する。
 *
 * @param filePath - ファイル相対パス(例: "docs/architecture/readme.md")。
 * @returns 親ディレクトリパス(例: "docs/architecture")。最上位の場合は空文字。
 */
export function resolveBaseDirectory(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const lastSlashIndex = normalized.lastIndexOf('/');
  if (lastSlashIndex === -1) {
    return '';
  }
  return normalized.slice(0, lastSlashIndex);
}

/**
 * ファイルパスから末尾のファイル名(ベース名)を取得する。
 * バックスラッシュも区切りとみなす。
 *
 * @param path - ファイルパス文字列。
 * @returns ファイル名。区切りが無い場合は、パスそのもの。
 */
export function getBasename(path: string): string {
  const normalized = path.replace(/\\/g, '/');
  const lastSlashIndex = normalized.lastIndexOf('/');
  return lastSlashIndex === -1
    ? normalized
    : normalized.slice(lastSlashIndex + 1);
}

/**
 * 画像の相対参照パスを正規化し、照合に使うパスを生成する。
 *
 * @param rawUrl - Markdown内に記述された画像URL文字列(例: "./images/photo%201.png?v=1")。
 * @param baseFilePath - 本文の Markdown ファイルの相対パス(例: "notes/doc.md")。
 * @returns 正規化済み相対パスと分離されたクエリパラメータ。
 */
export function normalizeRelativePath(
  rawUrl: string,
  baseFilePath = '',
): { cleanPath: string; queryParams: string } {
  const { pathname, queryAndHash } = splitUrl(rawUrl);

  // Windows区切り文字の統一とデコード処理。
  const decodedPath = safeDecodeUri(pathname).replace(/\\/g, '/').trim();

  // 基準ディレクトリの抽出。
  const baseDir = resolveBaseDirectory(baseFilePath);

  // 先頭スラッシュ(/)で始まるルート相対パスの場合は、baseDirを付与せずルート直下として解決する。
  const isRootRelative = decodedPath.startsWith('/');

  // パスセグメントの結合。
  // 先頭スラッシュ(/)やカレント記号(./)を除去して階層スタックを構築する。
  const combinedPath =
    isRootRelative || !baseDir ? decodedPath : `${baseDir}/${decodedPath}`;
  const rawSegments = combinedPath
    .split('/')
    .filter((segment) => segment.length > 0 && segment !== '.');

  const resolvedStack: string[] = [];

  for (const segment of rawSegments) {
    if (segment === '..') {
      // ルート階層外へのパストラバーサルを防止するため、スタックが空の場合は無視する。
      if (resolvedStack.length > 0) {
        resolvedStack.pop();
      }
    } else {
      resolvedStack.push(segment);
    }
  }

  return {
    cleanPath: resolvedStack.join('/'),
    queryParams: queryAndHash,
  };
}
