import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import type { Root } from 'mdast';
import type { Node } from 'unist';
import { remarkDestinationRanges } from './destination.ts';
import {
  extractImageReferences,
  extractDocumentTitle,
  findNonImageNotations,
} from './traverse.ts';
import type {
  MarkdownParseResult,
  ParseMarkdownOptions,
  SourceRange,
} from './types.ts';

/**
 * Markdown の本文を MDAST へ解析し、ローカルの画像の参照とタイトルを抽出する。
 * 公開済みの画像の配信パスと、画像の記法として扱われない書き方も集める。
 * 解析は同期的に行う。呼び出し側の互換のため Promise を返す。
 * 解析中の例外は投げない。その場合は、画像の参照などが空で、タイトルが `fallbackTitle` (無ければ `null`) の結果を、
 * `isParseFailed` を真にして返す。
 *
 * 次の図は、解析の段と、画像の URL の分類を示す。
 * 参照形式の画像は、同じラベルの最初の定義の URL で分類し、定義の無いものは対象にしない。
 *
 * ```mermaid
 * flowchart TD
 *   Content["本文"] --> Ast["MDAST へ解析<br>（remark-parse と GFM）"]
 *   Ast --> Title["文字のある最初の H1 をタイトルに<br>（無ければ fallbackTitle）"]
 *   Ast --> Notation["html と text のノードから<br>nonImageNotations"]
 *   Ast --> Url{"画像の URL の分類<br>（空の URL は除く）"}
 *   Url -- "空白のみ、// や # の始まり、<br>スキーム付き" --> External["externalImageCount に数える"]
 *   Url -- "/api/assets/ とキー" --> Hosted["hostedAssetUrls と<br>hostedAssetRefs"]
 *   Url -- "それ以外" --> Normalize["normalizeRelativePath<br>クエリとハッシュを分け、basePath を基準に<br>パスを正規化"]
 *   Normalize --> Empty{"正規化したパスが<br>あるか"}
 *   Empty -- "無い" --> Skip["読み飛ばす"]
 *   Empty -- "有る" --> Refs["imageRefs と<br>uniqueAssetPaths"]
 * ```
 *
 * @param content - Markdown生テキスト文字列。
 * @param options - パス解決およびタイトルフォールバック設定。
 * @returns 解析結果オブジェクト(AST、画像参照一覧、ユニークパス一覧、タイトル等)。
 */
export async function parseMarkdown(
  content: string,
  options: ParseMarkdownOptions = {},
): Promise<MarkdownParseResult> {
  try {
    // remark-parse および remark-gfm プラグインを適用したプロセッサを構築する。
    // リンク先の原文での範囲も記録し、URL の置換に使う。
    // micromark は先頭の BOM を位置に数えないため、その分を範囲に足す。
    const destinationRanges = new WeakMap<Node, SourceRange>();
    const bomLength = content.charCodeAt(0) === 0xfeff ? 1 : 0;
    const processor = unified()
      .use(remarkParse)
      .use(remarkGfm)
      .use(remarkDestinationRanges(destinationRanges, bomLength));
    const ast = processor.parse(content) as Root;

    // ASTノードを走査し、画像参照およびタイトルを抽出する。
    const { imageRefs, externalImageCount, hostedAssetUrls, hostedAssetRefs } =
      extractImageReferences(ast, options.basePath, destinationRanges);
    const nonImageNotations = findNonImageNotations(ast, content, bomLength);

    const extractedH1 = extractDocumentTitle(ast);
    const finalTitle = extractedH1 || options.fallbackTitle || null;

    // 解決対象の相対パスを重複排除してリスト化する。
    const uniqueAssetPaths = Array.from(
      new Set(imageRefs.map((ref) => ref.cleanPath)),
    );

    return {
      ast,
      imageRefs,
      uniqueAssetPaths,
      title: finalTitle,
      externalImageCount,
      hostedAssetUrls,
      hostedAssetRefs,
      nonImageNotations,
    };
  } catch (_error) {
    // 構文解析エラー時のフォールバック処理。
    const fallbackAst: Root = {
      type: 'root',
      children: [],
    };

    return {
      ast: fallbackAst,
      imageRefs: [],
      uniqueAssetPaths: [],
      title: options.fallbackTitle || null,
      externalImageCount: 0,
      hostedAssetUrls: [],
      hostedAssetRefs: [],
      nonImageNotations: [],
      isParseFailed: true,
    };
  }
}
