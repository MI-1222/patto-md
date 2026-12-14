import {
  HOSTED_ASSET_PATH_PREFIX,
  normalizeMatchKey,
  parseMarkdown,
  replaceMarkdownImageUrls,
  safeDecodeUri,
  splitUrl,
} from '@patto-md/shared/markdown';

/**
 * ダウンロード用の本文の書き換えと、zip に同梱する画像の計画。
 *
 * 本文の `/api/assets/<キー>` の参照は、公開時に書き換えた形のまま保存されている。
 * 書き換えは、`replaceMarkdownImageUrls` と同じく、リンク先の原文での範囲から求め、正規表現では置換しない。
 * 画像の参照は、閲覧ページの描画に近い結果になるよう、remark の構文木から求める (`parseMarkdown`)。
 * 数式 (`$`、`$$`) の中は、構文木では区別しない。
 */

/** ダウンロードの対象の添付。 */
export interface DownloadAttachment {
  /** アップロード元のファイル名。 */
  fileName: string;
  /** R2 上のオブジェクトキー。本文の `/api/assets/<キー>` が指す。 */
  r2Key: string;
  /** MIME タイプ。ファイル名に画像の拡張子が無い場合に、拡張子を決めるために使う。 */
  mimeType: string;
}

/** zip に同梱する画像。 */
export interface ArchiveAsset {
  /** zip の中のパス (例: `images/photo.png`)。 */
  path: string;
  /** 取得する画像の R2 キー。 */
  r2Key: string;
}

/** zip 用の計画。 */
export interface ArchivePlan {
  /** 画像の参照を zip 内の相対パスへ書き換えた本文。 */
  markdown: string;
  /** 同梱する画像 (本文での初出の順)。 */
  assets: ArchiveAsset[];
}

/** zip の中で画像を置くフォルダ。 */
export const ARCHIVE_ASSET_DIR = 'images';

/** `planArchive` の追加の指定。 */
export interface PlanArchiveOptions {
  /** 同梱しない画像の R2 キー。取得に失敗した画像を除いて計画し直すときに使う。 */
  excludedR2Keys?: ReadonlySet<string>;
}

/** 画像として扱う拡張子と、MIME タイプから決める拡張子。ドロップの形式の判定と同じ範囲である。 */
const IMAGE_EXTENSION_PATTERN = /\.(png|jpe?g|gif|webp|svg)$/i;

/** MIME タイプから、足す拡張子を引く表。 */
const EXTENSION_BY_MIME_TYPE: Readonly<Record<string, string>> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/svg+xml': '.svg',
};

/** Windows が予約しているファイル名 (拡張子を除いた部分、大文字小文字を区別しない)。 */
const WINDOWS_RESERVED_NAME =
  /^(con|prn|aux|nul|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3])$/i;

/** 画像のファイル名の長さの上限 (UTF-8 のバイト数)。展開先のファイルシステムの上限 (255 バイト) に余裕を持たせる。 */
const MAX_ASSET_FILE_NAME_BYTES = 200;

/** 連番の接尾辞 (`-99` など) のために空けておくバイト数。 */
const SUFFIX_RESERVED_BYTES = 6;

/** タイトルから作るファイル名の長さの上限 (UTF-8 のバイト数、拡張子を除く)。 */
const MAX_BASE_NAME_BYTES = 150;

/**
 * 本文の公開済みの画像の参照を、zip 内の相対パスへ書き換え、同梱する画像を決める。
 *
 * 参照のキーは、エンコードの有無によらず、デコードした値で添付のキーと突き合わせる (NFC に正規化して比べる)。
 * 画像のファイル名は、展開したフォルダをもう一度ドロップして再公開できる形にする。
 *
 * - 使えない文字、バッククォート、`$` を `_` にし、先頭のドットを除く (ドロップは名前がドットで始まるファイルを隠しファイルとして読み込まない)。
 * - 拡張子が画像の形式でない場合は、MIME タイプの拡張子を足す (ドロップは拡張子で形式を判定する)。
 * - Windows の予約名の前に `_` を付け、長い名前を切り詰める。
 * - 大文字小文字と NFC の違いを区別せずに衝突を判定し、拡張子の前に `-2`、`-3` と連番を付ける。
 *   本文に残るローカルの画像の参照のパス (未解決のまま公開した書き方など) とも衝突させない。
 *
 * 本文には、`%` と `#` をエスケープした相対パスを書く。クエリとハッシュは、zip の中では意味を持たないため付けない。
 *
 * @param content - 原本の Markdown。
 * @param attachments - 文書の添付。
 * @param options - 追加の指定。
 * @returns 書き換えた本文と、同梱する画像。添付に無い参照と同梱しない画像の参照は、書き換えない。
 */
