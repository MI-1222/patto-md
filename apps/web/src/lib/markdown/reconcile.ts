import type { Root } from 'mdast';
import {
  getBasename,
  normalizeMatchKey,
  type ExtractedImageRef,
} from '@patto-md/shared/markdown';
import type { VirtualFile } from '../publish/types';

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
   * キーと値は、参照のパスと同じ規則 (NFC への正規化、`` \ `` から `/` への置き換え、前後の空白の除去) で正規化して突き合わせる。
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
 * Markdown ASTから抽出された画像参照群と、ドロップされた仮想ファイルマップを突合する。
 *
 * 参照のパスごとの照合の順序と、未解決になる条件を次の図に示す。
 * 末尾の一致は、ドロップしたルートフォルダの違いを吸収する。利用者の選択は `options.selections` で渡す。
 *
 * ```mermaid
 * flowchart TD
 *   Ref["参照のパス（cleanPath）"] --> Exact{{"相対パスが<br>完全に一致"}}
 *   Exact -->|"はい"| ExactDone["解決（exact）"]
 *   Exact -->|"いいえ"| Suffix{{"末尾の一致が<br>1 件"}}
 *   Suffix -->|"はい"| SuffixDone["解決（suffix）"]
 *   Suffix -->|"0 件か複数"| Case{{"大小を無視した<br>一致が 1 件"}}
 *   Case -->|"はい"| CaseDone["解決（case-insensitive）"]
 *   Case -->|"0 件か複数"| Base{{"同じファイル名の数"}}
 *   Base -->|"1 件"| BaseDone["解決（basename）"]
 *   Base -->|"0 件"| NotFound["未解決（not_found）"]
 *   Base -->|"複数"| Selected{{"利用者の選択が<br>候補にある"}}
 *   Selected -->|"はい"| SelectedDone["解決（selected）"]
 *   Selected -->|"いいえ"| Ambiguous["未解決（ambiguous_basename）"]
 * ```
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
    const normPath = normalizeMatchKey(item.relativePath);
    exactMap.set(normPath, item);

    const lowerPath = normPath.toLowerCase();
    const existingLower = caseInsensitiveMap.get(lowerPath) || [];
    existingLower.push(item);
    caseInsensitiveMap.set(lowerPath, existingLower);

    const baseName = normalizeMatchKey(
      getBasename(item.relativePath),
    ).toLowerCase();
    const existingBase = basenameMap.get(baseName) || [];
    existingBase.push(item);
    basenameMap.set(baseName, existingBase);
  }

  /** 選択の表 (キーと値を正規化したもの)。 */
  const selections = new Map<string, string>();
  for (const [cleanPath, relativePath] of options.selections ?? []) {
    selections.set(
      normalizeMatchKey(cleanPath),
      normalizeMatchKey(relativePath),
    );
  }

  // 2. `cleanPath` ごとに参照ノードをグループ化する。
  const refsByCleanPath = new Map<string, ExtractedImageRef[]>();
  for (const ref of imageRefs) {
    const normCleanPath = normalizeMatchKey(ref.cleanPath);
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
      usedRelativePaths.add(normalizeMatchKey(match.relativePath));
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
      usedRelativePaths.add(normalizeMatchKey(match.relativePath));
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
      usedRelativePaths.add(normalizeMatchKey(match.relativePath));
      continue;
    }

    // 優先度4: ファイル名(ベース名)単体一致。
    const baseName = normalizeMatchKey(getBasename(cleanPath)).toLowerCase();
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
      usedRelativePaths.add(normalizeMatchKey(match.relativePath));
      continue;
    }

    if (baseCandidates.length > 1) {
      // 同名ファイルが複数ある場合は、利用者が候補から選んだファイルを使う。
      const selectedPath = selections.get(cleanPath);
      const selected = baseCandidates.find(
        (candidate) =>
          normalizeMatchKey(candidate.relativePath) === selectedPath,
      );
      if (selected) {
        resolved.set(cleanPath, {
          cleanPath,
          file: selected.file,
          relativePath: selected.relativePath,
          matchType: 'selected',
          refs,
        });
        usedRelativePaths.add(normalizeMatchKey(selected.relativePath));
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
    const norm = normalizeMatchKey(item.relativePath);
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
      const cleanKey = normalizeMatchKey(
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
