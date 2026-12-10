import type { Root } from 'mdast';
import type { ExtractedImageRef } from './types';
import type { VirtualFile } from '../../components/dropzone/types';

/**
 * 照合に成功した解決済み画像の型定義。
 */
export interface ResolvedAsset {
  /** Markdown内で要求されている正規化済み相対パス(例: `"images/fig.png"`)。 */
  cleanPath: string;
  /** 紐付いたファイル実体。 */
  file: File;
  /** 仮想ファイル上の登録相対パス。 */
  relativePath: string;
  /**
   * 照合の一致種別。
   * `basename` はファイル名だけで一致したもの、`selected` は利用者が候補から選んだもの。
   */
  matchType: 'exact' | 'suffix' | 'case-insensitive' | 'basename' | 'selected';
  /** 当該画像を参照しているASTノード情報群。 */
  refs: ExtractedImageRef[];
}

/**
 * 照合に失敗した未解決画像の型定義。
 */
export interface MissingAsset {
  /** 見つからなかった正規化済み相対パス。 */
  cleanPath: string;
  /** 当該画像を参照しているASTノード情報群(出現行や `alt` テキストなど)。 */
  refs: ExtractedImageRef[];
  /** 未解決の理由。 */
  reason: 'not_found' | 'ambiguous_basename';
  /** 同名候補が存在した場合の相対パス一覧。 */
  candidatePaths?: string[];
}

/**
 * Markdown内から一度も参照されていない余剰画像の型定義。
 */
export interface UnusedAsset {
  /** 仮想ファイル上の登録相対パス。 */
  relativePath: string;
  /** ファイル実体。 */
  file: File;
}

/**
 * 照合の追加の指定。
 */
export interface ReconcileOptions {
  /**
   * 利用者が選んだ候補の表 (キー: 参照のパス `cleanPath`、値: 採用するファイルの `relativePath`)。
   * 同名のファイルが複数あって決まらない参照だけに使い、パスやファイル名だけで決まる参照には使わない。
   * キーと値は、参照のパスと同じ規則 (NFC への正規化、`\` から `/` への置き換え、前後の空白の除去) で正規化して突き合わせる。
   * 値のファイルが同名の候補に無い選択は無視する。
   */
  selections?: ReadonlyMap<string, string>;
}

/**
 * 突合処理の最終結果インターフェース。
 */
export interface ReconciliationResult {
  /** 解決済み画像マップ(キー: `cleanPath`)。 */
  resolved: Map<string, ResolvedAsset>;
  /** 未解決画像リスト。 */
  missing: MissingAsset[];
  /** 余剰(未使用)画像リスト。 */
  unused: UnusedAsset[];
  /** すべての参照が解決されたかどうかの真偽値。 */
  isComplete: boolean;
  /** 解決されたユニークな画像数。 */
  totalResolvedCount: number;
  /** 要求された全画像参照ノードの総数。 */
  totalRefsCount: number;
}

/**
 * ファイルパスから末尾のファイル名(ベース名)を取得する。
 *
 * @param path - ファイルパス文字列。
 * @returns ファイル名。
 */
export function getBasename(path: string): string {
  const normalized = path.replace(/\\/g, '/');
  const lastSlashIndex = normalized.lastIndexOf('/');
  return lastSlashIndex === -1
    ? normalized
    : normalized.slice(lastSlashIndex + 1);
}

/**
 * 文字列をNFC正規化し、`Windows` パス区切りを統一する。
 *
 * @param str - 対象の文字列。
 * @returns 正規化済みの文字列。
 */
function normalizeString(str: string): string {
  return str.normalize('NFC').replace(/\\/g, '/').trim();
}

/**
 * Markdown ASTから抽出された画像参照群と、ドロップされた仮想ファイルマップを突合する。
 * 優先順位:
 * 1. 完全相対パス一致
 * 2. パス末尾サフィックス一致(ルートフォルダ差異の吸収)
 * 3. 大文字小文字無視一致
 * 4. ファイル名(ベース名)単体一致(同名が1件の場合のみ救済)
 *
 * 同名のファイルが複数ある場合は、利用者が候補から選んだファイル (`options.selections`) で解決する。
 * 選択が無い場合や、選んだファイルが候補に無い場合は、曖昧として未解決にする。
 *
 * @param imageRefs - AST走査で抽出された画像参照リスト。
 * @param assetFiles - ドロップされた添付アセットファイルマップまたは配列。
 * @param options - 利用者が選んだ候補などの追加の指定。
 * @returns 突合判定結果。
 */
