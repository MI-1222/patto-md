import fs from 'node:fs/promises';
import path from 'node:path';
import {
  BYTES_PER_MIB,
  MAX_SINGLE_FILE_SIZE,
  resolveImageMimeType,
  type AllowedImageMimeType,
} from '@patto-md/shared';
import {
  parseMarkdown,
  replaceMarkdownImageUrls as replaceImageDestinations,
  safeDecodeUri,
  splitUrl,
  type ExtractedImageRef,
  type NonImageNotation,
} from '@patto-md/shared/markdown';
import type { LocalAssetItem } from '../types.ts';

/** Markdownファイルの拡張子に一致する正規表現。 */
const MARKDOWN_EXTENSION_REGEX = /\.(md|markdown)$/i;

/** Markdown先頭の H1 見出しに一致する正規表現。 */
const FIRST_H1_REGEX = /^\s*#\s+(.+)$/m;

/**
 * Markdown本文またはファイル名からドキュメントタイトルを抽出する。
 *
 * 優先順位:
 * 1. Markdown本文で最初に `#` と空白で始まる行の見出し文字列 (行の単位で探すため、コードブロックの中の行も対象)
 * 2. 提供されたファイル名(拡張子を除去したもの)
 * 3. 既定値 `'Untitled'`
 *
 * @param content - Markdown本文。
 * @param filePath - Markdownファイルパス。
 * @returns 抽出されたタイトル文字列。
 */
export function extractTitle(content: string, filePath?: string): string {
  const match = FIRST_H1_REGEX.exec(content);
  if (match && match[1]) {
    const title = match[1].trim();
    if (title.length > 0) {
      return title;
    }
  }

  if (filePath) {
    const basename = path.basename(filePath);
    const parsedName = basename.replace(MARKDOWN_EXTENSION_REGEX, '').trim();
    if (parsedName.length > 0) {
      return parsedName;
    }
  }

  return 'Untitled';
}

/**
 * 本文として読み込むファイルの実体パスを解決する。
 *
 * 指定されたパスがシンボリックリンクの場合は、参照先の拡張子が `.md` か `.markdown` のときに限り受け付ける。
 * 画像と異なり参照先の場所は制限しない。通常のファイルは拡張子を問わない。
 *
 * @param filePath - 利用者が指定した本文ファイルのパス。
 * @returns 読み込むファイルの実体パス。受け付けないシンボリックリンクの場合は `null`。
 * @throws ファイルが存在しないなど、パスを解決できない場合。
 */
export async function resolveMarkdownSourcePath(
  filePath: string,
): Promise<string | null> {
  const realPath = await fs.realpath(filePath);
  const isSymbolicLink = (await fs.lstat(filePath)).isSymbolicLink();
  return isSymbolicLink && !MARKDOWN_EXTENSION_REGEX.test(realPath)
    ? null
    : realPath;
}

/**
 * 画像の参照の URL から、ファイルシステムで探すパスを求める。
 *
 * クエリとハッシュを除き、パーセントエンコードを解き、区切りの `` \ `` を `/` にそろえる。
 * Web の照合 (`normalizeRelativePath`) と違い、`..` や先頭の `/` は解決しない。
 * 呼び出し側が Markdown ファイルのディレクトリから解決し、許可するディレクトリの外を拒否する。
 *
 * @param rawUrl - 画像の参照の URL (エスケープと文字参照を解いた値)。
 * @returns ファイルシステムで探すパス。空の場合は空文字。
 */
function toLocalPath(rawUrl: string): string {
  return safeDecodeUri(splitUrl(rawUrl.trim()).pathname)
    .replace(/\\/g, '/')
    .trim();
}

/** OSのシステム領域および予約パスのプレフィックス一覧。 */
const SYSTEM_RESERVED_PREFIXES = [
  '/etc',
  '/bin',
  '/sbin',
  '/dev',
  '/proc',
  '/sys',
  '/private',
  '/System',
  '/Library',
  '/usr',
  'C:\\Windows',
  'C:\\Program Files',
  'C:\\Program Files (x86)',
  'C:\\ProgramData',
];

