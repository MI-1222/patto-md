import fs from 'node:fs/promises';
import path from 'node:path';
import {
  MAX_SINGLE_FILE_SIZE,
  type AllowedImageMimeType,
} from '@patto-md/shared';
import type { LocalAssetItem } from '../types.ts';
import { resolveImageMimeType } from './mime.ts';

/** Markdown画像記法に一致する正規表現。 */
const MD_IMAGE_REGEX = /!\[([^\]]*)\]\(([^)]+)\)/g;

/** HTML img タグに一致する正規表現。 */
const HTML_IMAGE_REGEX = /<img\s+[^>]*src=["']([^"']+)["'][^>]*>/gi;

/** Markdownファイルの拡張子に一致する正規表現。 */
const MARKDOWN_EXTENSION_REGEX = /\.(md|markdown)$/i;

/** Markdown先頭の H1 見出しに一致する正規表現。 */
const FIRST_H1_REGEX = /^\s*#\s+(.+)$/m;

/**
 * Markdown本文またはファイル名からドキュメントタイトルを抽出する。
 *
 * 優先順位:
 * 1. Markdown本文先頭の `# タイトル`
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
 * 文字列が外部URLまたはインライン画像(Data URI)であるかを判定する。
 *
 * @param url - 判定対象のURL文字列。
 * @returns 外部URLまたはインラインデータの場合は `true`。
 */
export function isExternalOrInlineUrl(url: string): boolean {
  const trimmed = url.trim();
  return (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('//') ||
    trimmed.startsWith('data:')
  );
}

/**
 * 画像パスから前後の空白、Markdownタイトル属性、クエリパラメータ、フラグメントを除去し、URLデコードを行う。
 *
 * @param rawPath - 元のパス文字列。
 * @returns クリーンアップ済みの相対パス。
 */