export function reconcileAssets(
  imageRefs: ExtractedImageRef[],
  assetFiles: Map<string, VirtualFile> | VirtualFile[],
  options: ReconcileOptions = {},
): ReconciliationResult {
  const fileList: VirtualFile[] =
    assetFiles instanceof Map ? Array.from(assetFiles.values()) : assetFiles;

  // 1. ルックアップ用インデックスの構築。
  const exactMap = new Map<string, VirtualFile>();
  const caseInsensitiveMap = new Map<string, VirtualFile[]>();
  const basenameMap = new Map<string, VirtualFile[]>();

  for (const item of fileList) {
    const normPath = normalizeString(item.relativePath);
    exactMap.set(normPath, item);

    const lowerPath = normPath.toLowerCase();
    const existingLower = caseInsensitiveMap.get(lowerPath) || [];
    existingLower.push(item);
    caseInsensitiveMap.set(lowerPath, existingLower);

    const baseName = normalizeString(
      getBasename(item.relativePath),
    ).toLowerCase();
    const existingBase = basenameMap.get(baseName) || [];
    existingBase.push(item);
    basenameMap.set(baseName, existingBase);
  }

  /** 選択の表 (キーと値を正規化したもの)。 */
  const selections = new Map<string, string>();
  for (const [cleanPath, relativePath] of options.selections ?? []) {
    selections.set(normalizeString(cleanPath), normalizeString(relativePath));
  }

  // 2. `cleanPath` ごとに参照ノードをグループ化する。
  const refsByCleanPath = new Map<string, ExtractedImageRef[]>();
  for (const ref of imageRefs) {
    const normCleanPath = normalizeString(ref.cleanPath);
    const group = refsByCleanPath.get(normCleanPath) || [];
    group.push(ref);
    refsByCleanPath.set(normCleanPath, group);
  }

  const resolved = new Map<string, ResolvedAsset>();
  const missing: MissingAsset[] = [];
  const usedRelativePaths = new Set<string>();

  // 3. 各画像参照パスの照合処理。
  for (const [cleanPath, refs] of refsByCleanPath.entries()) {
    // 優先度1: 完全一致。
    if (exactMap.has(cleanPath)) {
      const match = exactMap.get(cleanPath)!;
      resolved.set(cleanPath, {
        cleanPath,
        file: match.file,
        relativePath: match.relativePath,
        matchType: 'exact',
        refs,
      });
      usedRelativePaths.add(normalizeString(match.relativePath));
      continue;
    }

    // 優先度2: 末尾サフィックス一致(例: ドロップが `"folder/images/pic.png"` で `cleanPath` が `"images/pic.png"`)。
    const suffixCandidates: VirtualFile[] = [];
    const targetSuffix = `/${cleanPath}`;
    for (const [normPath, file] of exactMap.entries()) {
      if (normPath.endsWith(targetSuffix)) {
        suffixCandidates.push(file);
      }
    }
    if (suffixCandidates.length === 1) {
      const match = suffixCandidates[0];
      resolved.set(cleanPath, {
        cleanPath,
        file: match.file,
        relativePath: match.relativePath,
        matchType: 'suffix',
        refs,
      });
      usedRelativePaths.add(normalizeString(match.relativePath));
      continue;
    }

    // 優先度3: 大文字小文字無視一致。
    const lowerClean = cleanPath.toLowerCase();
    const caseCandidates = caseInsensitiveMap.get(lowerClean) || [];
    if (caseCandidates.length === 1) {
      const match = caseCandidates[0];
      resolved.set(cleanPath, {
        cleanPath,
        file: match.file,
        relativePath: match.relativePath,
        matchType: 'case-insensitive',
        refs,
      });
      usedRelativePaths.add(normalizeString(match.relativePath));
      continue;
    }

    // 優先度4: ファイル名(ベース名)単体一致。
    const baseName = normalizeString(getBasename(cleanPath)).toLowerCase();
    const baseCandidates = basenameMap.get(baseName) || [];

    if (baseCandidates.length === 1) {
      const match = baseCandidates[0];
      resolved.set(cleanPath, {
        cleanPath,
        file: match.file,
        relativePath: match.relativePath,
        matchType: 'basename',
        refs,
      });
      usedRelativePaths.add(normalizeString(match.relativePath));
      continue;
    }

    if (baseCandidates.length > 1) {
      // 同名ファイルが複数ある場合は、利用者が候補から選んだファイルを使う。
      const selectedPath = selections.get(cleanPath);
      const selected = baseCandidates.find(
        (candidate) => normalizeString(candidate.relativePath) === selectedPath,
      );
      if (selected) {
        resolved.set(cleanPath, {
          cleanPath,
          file: selected.file,
          relativePath: selected.relativePath,
          matchType: 'selected',
          refs,
        });
        usedRelativePaths.add(normalizeString(selected.relativePath));
        continue;
      }

      // 選択が無いため、衝突(曖昧)として未解決扱いにする。
      missing.push({
        cleanPath,
        refs,
        reason: 'ambiguous_basename',
        candidatePaths: baseCandidates.map((c) => c.relativePath),
      });
      continue;
    }

    // 該当なし: 未解決。
    missing.push({
      cleanPath,
      refs,
      reason: 'not_found',
    });
  }

  // 4. 一度も参照されなかった余剰ファイルの抽出。
  const unused: UnusedAsset[] = [];
  for (const item of fileList) {
    const norm = normalizeString(item.relativePath);
    if (!usedRelativePaths.has(norm)) {
      unused.push({
        relativePath: item.relativePath,
        file: item.file,
      });
    }
  }

  return {
    resolved,
    missing,
    unused,
    isComplete: missing.length === 0,
    totalResolvedCount: resolved.size,
    totalRefsCount: imageRefs.length,
  };
}