/**
 * macOS の一時領域の実体パス。
 *
 * `/private` の配下だが、利用者の作業場所になるためシステム領域から除く。
 */
const TEMPORARY_DIRECTORY_PREFIXES = ['/private/tmp', '/private/var/folders'];

/** 機密性の高いディレクトリ名一覧。パスセグメントに含まれている場合はアクセスを拒絶する。 */
const SENSITIVE_DIRECTORY_NAMES = new Set([
  '.ssh',
  '.gnupg',
  '.aws',
  '.config',
  '.env',
  '.git',
]);

/** 許可されたディレクトリの外にある画像を拒否した理由。 */
export const OUTSIDE_ROOT_REASON =
  '許可されたディレクトリの外にあるファイルです。';

/** 安全でないパスや拡張子の画像を拒否した理由。 */
const UNSAFE_PATH_REASON = '安全でないパス、または許可されていない拡張子です。';

/** パスがプレフィックス自体か、その配下であるかを判定する。 */
function isSameOrUnder(targetPath: string, prefix: string): boolean {
  return targetPath === prefix || targetPath.startsWith(`${prefix}${path.sep}`);
}

/** パスの操作に使う関数。テストで `path.win32` を渡して、Windows の挙動を検査するために差し替えられる。 */
export type PathApi = Pick<typeof path, 'relative' | 'isAbsolute' | 'sep'>;

/**
 * パスがディレクトリの配下にあるかを、文字列として判定する。
 *
 * シンボリックリンクは解決しないため、両方の引数に実体パスを渡すこと。
 *
 * @param targetPath - 判定対象の絶対パス。
 * @param directory - 境界となるディレクトリの絶対パス。
 * @param pathApi - パスの操作。省略時は実行中の OS のもの。
 * @returns 配下にある場合は `true`。ディレクトリ自体は含まない。
 */
export function isInsideDirectory(
  targetPath: string,
  directory: string,
  pathApi: PathApi = path,
): boolean {
  const relative = pathApi.relative(directory, targetPath);
  return (
    relative !== '' &&
    relative !== '..' &&
    !relative.startsWith(`..${pathApi.sep}`) &&
    !pathApi.isAbsolute(relative)
  );
}

/**
 * パスが、ネットワーク共有やデバイスを指しうる形 (`\\server\share`、`` \\?\ ``、`` \\.\ ``) かを判定する。
 *
 * このパスを開くと、Windows は SMB で相手のサーバーへ接続し、認証情報 (NTLM) を送りうる。
 * 実体の解決 (`fs.realpath`) の前に、字面だけで判定するために使う。
 * `path.resolve` は、macOS と Linux では先頭の連続した `/` を 1 つにするため、この形にならない。
 *
 * @param targetPath - `path.resolve` を通した絶対パス。
 * @returns 先頭が 2 つの区切り文字の場合は `true`。
 */
export function isNetworkOrDevicePath(targetPath: string): boolean {
  return /^[\\/]{2}/.test(targetPath);
}

/**
 * ネットワーク共有やデバイスを指しうるパスが、許可するディレクトリの配下にあるかを判定する。
 *
 * 許可するディレクトリ自体がネットワーク共有やデバイスを指す場合に限り、配下と認める。
 * 通常のディレクトリを許可していても、`\\C:\docs\a.png` (サーバー名が `C:`) のように、
 * 文字列の比較だけでは配下に見える形があるため、`isInsideDirectory` だけでは足りない。
 *
 * @param targetPath - 判定対象の絶対パス。
 * @param directories - 許可するディレクトリの絶対パス。
 * @param pathApi - パスの操作。省略時は実行中の OS のもの。
 * @returns ネットワーク共有やデバイスを指すディレクトリのいずれかの配下にある場合は `true`。
 */
export function isInsideNetworkDirectory(
  targetPath: string,
  directories: string[],
  pathApi: PathApi = path,
): boolean {
  return directories.some(
    (directory) =>
      isNetworkOrDevicePath(directory) &&
      isInsideDirectory(targetPath, directory, pathApi),
  );
}