export function cleanRelativePath(rawPath: string): string {
  const withoutTitle = rawPath
    .trim()
    .split(/\s+["'][^"']*["']$/)[0]
    .trim();
  const clean = withoutTitle.split(/[?#]/)[0];
  try {
    return decodeURIComponent(clean);
  } catch {
    return clean;
  }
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

/**
 * パスがディレクトリの配下にあるかを、文字列として判定する。
 *
 * シンボリックリンクは解決しないため、両方の引数に実体パスを渡すこと。
 *
 * @param targetPath - 判定対象の絶対パス。
 * @param directory - 境界となるディレクトリの絶対パス。
 * @returns 配下にある場合は `true`。ディレクトリ自体は含まない。
 */
export function isInsideDirectory(
  targetPath: string,
  directory: string,
): boolean {
  const relative = path.relative(directory, targetPath);
  return (
    relative !== '' &&
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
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
}

/**
 * Markdown本文内から相対画像パスを抽出し、ローカルファイル実体を読み込んで検証する。
 *
 * 参照は、シンボリックリンクを解決した実体パスで検査する。
 * 許可されたディレクトリの外にある画像は、読み込まずに `invalidPaths` へ記録する。
 *
 * 同一の実体ファイルへの複数参照(表記ゆれや同一画像の再利用など)は、
 * 実体の絶対パス(`absolutePath`)をキーとして自動的に重複排除され、
 * アセット実体ごとにユニーク化された上で参照元パス一覧(`originalPaths`)が紐付けられる。
 *
 * @param markdownContent - 解析対象のMarkdown本文。
 * @param markdownFilePath - 対象Markdownファイルのローカル絶対パスまたは相対パス。
 * @param options - `root` は画像の読み込みを許可するディレクトリ。
 *   省略時は Markdown ファイルのあるディレクトリ。相対参照の基準は変わらない。
 * @returns 解決結果(正常アセット、欠落パス、不正パス)。
 * @throws 許可するディレクトリが存在しない場合。
 */
export async function extractAndResolveAssets(
  markdownContent: string,
  markdownFilePath: string,
  options: { root?: string } = {},
): Promise<ResolvedAssetsResult> {
  const baseDir = path.dirname(path.resolve(markdownFilePath));
  const allowedRoot = await fs.realpath(options.root ?? baseDir);
  const rawPathSet = new Set<string>();

  let mdMatch: RegExpExecArray | null;
  const mdRegex = new RegExp(MD_IMAGE_REGEX.source, MD_IMAGE_REGEX.flags);
  while ((mdMatch = mdRegex.exec(markdownContent)) !== null) {
    const rawPath = mdMatch[2];
    if (rawPath && !isExternalOrInlineUrl(rawPath)) {
      rawPathSet.add(rawPath.trim());
    }
  }

  let htmlMatch: RegExpExecArray | null;
  const htmlRegex = new RegExp(HTML_IMAGE_REGEX.source, HTML_IMAGE_REGEX.flags);
  while ((htmlMatch = htmlRegex.exec(markdownContent)) !== null) {
    const rawPath = htmlMatch[1];
    if (rawPath && !isExternalOrInlineUrl(rawPath)) {
      rawPathSet.add(rawPath.trim());
    }
  }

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
    const cleanedPath = cleanRelativePath(rawPath);
    if (!cleanedPath) {
      continue;
    }

    const requestedPath = path.resolve(baseDir, cleanedPath);
    if (!resolveImageMimeType(requestedPath)) {
      invalidPaths.push({ path: rawPath, reason: UNSAFE_PATH_REASON });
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
              reason: `単一ファイルサイズ制限(10MB)を超過しています: ${(stats.size / 1024 / 1024).toFixed(2)}MB`,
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
  };
}

/** 正規表現用の特殊文字をエスケープする。 */
function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Markdown本文内の相対画像パスを、永続アセットURL (`/api/assets/${r2Key}`) に置換する。
 *
 * 本文中の平文テキストへの誤爆や多重置換を防止するため、
 * Markdown画像記法 (`![alt](path)`) および HTML属性 (`src="path"`) のコンテキストに限定して置換を行う。
 * また、部分一致による干渉を防ぐため、パス長の降順でソートして適用する。
 *
 * @param markdownContent - 元のMarkdown本文。
 * @param pathMapping - 元の相対画像パスと永続アセットURLのマッピング (`Map<originalPath, permanentUrl>`)。
 * @returns 置換後のMarkdown本文。
 */
export function replaceMarkdownImageUrls(
  markdownContent: string,
  pathMapping: Map<string, string>,
): string {
  if (!markdownContent || pathMapping.size === 0) {
    return markdownContent;
  }

  let result = markdownContent;

  const sortedEntries = Array.from(pathMapping.entries()).sort(
    (a, b) => b[0].length - a[0].length,
  );

  for (const [originalPath, permanentUrl] of sortedEntries) {
    const trimmed = originalPath.trim();
    if (!trimmed) {
      continue;
    }

    const withoutDotSlash = trimmed.startsWith('./')
      ? trimmed.slice(2)
      : trimmed;
    const withDotSlash = trimmed.startsWith('./') ? trimmed : `./${trimmed}`;

    const variants = Array.from(
      new Set([trimmed, withoutDotSlash, withDotSlash, encodeURI(trimmed)]),
    );

    for (const variant of variants) {
      const escaped = escapeRegExp(variant);

      const mdRegex = new RegExp(
        `(!\\[[^\\]]*\\]\\()\\s*${escaped}(?:(\\s+["'][^"']*["']))?\\s*(\\))`,
        'g',
      );
      result = result.replace(
        mdRegex,
        (_match, prefix: string, title = '', suffix: string) => {
          return `${prefix}${permanentUrl}${title}${suffix}`;
        },
      );

      const attrRegex = new RegExp(
        `((?:\\bsrc=["']))\\s*${escaped}\\s*(["'])`,
        'gi',
      );
      result = result.replace(attrRegex, `$1${permanentUrl}$2`);
    }
  }

  return result;
}
