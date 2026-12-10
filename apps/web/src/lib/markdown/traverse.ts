import type {
  Root,
  Image,
  ImageReference,
  Definition,
  Heading,
  Text,
  InlineCode,
} from 'mdast';
import type { Node } from 'unist';
import { visit, EXIT } from 'unist-util-visit';
import { isExternalUrl, normalizeRelativePath } from './path';
import type { ExtractedImageRef, SourceRange } from './types';

/**
 * 構文木から参照の定義を集める。
 *
 * 同じラベルの定義が複数ある場合は、CommonMark と描画 (`mdast-util-to-hast`) と同じく先の定義を使う。
 * 画像の抽出と公開前のプレビューは、同じ定義のノードを引くためにこの関数を共有する。
 *
 * @param ast - MDAST構文木のルートノード。
 * @returns 小文字にしたラベル (`identifier`) から定義のノードを引く表。
 */
export function collectDefinitions(ast: Root): Map<string, Definition> {
  const definitions = new Map<string, Definition>();
  visit(ast, 'definition', (node: Definition) => {
    const identifier = node.identifier?.toLowerCase();
    if (identifier && !definitions.has(identifier)) {
      definitions.set(identifier, node);
    }
  });
  return definitions;
}

/**
 * MDASTから画像参照ノードを走査・抽出し、正規化された参照情報一覧を生成する。
 * 同じラベルの参照の定義が複数ある場合は、CommonMark と同じく先の定義を使う。
 *
 * @param ast - MDAST構文木のルートノード。
 * @param baseFilePath - Markdownファイル自体の相対パス(基準ディレクトリ解決用)。
 * @param destinationRanges - ノードからリンク先の原文での範囲を引く表 (`remarkDestinationRanges` が作る)。省略時は範囲を記録しない。
 * @returns 抽出された画像参照リストおよび外部URL参照の件数。
 */
export function extractImageReferences(
  ast: Root,
  baseFilePath = '',
  destinationRanges?: WeakMap<Node, SourceRange>,
): { imageRefs: ExtractedImageRef[]; externalImageCount: number } {
  const imageRefs: ExtractedImageRef[] = [];
  let externalImageCount = 0;

  // 参照形式リンク([ref]: url)の定義ノードを収集する。先の定義を優先する。
  const definitionMap = collectDefinitions(ast);

  // 標準画像ノード(![alt](url))の走査。
  visit(ast, 'image', (node: Image) => {
    if (!node.url) {
      return;
    }

    if (isExternalUrl(node.url)) {
      externalImageCount += 1;
      return;
    }

    const { cleanPath, queryParams } = normalizeRelativePath(
      node.url,
      baseFilePath,
    );

    // 有効な相対パスが存在する場合のみ登録する。
    if (cleanPath) {
      imageRefs.push({
        rawUrl: node.url,
        cleanPath,
        queryParams,
        alt: node.alt || null,
        title: node.title || null,
        node,
        position: node.position,
        destinationRange: destinationRanges?.get(node),
      });
    }
  });

  // 参照形式画像ノード(![alt][ref])の走査。
  // 同一の定義リンクが複数箇所で使用されている場合でも、登場箇所(position/alt)ごとに抽出情報を記録する。
  // 各参照情報のnodeプロパティは共通のdefNodeを参照するため、URL置換時は重複を排除して一括置換できる。
  visit(ast, 'imageReference', (node: ImageReference) => {
    const identifier = node.identifier?.toLowerCase();
    if (!identifier) {
      return;
    }

    const defNode = definitionMap.get(identifier);
    if (!defNode || !defNode.url) {
      return;
    }

    if (isExternalUrl(defNode.url)) {
      externalImageCount += 1;
      return;
    }

    const { cleanPath, queryParams } = normalizeRelativePath(
      defNode.url,
      baseFilePath,
    );

    if (cleanPath) {
      imageRefs.push({
        rawUrl: defNode.url,
        cleanPath,
        queryParams,
        alt: node.alt || null,
        title: defNode.title || null,
        node: defNode,
        position: node.position,
        destinationRange: destinationRanges?.get(defNode),
      });
    }
  });

  return {
    imageRefs,
    externalImageCount,
  };
}

/**
 * MDASTから最初のH1見出し(heading depth: 1)のテキストを抽出し、ドキュメントタイトル候補を返す。
 *
 * @param ast - MDAST構文木のルートノード。
 * @returns 抽出されたタイトル文字列。見出しが存在しない場合はnull。
 */
export function extractDocumentTitle(ast: Root): string | null {
  let title: string | null = null;

  visit(ast, 'heading', (node: Heading) => {
    if (node.depth === 1) {
      const textParts: string[] = [];

      visit(node, (child) => {
        if (child.type === 'text') {
          textParts.push((child as Text).value);
        } else if (child.type === 'inlineCode') {
          textParts.push((child as InlineCode).value);
        }
      });

      const extracted = textParts.join('').trim();
      if (extracted.length > 0) {
        title = extracted;
        return EXIT;
      }
    }
  });

  return title;
}