export async function planArchive(
  content: string,
  attachments: readonly DownloadAttachment[],
  options: PlanArchiveOptions = {},
): Promise<ArchivePlan> {
  const excluded = options.excludedR2Keys ?? new Set<string>();
  /** 同梱できる添付 (キー: NFC にした R2 キー)。 */
  const attachmentByKey = new Map<string, DownloadAttachment>();
  for (const attachment of attachments) {
    if (!excluded.has(attachment.r2Key)) {
      attachmentByKey.set(normalizeMatchKey(attachment.r2Key), attachment);
    }
  }

  const { hostedAssetRefs, imageRefs } = await parseMarkdown(content);
  /** 使用済みの zip 内のパス (大文字小文字と NFC の違いを除いた値)。 */
  const usedPaths = new Set<string>();
  /**
   * 本文に残るローカルの画像の参照のファイル名 (大文字小文字と NFC の違いを除いた値)。
   * 照合はフォルダが違っても同名のファイルを 1 つだけ見つけると採用するため、
   * 同梱する画像がこのファイル名と同じだと、未解決の参照に別の画像が当たってしまう。
   */
  const localBaseNames = new Set<string>(
    imageRefs.map((ref) =>
      normalizeMatchKey(ref.cleanPath).split('/').pop()!.toLowerCase(),
    ),
  );
  /** 添付ごとに決めた zip 内のパス (キー: NFC にした R2 キー)。 */
  const pathByKey = new Map<string, string>();
  const assets: ArchiveAsset[] = [];
  /** 書き換え先の表 (キー: 本文の参照の配信パス)。 */
  const urlMap = new Map<string, string>();

  for (const ref of hostedAssetRefs) {
    const { pathname } = splitUrl(ref.cleanPath);
    const key = normalizeMatchKey(
      safeDecodeUri(pathname.slice(HOSTED_ASSET_PATH_PREFIX.length)),
    );
    const attachment = attachmentByKey.get(key);
    if (!attachment) {
      continue;
    }

    let assetPath = pathByKey.get(key);
    if (assetPath === undefined) {
      assetPath = reserveAssetPath(attachment, usedPaths, localBaseNames);
      pathByKey.set(key, assetPath);
      assets.push({ path: assetPath, r2Key: attachment.r2Key });
    }
    urlMap.set(normalizeMatchKey(ref.cleanPath), escapeRelativePath(assetPath));
  }

  return {
    markdown: replaceMarkdownImageUrls(content, hostedAssetRefs, urlMap),
    assets,
  };
}

/**
 * 本文の公開済みの画像の参照を、API のオリジンを付けた絶対 URL へ書き換える。
 *
 * 添付の一覧は使わず、`/api/assets/` で始まるすべての画像の参照を書き換える。
 *
 * @param content - 原本の Markdown。
 * @param apiBaseUrl - API のオリジン (例: `https://api.example.test`)。末尾のスラッシュは除く。
 * @returns 画像の参照を絶対 URL にした本文。
 */
export async function rewriteToRemoteUrls(
  content: string,
  apiBaseUrl: string,
): Promise<string> {
  const origin = apiBaseUrl.replace(/\/+$/, '');
  const { hostedAssetRefs } = await parseMarkdown(content);
  const urlMap = new Map<string, string>();
  for (const ref of hostedAssetRefs) {
    urlMap.set(normalizeMatchKey(ref.cleanPath), `${origin}${ref.cleanPath}`);
  }
  return replaceMarkdownImageUrls(content, hostedAssetRefs, urlMap);
}

/**
 * 文書のタイトルを、ダウンロードするファイルの名前 (拡張子を除く) にする。
 *
 * @param title - 文書のタイトル。
 * @returns ファイル名に使えない文字を `_` にし、末尾の `.md` と前後の空白とドットを除いた名前。
 *   Windows の予約名には先頭に `_` を付け、長い名前は UTF-8 で 150 バイト以内に切り詰める。空になる場合は `document`。
 */
export function toDownloadBaseName(title: string): string {
  // 切り詰めると末尾の空白やドットが現れたり、予約名になったりするため、切り詰めの後に整える。
  // 予約名には先頭に `_` を足すため、足した後にも上限に収める。
  const trimmed = trimBaseName(
    truncateToBytes(
      trimBaseName(replaceInvalidFileNameChars(title)),
      MAX_BASE_NAME_BYTES,
    ),
  );
  if (trimmed.length === 0) {
    return 'document';
  }
  return trimBaseName(
    truncateToBytes(avoidReservedName(trimmed), MAX_BASE_NAME_BYTES),
  );
}

/**
 * ファイル名の前後の空白とドットと、末尾の `.md` を、変わらなくなるまで除く。
 * 末尾の `.md` を除いた後に空白やドットが現れる書き方 (`notes.md .`) と、切り詰めで末尾に現れた書き方に備える。
 *
 * @param name - ファイル名。
 * @returns 整えた名前。
 */