/**
 * 画像として読み込んでよいパスかを検証する。
 *
 * 検証基準:
 * 1. 許可されたディレクトリの配下であること。
 * 2. 許可された画像拡張子(MIME)であること。
 * 3. OSのシステム予約パス(`/etc`, `/System`, `C:\Windows` 等)でないこと。
 * 4. 機密ディレクトリセグメント(`.ssh`, `.gnupg`, `.aws` 等)を含まないこと。大文字と小文字は区別しない。
 *
 * ファイルシステムは参照しないため、両方の引数に実体パス(`fs.realpath` の結果)を渡すこと。
 *
 * @param resolvedPath - 画像の実体の絶対パス。
 * @param allowedRoot - 読み込みを許可するディレクトリの実体の絶対パス。
 * @returns 安全と判断される場合は `true`、それ以外は `false`。
 */
export function isSafePath(resolvedPath: string, allowedRoot: string): boolean {
  if (!isInsideDirectory(resolvedPath, allowedRoot)) {
    return false;
  }

  if (!resolveImageMimeType(resolvedPath)) {
    return false;
  }

  const normalizedPath = path.normalize(resolvedPath);
  const lowerPath = normalizedPath.toLowerCase();
  const isTemporary = TEMPORARY_DIRECTORY_PREFIXES.some((prefix) =>
    isSameOrUnder(normalizedPath, prefix),
  );
  const isSystemReserved = SYSTEM_RESERVED_PREFIXES.some((prefix) =>
    isSameOrUnder(lowerPath, prefix.toLowerCase()),
  );
  if (isSystemReserved && !isTemporary) {
    return false;
  }

  return !lowerPath
    .split(path.sep)
    .some((segment) => SENSITIVE_DIRECTORY_NAMES.has(segment));
}

/** 相対画像パス解析およびローカルファイル実体解決の結果。 */
export interface ResolvedAssetsResult {
  /** 解決に成功したアセット情報一覧。 */
  assets: LocalAssetItem[];
  /** 存在しなかった未解決画像パス一覧。 */
  missingPaths: string[];
  /** 容量上限やパストラバーサルなどの理由で拒絶された不正パス一覧。 */
  invalidPaths: Array<{ path: string; reason: string }>;
  /** 本文の画像の参照。URL の置換 (`replaceMarkdownImageUrls`) に渡す。 */
  imageRefs: ExtractedImageRef[];
  /** 画像のつもりで書かれたが、画像の記法として扱われない書き方 (`<img>` など)。読み込まない。 */
  nonImageNotations: NonImageNotation[];
  /** 公開済みの画像の配信パス (`/api/assets/...`) の参照。読み込まず、本文のまま残す。 */
  hostedAssetUrls: string[];
}