/**
 * プレビュー用URLマップを用いてMDAST構文木の画像URLを置換したクローンASTを生成する。
 * 元の構文木は破壊せず不変性を保つ。
 *
 * @param ast - 原本MDAST構文木ルート。
 * @param previewUrlMap - `cleanPath` または `rawUrl` から `blob: URL` へのマッピングテーブル。
 * @returns プレビュー用URLが注入された新しいMDAST構文木。
 */
export function cloneAstWithPreviewUrls(
  ast: Root,
  previewUrlMap: Map<string, string>,
): Root {
  const cloned = structuredClone(ast);

  function walk(node: unknown) {
    if (!node || typeof node !== 'object') {
      return;
    }

    const n = node as Record<string, unknown>;

    if (n.type === 'image' || n.type === 'definition') {
      const currentUrl = typeof n.url === 'string' ? n.url : '';
      // クエリやハッシュを除いたパスで照合する。
      const cleanKey = normalizeString(
        currentUrl.split(/[?#]/)[0].replace(/^(\.\/|\/)+/, ''),
      );
      const replacementUrl =
        previewUrlMap.get(cleanKey) || previewUrlMap.get(currentUrl);

      if (replacementUrl) {
        n.url = replacementUrl;
      }
    }

    if (Array.isArray(n.children)) {
      for (const child of n.children) {
        walk(child);
      }
    }
  }

  walk(cloned);
  return cloned;
}

/**
 * URL を、Markdown のリンク先 (destination) として元の値に戻る形に書き直す。
 *
 * 空白や制御文字を含む場合は山括弧 (`<...>`) で囲む。それ以外は括弧をエスケープして裸のまま書く。
 * どちらの形でも、バックスラッシュ、山括弧、`|` をエスケープし、文字参照として読まれうる `&` を `&amp;` にする。
 * `|` は、表のセルの中で列の区切りとして読まれないようにエスケープする (表の外でも元の値に戻る)。
 * 改行は山括弧の中に書けないため、パーセントエンコードする。
 *
 * @param url - 書き出す URL (エスケープや文字参照を解いた値)。
 * @returns リンク先の記述。
 */
export function serializeMarkdownDestination(url: string): string {
  const escaped = url
    .replace(/\\/g, '\\\\')
    .replace(/[<>|]/g, '\\$&')
    .replace(/&(?=#\d+;|#[xX][0-9a-fA-F]+;|[A-Za-z][A-Za-z0-9]*;)/g, '&amp;')
    .replace(/\r/g, '%0D')
    .replace(/\n/g, '%0A');

  // 空白、制御文字、空の URL は、山括弧で囲まないとリンク先として読まれない。
  if (escaped.length === 0 || /[\s\u0000-\u001f\u007f]/.test(escaped)) {
    return `<${escaped}>`;
  }
  return escaped.replace(/[()]/g, '\\$&');
}

/**
 * Markdown生テキスト内の画像URL文字列を置換する。
 *
 * 解析時に記録したリンク先の原文での範囲 (`destinationRange`) だけを、後方から順に書き換える。
 * 山括弧、title、エスケープ、文字参照を含む書き方でも、範囲はトークンから求めるため一致の検索に頼らない。
 * alt、本文、コードの中の同じ文字列や、画像ではないリンクのリンク先は書き換えない。
 * 参照形式の画像は、参照の定義のリンク先を書き換える。複数の画像が同じ定義を参照する場合は 1 回だけ書き換える。
 * 範囲を持たない参照 (`parseMarkdown` 以外で作った参照) は書き換えない。
 *
 * @param content - 原本Markdown生テキスト (`imageRefs` を抽出したときと同じ文字列)。
 * @param imageRefs - 抽出された画像参照情報一覧。
 * @param urlMap - 置換先URLマップ(キー: `cleanPath`)。元の URL のクエリとハッシュは置換先の末尾に付け直す。
 * @returns 画像URLが置換されたMarkdownテキスト。
 */
export function replaceMarkdownImageUrls(
  content: string,
  imageRefs: ExtractedImageRef[],
  urlMap: Map<string, string>,
): string {
  /** 書き換える範囲と、その位置に書くリンク先。キーは範囲の開始位置。 */
  const replacements = new Map<number, { end: number; destination: string }>();

  for (const ref of imageRefs) {
    const replacement = urlMap.get(normalizeString(ref.cleanPath));
    const range = ref.destinationRange;
    if (
      !replacement ||
      !range ||
      range.start < 0 ||
      range.end > content.length ||
      range.start >= range.end ||
      replacements.has(range.start)
    ) {
      continue;
    }

    replacements.set(range.start, {
      end: range.end,
      destination: serializeMarkdownDestination(
        `${replacement}${ref.queryParams}`,
      ),
    });
  }

  // 後方から書き換え、前方の範囲の位置がずれないようにする。
  let result = content;
  const starts = Array.from(replacements.keys()).sort((a, b) => b - a);
  for (const start of starts) {
    const { end, destination } = replacements.get(start)!;
    result = `${result.slice(0, start)}${destination}${result.slice(end)}`;
  }

  return result;
}
