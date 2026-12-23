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
import {
  isExternalUrl,
  isHostedAssetUrl,
  normalizeRelativePath,
} from './path.ts';
import type {
  ExtractedImageRef,
  ImageDestinationRef,
  NonImageNotation,
  NonImageNotationKind,
  SourceRange,
} from './types.ts';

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
 * 公開済みの画像の配信パス (`/api/assets/...`) は照合の対象にせず、`hostedAssetUrls` と、範囲つきの `hostedAssetRefs` に分ける。
 *
 * @param ast - MDAST構文木のルートノード。
 * @param baseFilePath - Markdownファイル自体の相対パス(基準ディレクトリ解決用)。
 * @param destinationRanges - ノードからリンク先の原文での範囲を引く表 (`remarkDestinationRanges` が作る)。省略時は範囲を記録しない。
 * @returns 抽出された画像参照リスト、外部URL参照の件数、公開済みの画像の配信パス (重複を除く)、範囲つきの配信パスの参照 (重複を除かない)。
 */
export function extractImageReferences(
  ast: Root,
  baseFilePath = '',
  destinationRanges?: WeakMap<Node, SourceRange>,
): {
  imageRefs: ExtractedImageRef[];
  externalImageCount: number;
  hostedAssetUrls: string[];
  hostedAssetRefs: ImageDestinationRef[];
} {
  const imageRefs: ExtractedImageRef[] = [];
  let externalImageCount = 0;
  const hostedAssetUrls = new Set<string>();
  const hostedAssetRefs: ImageDestinationRef[] = [];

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

    if (isHostedAssetUrl(node.url)) {
      hostedAssetUrls.add(node.url.trim());
      hostedAssetRefs.push({
        rawUrl: node.url,
        cleanPath: node.url.trim(),
        queryParams: '',
        destinationRange: destinationRanges?.get(node),
      });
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

    if (isHostedAssetUrl(defNode.url)) {
      hostedAssetUrls.add(defNode.url.trim());
      hostedAssetRefs.push({
        rawUrl: defNode.url,
        cleanPath: defNode.url.trim(),
        queryParams: '',
        destinationRange: destinationRanges?.get(defNode),
      });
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
    hostedAssetUrls: Array.from(hostedAssetUrls),
    hostedAssetRefs,
  };
}

/** HTML の `<img>` のタグ。属性の値を囲む引用符の中の `>` はタグの終わりとみなさない。 */
const HTML_IMAGE_PATTERN = /<img\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;

/** HTML のコメント。 */
const HTML_COMMENT_PATTERN = /<!--[\s\S]*?-->/g;

/**
 * テキストに残った、画像の記法として成り立たなかった書き方 (`![[...]]` と `![...](...)`)。
 * バックスラッシュでエスケープした `!` で始まるものは、文字として書いたものとみなして除く。
 */
const TEXT_NOTATION_PATTERN =
  /(?<!\\)(?:!\[\[[^\]\n]+\]\]|!\[[^\]\n]*\]\([^)\n]*\))/g;

/**
 * 画像のつもりで書かれたが、画像の記法として扱われない書き方を探す。
 *
 * 生の HTML (`html` ノード) の中の `<img>` と、テキスト (`text` ノード) に残った `![[...]]` と `![...](...)` を返す。
 * ノードの範囲の原文に対して照合するため、返す書き方と行は原文のとおりである。
 * 画像の記法として成り立った書き方は `image` ノードになり、テキストに残らないため返さない。
 * コード (`code`、`inlineCode`) の中と、HTML のコメントの中は見ない。
 *
 * 警告のための検出であり、次の制限がある。
 *
 * - 見逃す: テキストが複数のノードに分かれる書き方 (代替テキストの中の強調、GFM の自動リンクになる URL)、
 *   パスの途中の改行、パスの中の丸括弧、文字の `` \ `` (`` \\ ``) の直後の書き方。
 * - 誤って返す: `<script>` や `<style>` の中の `<img` の文字列。
 * - 途中で切って返す: 引用 (`>`) の中で複数行にわたる `<img>`。
 *
 * @param ast - MDAST構文木のルートノード。
 * @param content - 構文木の元の Markdown。
 * @param bomLength - `content` の先頭の BOM の長さ。micromark は BOM を位置に数えないため、その分をずらす。
 * @returns 見つかった書き方 (本文の順)。
 */
export function findNonImageNotations(
  ast: Root,
  content: string,
  bomLength = 0,
): NonImageNotation[] {
  const notations: NonImageNotation[] = [];

  visit(ast, (node) => {
    if (node.type !== 'html' && node.type !== 'text') {
      return;
    }
    const startOffset = node.position?.start.offset;
    const endOffset = node.position?.end.offset;
    if (startOffset === undefined || endOffset === undefined) {
      return;
    }
    const source = content.slice(
      startOffset + bomLength,
      endOffset + bomLength,
    );
    // コメントは、行がずれないように改行以外を空白にして除く。
    const searchable =
      node.type === 'html'
        ? source.replace(HTML_COMMENT_PATTERN, (comment) =>
            comment.replace(/[^\n]/g, ' '),
          )
        : source;
    const pattern =
      node.type === 'html' ? HTML_IMAGE_PATTERN : TEXT_NOTATION_PATTERN;
    const startLine = node.position!.start.line;

    for (const match of searchable.matchAll(pattern)) {
      const kind: NonImageNotationKind =
        node.type === 'html'
          ? 'html-img'
          : match[0].startsWith('![[')
            ? 'wiki-embed'
            : 'broken-image';
      const lineOffset =
        searchable.slice(0, match.index).split('\n').length - 1;
      notations.push({
        kind,
        text: match[0],
        line: startLine + lineOffset,
      });
    }
  });

  return notations;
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