/**
 * Markdown本文内から画像の参照を抽出し、ローカルファイル実体を読み込んで検証する。
 *
 * 画像の参照は、Web と同じ解析 (`parseMarkdown`) で、画像の記法 (インラインと参照形式) から抽出する。
 * コードの中の例、画像でないリンク、外部の URL、公開済みの画像の配信パス、HTML の `<img>` は読み込まない。
 *
 * 参照は、シンボリックリンクを解決した実体パスで検査する。
 * 許可されたディレクトリの外にある画像は、読み込まずに `invalidPaths` へ記録する。
 * ネットワーク共有やデバイスを指しうるパス (Windows の UNC パスなど) は、
 * 許可するディレクトリが同じ種類の場合に限り読み込み、それ以外は実体の解決の前に拒否する。
 *
 * 同一の実体ファイルへの複数参照(表記ゆれや同一画像の再利用など)は、
 * 実体の絶対パス(`absolutePath`)をキーとして自動的に重複排除され、
 * アセット実体ごとにユニーク化された上で参照元パス一覧(`originalPaths`)が紐付けられる。
 *
 * 次の図は、参照の URL ごとの判定と、結果の振り分け先を示す。
 * 場所の安全さは `isSafePath` で判定する (システム領域と機密ディレクトリを拒否する)。
 * 判定を通った後のファイルの確認と読み込みで失敗した場合は、
 * `ENOENT` を `missingPaths`、ほかを `invalidPaths` に記録する。
 *
 * ```mermaid
 * flowchart TD
 *   Ref["画像の参照の URL（重複を除く。<br>パスが空のものは読み飛ばす）"] --> Pre{{"拡張子が画像で、ネットワーク共有や<br>デバイスのパスは許可範囲内か"}}
 *   Pre -- "いいえ" --> Invalid["invalidPaths"]
 *   Pre -- "はい" --> Real{{"fs.realpath で<br>実体のパスを解決"}}
 *   Real -- "ENOENT" --> Missing["missingPaths"]
 *   Real -- "ほかの失敗" --> Invalid
 *   Real -- "成功" --> Safe{{"実体が許可ディレクトリの配下で、<br>拡張子と場所が安全か"}}
 *   Safe -- "いいえ" --> Invalid
 *   Safe -- "はい" --> File{{"実体ごとにまとめる。<br>通常のファイルか"}}
 *   File -- "いいえ" --> Missing
 *   File -- "はい" --> Size{{"10 MB 以下か"}}
 *   Size -- "いいえ" --> Invalid
 *   Size -- "はい" --> Assets["読み込んで assets へ"]
 * ```
 *
 * @param markdownContent - 解析対象のMarkdown本文。
 * @param markdownFilePath - 対象Markdownファイルのローカル絶対パスまたは相対パス。
 * @param options - `root` は画像の読み込みを許可するディレクトリ。
 *   省略時は Markdown ファイルのあるディレクトリ。相対参照の基準は変わらない。
 * @returns 解決結果 (正常アセット、欠落パス、不正パス、置換に使う画像の参照、画像にならない書き方、公開済みの画像の参照)。
 * @throws 許可するディレクトリが存在しない場合。
 */