function trimBaseName(name: string): string {
  let current = name;
  for (;;) {
    const trimmed = current
      .replace(/^[\s.]+|[\s.]+$/g, '')
      .replace(/\.md$/i, '');
    if (trimmed === current) {
      return current;
    }
    current = trimmed;
  }
}

/** ファイル名に使えない文字と制御文字。 */
const INVALID_FILE_NAME_CHARS = /[\\/:*?"<>|\u0000-\u001f\u007f]/g;

/**
 * ファイル名に使えない文字を `_` にする。
 *
 * @param name - 元の名前。
 * @returns 使えない文字を置き換えた名前 (NFC)。
 */
function replaceInvalidFileNameChars(name: string): string {
  return name.normalize('NFC').replace(INVALID_FILE_NAME_CHARS, '_');
}

/**
 * Windows の予約名であれば、先頭に `_` を付ける。
 *
 * @param name - ファイル名。
 * @returns 最初のドットの前が予約名の場合は、先頭に `_` を付けた名前。それ以外は元の名前。
 */
function avoidReservedName(name: string): string {
  const stem = name.split('.')[0];
  return WINDOWS_RESERVED_NAME.test(stem.trim()) ? `_${name}` : name;
}

/**
 * 文字列を、UTF-8 のバイト数が上限以内になるように、末尾から切り詰める。
 * コードポイントの途中では切らない。
 *
 * @param value - 元の文字列。
 * @param maxBytes - バイト数の上限。
 * @returns 切り詰めた文字列。
 */
function truncateToBytes(value: string, maxBytes: number): string {
  const encoder = new TextEncoder();
  let bytes = 0;
  let result = '';
  for (const character of value) {
    bytes += encoder.encode(character).length;
    if (bytes > maxBytes) {
      break;
    }
    result += character;
  }
  return result;
}

/**
 * 本文に書く相対パスのうち、リンク先として読むときに意味が変わる文字をエスケープする。
 * `%` はパーセントエンコードとして、`#` はハッシュの始まりとして読まれ、照合のパスが変わるためである。
 *
 * @param assetPath - zip 内のパス。
 * @returns エスケープしたパス。
 */
function escapeRelativePath(assetPath: string): string {
  return assetPath.replace(/%/g, '%25').replace(/#/g, '%23');
}

/**
 * 画像の zip 内のパスを、使用済みのパスと衝突しないように決めて、使用済みに加える。
 *
 * @param attachment - 添付。
 * @param usedPaths - 使用済みのパス (大文字小文字と NFC の違いを除いた値)。
 * @param localBaseNames - 本文に残るローカルの画像の参照のファイル名 (同じ正規化をした値)。同じ名前は避ける。
 * @returns `images/<名前>` の形のパス。
 */
function reserveAssetPath(
  attachment: DownloadAttachment,
  usedPaths: Set<string>,
  localBaseNames: ReadonlySet<string>,
): string {
  // バッククォートと `$` は、本文に書くと前の閉じていないコードや数式の区切りと組になり、画像の参照を壊しうるため、`_` にする。
  let name = replaceInvalidFileNameChars(attachment.fileName)
    .replace(/[`$]/g, '_')
    .replace(/^[\s.]+|[\s.]+$/g, '');
  if (name.length === 0) {
    name = 'image';
  }
  if (!IMAGE_EXTENSION_PATTERN.test(name)) {
    name += EXTENSION_BY_MIME_TYPE[attachment.mimeType] ?? '';
  }

  const extensionMatch = IMAGE_EXTENSION_PATTERN.exec(name);
  const extension = extensionMatch ? extensionMatch[0] : '';
  // 切り詰めると末尾の空白やドットが現れたり、予約名になったりするため、切り詰めの後に整える。
  const truncatedStem = truncateToBytes(
    name.slice(0, name.length - extension.length),
    MAX_ASSET_FILE_NAME_BYTES -
      new TextEncoder().encode(extension).length -
      SUFFIX_RESERVED_BYTES,
  ).replace(/[\s.]+$/g, '');
  const reserved = avoidReservedName(
    `${truncatedStem.length > 0 ? truncatedStem : 'image'}${extension}`,
  );
  const stem = reserved.slice(0, reserved.length - extension.length);

  /** 使用済みのパス、または本文に残るローカルの参照のファイル名と重なるか。 */
  const isTaken = (fileName: string): boolean =>
    usedPaths.has(`${ARCHIVE_ASSET_DIR}/${fileName}`.toLowerCase()) ||
    localBaseNames.has(fileName.toLowerCase());

  let fileName = `${stem}${extension}`;
  for (let count = 2; isTaken(fileName); count += 1) {
    fileName = `${stem}-${count}${extension}`;
  }
  const candidate = `${ARCHIVE_ASSET_DIR}/${fileName}`;
  usedPaths.add(candidate.toLowerCase());
  return candidate;
}
