import type { Root, Image, Definition } from 'mdast';
import type { Position } from 'unist';

/** 原文の中の範囲 (UTF-16 のオフセット。`end` は含まない)。 */
export interface SourceRange {
  /** 開始の位置 (この位置の文字を含む)。 */
  start: number;
  /** 終了の位置 (この位置の文字は含まない)。 */
  end: number;
}

/** 抽出された単一の画像参照情報インターフェース。 */
export interface ExtractedImageRef {
  /** Markdown内の生URL記述(例: "./assets/foo.png?v=1#hash")。 */
  rawUrl: string;
  /** 突合用に正規化された相対パス(例: "assets/foo.png")。 */
  cleanPath: string;
  /** 分離されたクエリパラメータおよびハッシュフラグメント(例: "?v=1#hash")。 */
  queryParams: string;
  /** 画像の代替テキスト(alt)。未指定時はnull。 */
  alt: string | null;
  /** 画像のtitle属性。未指定時はnull。 */
  title: string | null;
  /** AST内の対象ノード参照(URL置換処理用)。 */
  node: Image | Definition;
  /** ソースコード上の位置情報。 */
  position?: Position;
  /**
   * `node` のリンク先の、原文での範囲 (山括弧を含み、title を含まない)。
   * 参照形式の画像では、参照の定義の側の範囲を指す。URL の置換に使う。
   * `position` の offset と違い、先頭の BOM を含めた原文の文字列での位置である。
   */
  destinationRange?: SourceRange;
}

/**
 * URL の置換に使う、画像の参照の情報 (`ExtractedImageRef` の一部)。
 * remark を使わない走査 (`scanImageReferences`) は、構文木のノードを持たないこの形で返す。
 */
export type ImageDestinationRef = Pick<
  ExtractedImageRef,
  'rawUrl' | 'cleanPath' | 'queryParams' | 'destinationRange'
>;

/** Markdown AST解析パイプラインの解析結果インターフェース。 */
export interface MarkdownParseResult {
  /** 生成されたMDAST構文木のルートノード。 */
  ast: Root;
  /** 抽出されたローカル画像参照のリスト。 */
  imageRefs: ExtractedImageRef[];
  /** 重複排除された解決対象の相対パス一覧。 */
  uniqueAssetPaths: string[];
  /** 本文先頭のH1から抽出されたタイトル候補(存在しない場合はnull)。 */
  title: string | null;
  /** スキップされた外部URL画像参照の件数。 */
  externalImageCount: number;
  /**
   * 公開済みの画像の配信パス (`/api/assets/...`) の参照。
   * 前後の空白を除いた URL で、重複を除く。インラインの画像を本文の順に並べ、参照形式の画像は後に続く。
   * ローカルのファイルとしては照合せず、公開した後もこの URL のまま参照する。
   */
  hostedAssetUrls: string[];
  /**
   * 公開済みの画像の配信パスの参照を、リンク先の範囲つきで返したもの (`hostedAssetUrls` と違い、重複を除かない)。
   * `cleanPath` は、前後の空白を除いた配信パスで、クエリとハッシュを含む。`queryParams` は空である。
   * 照合の対象ではなく、`replaceMarkdownImageUrls` でダウンロード用の本文へ書き換えるために使う。
   */
  hostedAssetRefs: ImageDestinationRef[];
  /** 画像のつもりで書かれたが、画像の記法として扱われない書き方 (本文の順)。 */
  nonImageNotations: NonImageNotation[];
  /** 解析中に例外が起きたか。真の場合、本文の内容は結果に反映されていない。成功した場合は持たない。 */
  isParseFailed?: boolean;
}

/**
 * 画像の記法として扱われない書き方の種類。
 *
 * - `html-img`: HTML の `<img>`。閲覧ページは生の HTML を描画しない。
 * - `wiki-embed`: Obsidian などの埋め込み `![[...]]`。
 * - `broken-image`: `![...](...)` の形だが、画像の記法として成り立たないもの (パスに空白をそのまま含むなど)。
 */
export type NonImageNotationKind = 'html-img' | 'wiki-embed' | 'broken-image';

/**
 * 画像の記法として扱われない書き方の種類ごとの説明。
 *
 * 公開画面と CLI が、同じ文言で利用者に示す。
 */
export const NON_IMAGE_NOTATION_LABELS: Record<NonImageNotationKind, string> = {
  'html-img': 'HTMLの画像は表示されません',
  'wiki-embed': 'Obsidianの埋め込みは画像になりません',
  'broken-image': '画像の記法になっていません',
};

/** 画像の記法として扱われない書き方の 1 件。 */
export interface NonImageNotation {
  /** 書き方の種類。 */
  kind: NonImageNotationKind;
  /** 該当する原文の書き方 (例: `![[a.png]]`)。 */
  text: string;
  /** 書き方が現れる原文の行 (1 始まり)。 */
  line: number;
}

/** Markdown解析オプションインターフェース。 */
export interface ParseMarkdownOptions {
  /**
   * ドロップされたMarkdownファイル自身の相対パス(例: "docs/readme.md")。
   * 画像の相対パス解決の基準ディレクトリとして使用する。
   */
  basePath?: string;
  /** H1見出しが存在しない場合のフォールバックタイトル(例: ファイル名)。 */
  fallbackTitle?: string;
}