export async function extractAndResolveAssets(
  markdownContent: string,
  markdownFilePath: string,
  options: { root?: string } = {},
): Promise<ResolvedAssetsResult> {
  const baseDir = path.dirname(path.resolve(markdownFilePath));
  const requestedRoot = path.resolve(options.root ?? baseDir);
  const allowedRoot = await fs.realpath(requestedRoot);
  const parsed = await parseMarkdown(markdownContent);
  const rawPathSet = new Set(parsed.imageRefs.map((ref) => ref.rawUrl.trim()));

  const candidateMap = new Map<
    string,
    {
      absolutePath: string;
      originalPath: string;
      originalPaths: string[];
      mimeType: AllowedImageMimeType;
    }
  >();
  const missingPaths: string[] = [];
  const invalidPaths: Array<{ path: string; reason: string }> = [];

  for (const rawPath of rawPathSet) {
    const cleanedPath = toLocalPath(rawPath);
    if (!cleanedPath) {
      continue;
    }

    const requestedPath = path.resolve(baseDir, cleanedPath);
    if (!resolveImageMimeType(requestedPath)) {
      invalidPaths.push({ path: rawPath, reason: UNSAFE_PATH_REASON });
      continue;
    }

    // ネットワーク共有やデバイスを指しうるパスは、開く前に許可範囲で検査する。
    // 範囲外のパスを `realpath` で解決すると、他人の Markdown から認証情報を送らせうる。
    if (
      isNetworkOrDevicePath(requestedPath) &&
      !isInsideNetworkDirectory(requestedPath, [requestedRoot, allowedRoot])
    ) {
      invalidPaths.push({ path: rawPath, reason: OUTSIDE_ROOT_REASON });
      continue;
    }

    let absolutePath: string;
    try {
      absolutePath = await fs.realpath(requestedPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        missingPaths.push(rawPath);
      } else {
        invalidPaths.push({
          path: rawPath,
          reason: `ファイル読み込みに失敗しました: ${(error as Error).message}`,
        });
      }
      continue;
    }

    if (!isInsideDirectory(absolutePath, allowedRoot)) {
      invalidPaths.push({ path: rawPath, reason: OUTSIDE_ROOT_REASON });
      continue;
    }

    const mimeType = resolveImageMimeType(absolutePath);
    if (!mimeType || !isSafePath(absolutePath, allowedRoot)) {
      invalidPaths.push({ path: rawPath, reason: UNSAFE_PATH_REASON });
      continue;
    }

    const existing = candidateMap.get(absolutePath);
    if (existing) {
      if (!existing.originalPaths.includes(rawPath)) {
        existing.originalPaths.push(rawPath);
      }
    } else {
      candidateMap.set(absolutePath, {
        absolutePath,
        originalPath: rawPath,
        originalPaths: [rawPath],
        mimeType,
      });
    }
  }

  const fileReadPromises = Array.from(candidateMap.values()).map(
    async (candidate) => {
      try {
        const stats = await fs.stat(candidate.absolutePath);
        if (!stats.isFile()) {
          for (const rawPath of candidate.originalPaths) {
            missingPaths.push(rawPath);
          }
          return null;
        }

        if (stats.size > MAX_SINGLE_FILE_SIZE) {
          for (const rawPath of candidate.originalPaths) {
            invalidPaths.push({
              path: rawPath,
              reason: `単一ファイルサイズ制限(10MB)を超過しています: ${(stats.size / BYTES_PER_MIB).toFixed(2)}MB`,
            });
          }
          return null;
        }

        const buffer = await fs.readFile(candidate.absolutePath);
        const fileName = path.basename(candidate.absolutePath);

        const asset: LocalAssetItem = {
          originalPath: candidate.originalPath,
          originalPaths: candidate.originalPaths,
          absolutePath: candidate.absolutePath,
          fileName,
          size: stats.size,
          mimeType: candidate.mimeType,
          buffer,
        };
        return asset;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          for (const rawPath of candidate.originalPaths) {
            missingPaths.push(rawPath);
          }
        } else {
          for (const rawPath of candidate.originalPaths) {
            invalidPaths.push({
              path: rawPath,
              reason: `ファイル読み込みに失敗しました: ${(error as Error).message}`,
            });
          }
        }
        return null;
      }
    },
  );

  const readResults = await Promise.all(fileReadPromises);
  const assets: LocalAssetItem[] = readResults.filter(
    (asset): asset is LocalAssetItem => asset !== null,
  );

  return {
    assets,
    missingPaths,
    invalidPaths,
    imageRefs: parsed.imageRefs,
    nonImageNotations: parsed.nonImageNotations,
    hostedAssetUrls: parsed.hostedAssetUrls,
  };
}

/**
 * Markdown本文内の画像の URL を、永続アセットURL (`/api/assets/${r2Key}`) に置換する。
 *
 * 解析時に記録した画像のリンク先の範囲だけを書き換える (`@patto-md/shared/markdown` の置換を使う)。
 * alt、本文、コード、画像でないリンク、HTML の `<img>` は書き換えない。
 * 元の URL のクエリとハッシュは、置換先の末尾に付け直す。
 *
 * @param markdownContent - 元のMarkdown本文 (`imageRefs` を抽出したときと同じ文字列)。
 * @param imageRefs - 本文の画像の参照 (`extractAndResolveAssets` の結果)。
 * @param pathMapping - 参照の URL (`LocalAssetItem.originalPaths` の値) から永続アセットURLへの表。
 * @returns 置換後のMarkdown本文。
 */
export function replaceMarkdownImageUrls(
  markdownContent: string,
  imageRefs: readonly ExtractedImageRef[],
  pathMapping: ReadonlyMap<string, string>,
): string {
  // 共有の置換は照合のパス (`cleanPath`) で置換先を引く。
  // CLI は参照の URL ごとにファイルを解決するため、参照ごとに固有のキーを付けて引き直す。
  const urlMap = new Map<string, string>();
  const keyedRefs = imageRefs.map((ref, index) => {
    const key = String(index);
    const url = pathMapping.get(ref.rawUrl.trim());
    if (url) {
      urlMap.set(key, url);
    }
    return { ...ref, cleanPath: key };
  });
  return replaceImageDestinations(markdownContent, keyedRefs, urlMap);
}
