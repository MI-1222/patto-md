/**
 * remark を使わずに Markdown の画像の参照を探す、軽い走査。
 *
 * Workers の CPU 時間の制限の中で画像の URL を置き換えるために使う (remark の解析は 10 KB で約 10 ms かかる)。
 * CommonMark と GFM のうち、画像の参照に関わる部分だけを読み、`parseMarkdown` と同じ結果を返すことを目指す。
 * 書き方ごとの事例表 (`testing/imageNotationCases.ts`) で、`parseMarkdown` と同じ結果になることを検査する。
 *
 * 読むものは次のとおりである。
 *
 * - インラインの画像 (`![alt](dest "title")`)。山括弧、エスケープ、文字参照、対になる丸括弧、title を含む。
 * - 参照形式の画像 (`![alt][label]`、`![label][]`、`![label]`) と、参照の定義 (`[label]: dest "title"`)。
 * - 引用 (`>`) とリストの中の画像と定義。
 *
 * 読み飛ばすものは、フェンスのコードブロック、インデントのコードブロック、インラインコード、HTML のブロックとコメントである。
 *
 * 次の書き方では、`parseMarkdown` と結果が違いうる (近似)。
 *
 * - 書き方が複数の行にまたがるもの (リンク先の後の行の title、複数行の参照の定義のラベルや title)。
 * - リストの中のインデントのコードブロック。リストの中の行は、字下げを問わず本文として読む。
 * - リストの細かい規則 (1 行に重なる記号、記号の後の 5 文字以上の空白、引用とリストの入れ子の終わり、GFM の脚注の続きの段落)。
 * - リストの項目の中で開いたフェンスと HTML のブロックを、項目が終わっても閉じない書き方。
 * - 引用の中の段落の後の、引用の記号の無い `===` の行 (段落の続きにならず、段落を閉じる)。
 * - 表のセルの区切り (`|`) をまたぐ書き方、インラインの HTML のタグや自動リンク (`<https://...>`) の中の書き方。
 * - 画像でないリンクのリンク先の中の書き方、エスケープした長さ 2 以上のバッククォートの並び。
 * - 画像の title やリンク先の中の、閉じない `<!--` やバッククォート (同じ段落の後の画像を見落とす)。
 * - 丸括弧の title の中の `(`、サロゲートを指す数値の文字参照。
 * - 名前付きの文字参照のうち、`&amp;` `&lt;` `&gt;` `&quot;` `&apos;` `&nbsp;` 以外のもの (デコードしない)。
 * - 括弧の対応の細かい規則 (リンクの中のリンクなど)。
 *
 * 処理の時間は、本文の長さにおおむね比例する。括弧の対応とコードの区切りは、事前の 1 回の走査で求める。
 *
 * @module
 */

import {
  isExternalUrl,
  isHostedAssetUrl,
  normalizeRelativePath,
} from './path.ts';
import type { ImageDestinationRef, SourceRange } from './types.ts';

/** 走査の結果。 */
export interface ImageScanResult {
  /** 照合の対象になる画像の参照 (`parseMarkdown` の `imageRefs` に相当する)。 */
  imageRefs: ImageDestinationRef[];
  /** 公開済みの画像の配信パス (`/api/assets/...`) の参照。前後の空白を除き、重複を除く。 */
  hostedAssetUrls: string[];
  /**
   * 公開済みの画像の配信パスの参照 (リンク先の範囲つき。重複を除かない)。
   * `cleanPath` は前後の空白を除いた配信パスで、`parseMarkdown` の `hostedAssetRefs` と同じ値になる。
   */
  hostedAssetRefs: ImageDestinationRef[];
}

/** 原文の 1 行のうち、本文として読む範囲。 */
interface LinePiece {
  start: number;
  end: number;
}

/** 参照の定義。 */
interface LinkDefinition {
  /** リンク先 (エスケープと文字参照を解いた値)。 */
  url: string;
  /** リンク先の原文での範囲 (山括弧を含む)。 */
  range: SourceRange;
}

/** 開いているフェンスのコードブロック。 */
interface OpenFence {
  char: string;
  length: number;
  /** フェンスを開いた行の引用の深さ。 */
  quoteDepth: number;
  /** 閉じるフェンスの開始の列の上限 (開いた行の、入れ物の中身の開始の列 + 3)。 */
  maxCloseColumn: number;
}

/** 開いている HTML のブロック。`end` が `null` の場合は空行で終わる。 */
interface OpenHtmlBlock {
  end: RegExp | null;
  /** ブロックを開いた行の引用の深さ。 */
  quoteDepth: number;
}

/** 引用の記号 (`>`)。後の空白とタブは `stripBlockquotes` が扱う。 */
const BLOCKQUOTE_MARKER = /^ {0,3}>/;

/** 見出しの下線 (`===`、`---`)。 */
const SETEXT_UNDERLINE = /^ {0,3}(?:=+|-+)[ \t]*$/;

/** 区切りの線 (`---`、`***`、`___`)。 */
const THEMATIC_BREAK = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;

/** リストの項目の記号と、その後の空白。 */
const LIST_MARKER = /^ {0,3}(?:[-+*]|\d{1,9}[.)])(?:[ \t]+|$)/;

/** フェンスの開始。 */
const FENCE_OPEN = /^(`{3,}|~{3,})(.*)$/;

/** ATX の見出し。 */
const ATX_HEADING = /^#{1,6}(?:[ \t]|$)/;

/** 終わりの印で閉じる HTML のブロック (CommonMark の種類 1 から 5)。 */
const HTML_BLOCKS_WITH_END: ReadonlyArray<{ start: RegExp; end: RegExp }> = [
  {
    start: /^<(?:script|pre|style|textarea)(?:[\s>]|$)/i,
    end: /<\/(?:script|pre|style|textarea)>/i,
  },
  { start: /^<!--/, end: /-->/ },
  { start: /^<\?/, end: /\?>/ },
  { start: /^<![A-Za-z]/, end: />/ },
  { start: /^<!\[CDATA\[/, end: /\]\]>/ },
];

/** 空行で閉じる HTML のブロックのうち、段落を中断できるもの (CommonMark の種類 6)。 */
const HTML_BLOCK_TAG =
  /^<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:[\s/>]|$)/i;

/** 空行で閉じる HTML のブロックのうち、1 つのタグだけの行 (CommonMark の種類 7)。段落は中断しない。 */
const HTML_SINGLE_TAG_LINE =
  /^(?:<[A-Za-z][A-Za-z0-9-]*(?:\s+[A-Za-z_:][\w.:-]*(?:\s*=\s*(?:[^\s"'=<>`]+|'[^']*'|"[^"]*"))?)*\s*\/?>|<\/[A-Za-z][A-Za-z0-9-]*\s*>)\s*$/;

/** 次の行に書いた参照の定義の title (1 行で閉じるもの)。 */
const DEFINITION_TITLE_LINE =
  /^[ \t]*(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\((?:[^()\\]|\\.)*\))[ \t]*$/;

/** バックスラッシュでエスケープできる ASCII の記号。 */
const ASCII_PUNCTUATION = /[!-/:-@[-`{-~]/;

/** リンク先のエスケープと文字参照。 */
const DESTINATION_ESCAPE =
  /\\([!-/:-@[-`{-~])|&(#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});/g;

/** デコードする名前付きの文字参照。 */
const NAMED_CHARACTER_REFERENCES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
};

/** 丸括弧の入れ子の上限 (micromark と同じ)。 */
const MAX_PAREN_DEPTH = 32;

/** 参照のラベルの長さの上限。 */
const MAX_LABEL_LENGTH = 999;

/**
 * Markdown の本文から画像の参照を探す。
 *
 * @param content - Markdown の本文。
 * @returns 照合の対象になる画像の参照と、公開済みの画像の配信パス (重複を除く)、範囲つきの配信パスの参照 (重複を除かない)。
 */
export function scanImageReferences(content: string): ImageScanResult {
  const { segments, definitions } = scanBlocks(content);

  const imageRefs: ImageDestinationRef[] = [];
  const hostedAssetUrls = new Set<string>();
  const hostedAssetRefs: ImageDestinationRef[] = [];

  /** 画像のリンク先を、照合の対象か配信パスとして記録する。 */
  const addImage = (url: string, range: SourceRange): void => {
    if (isExternalUrl(url)) {
      return;
    }
    if (isHostedAssetUrl(url)) {
      hostedAssetUrls.add(url.trim());
      hostedAssetRefs.push({
        rawUrl: url,
        cleanPath: url.trim(),
        queryParams: '',
        destinationRange: range,
      });
      return;
    }
    const { cleanPath, queryParams } = normalizeRelativePath(url);
    if (cleanPath) {
      imageRefs.push({
        rawUrl: url,
        cleanPath,
        queryParams,
        destinationRange: range,
      });
    }
  };

  for (const segment of segments) {
    scanInline(content, segment, definitions, addImage);
  }

  return {
    imageRefs,
    hostedAssetUrls: Array.from(hostedAssetUrls),
    hostedAssetRefs,
  };
}

/**
 * 行の単位で本文を読み、インラインの要素を読む範囲 (段落と見出し) と参照の定義を集める。
 *
 * @param content - Markdown の本文。
 * @returns 段落と見出しごとの範囲と、正規化したラベルから引く参照の定義 (先の定義を優先する)。
 */
function scanBlocks(content: string): {
  segments: LinePiece[][];
  definitions: Map<string, LinkDefinition>;
} {
  const lines = splitLines(content);
  const segments: LinePiece[][] = [];
  const definitions = new Map<string, LinkDefinition>();

  let paragraph: LinePiece[] | null = null;
  /** 段落を開いた行の引用の深さ。 */
  let paragraphQuoteDepth = 0;
  let fence: OpenFence | null = null;
  let htmlBlock: OpenHtmlBlock | null = null;
  let inList = false;
  /** リストの項目を開いた行の引用の深さ。 */
  let listQuoteDepth = 0;
  /**
   * 引用の深さごとの、最上位の項目の中身が始まる列 (引用の記号の後から数える)。
   * これ以上字下げした記号の項目は入れ子である。リストの外で始まる項目で作り直す。
   * 外側の項目の中身の列より浅い位置で始まる引用の行では、その深さ以上の値を捨てる (`discardOuterListWidths`)。
   */
  const topItemContentWidths = new Map<number, number>();
  /** 直前の行が、どの項目の中にも入れ子にならない、中身の無いリストの項目 (`- ` だけの行) であるか。 */
  let previousEmptyListItem = false;
  /** 直前の行が、参照の定義であるか。定義は段落の一部のため、続く字下げした行はコードにならない。 */
  let previousDefinition = false;
  /** 直前の参照の定義の行の引用の深さ。 */
  let definitionQuoteDepth = 0;

  const closeParagraph = (): void => {
    if (paragraph) {
      segments.push(paragraph);
      paragraph = null;
    }
  };

  for (let index = 0; index < lines.length; index += 1) {
    const { start: lineStart, end: lineEnd } = lines[index]!;

    if (fence) {
      // フェンスの中の行は、フェンスを開いた深さまでの引用の記号だけを取り除く。
      // それより深い `>` は、コードの中の文字である。
      const fenceQuote = stripBlockquotes(
        content,
        lineStart,
        lineEnd,
        fence.quoteDepth,
      );
      if (fenceQuote.depth < fence.quoteDepth) {
        fence = null;
      } else {
        if (isFenceClose(content, fenceQuote, lineEnd, fence)) {
          fence = null;
        }
        continue;
      }
    }

    const quote = stripBlockquotes(content, lineStart, lineEnd);
    const { position: afterQuote, depth: quoteDepth } = quote;

    const afterQuoteText = content.slice(afterQuote, lineEnd);
    const isBlank = /^[ \t]*$/.test(afterQuoteText);

    if (htmlBlock) {
      // HTML のブロックの中の行は、ブロックを開いた深さまでの引用の記号だけを取り除いて読む。
      const htmlQuote = stripBlockquotes(
        content,
        lineStart,
        lineEnd,
        htmlBlock.quoteDepth,
      );
      if (htmlQuote.depth < htmlBlock.quoteDepth) {
        // 引用が終わると、その中の HTML のブロックも終わる。この行は通常の行として読む。
        htmlBlock = null;
      } else {
        const htmlText = content.slice(htmlQuote.position, lineEnd);
        if (htmlBlock.end === null) {
          if (/^[ \t]*$/.test(htmlText)) {
            htmlBlock = null;
          }
        } else if (htmlBlock.end.test(htmlText)) {
          htmlBlock = null;
        }
        continue;
      }
    }

    if (isBlank) {
      closeParagraph();
      // 最上位の中身の無い項目に空行が続くと、リストは終わる。
      // 入れ子の項目の場合は、外側の項目が続くため終えない。
      if (previousEmptyListItem) {
        inList = false;
      }
      previousEmptyListItem = false;
      previousDefinition = false;
      continue;
    }
    // 定義の後に始まる新しい引用は別の入れ物のため、段落の続きにならない。
    const followsDefinition =
      previousDefinition && quoteDepth <= definitionQuoteDepth;
    previousDefinition = false;
    previousEmptyListItem = false;

    // 外側の項目の中身の列より浅い位置で始まる引用は、その項目の外にある。その深さ以上の値を捨てる。
    if (quoteDepth > 0 && topItemContentWidths.size > 0) {
      discardOuterListWidths(
        content,
        lineStart,
        quoteDepth,
        topItemContentWidths,
      );
    }

    // 新しい引用は段落を中断する。浅い行は、段落の続き (遅延継続行) として読む。
    if (paragraph && quoteDepth > paragraphQuoteDepth) {
      closeParagraph();
    }

    /** 段落の続き (遅延継続行) になりうる行であるか。 */
    const lazyContinuation =
      paragraph !== null && !interruptsParagraph(afterQuoteText);
    const markerMatch = THEMATIC_BREAK.test(afterQuoteText)
      ? null
      : LIST_MARKER.exec(afterQuoteText);
    // 中身のある箇条書きと `1.` で始まる番号付きの項目だけが、段落を中断できる。
    const markerInterrupts =
      markerMatch !== null &&
      markerMatch[0].length < afterQuoteText.length &&
      /^ {0,3}(?:[-+*]|1[.)])/.test(markerMatch[0]);
    // 段落の引用より浅い行では、リストの記号は番号を問わず段落を中断する (遅延継続行になるのは、リストの記号の無い行だけである)。
    const leavesParagraphQuote =
      paragraph !== null && quoteDepth < paragraphQuoteDepth;
    // リストの外の、同じ入れ物の中の段落では、段落を中断できない記号 (`2.` など) を段落の続きとして読む。
    const listMarker =
      markerMatch &&
      (inList || !paragraph || markerInterrupts || leavesParagraphQuote)
        ? markerMatch
        : null;

    // 項目の記号でも、字下げした行でも、段落の続きでもない行は、リストを終える。
    // 字下げは、項目を開いた深さまでの引用の記号を取り除いて測る。
    if (inList && !listMarker && !lazyContinuation) {
      const listQuote =
        quoteDepth === listQuoteDepth
          ? quote
          : stripBlockquotes(content, lineStart, lineEnd, listQuoteDepth);
      if (
        listQuote.depth < listQuoteDepth ||
        !/^[ \t]/.test(content.slice(listQuote.position, lineEnd))
      ) {
        inList = false;
      }
    }

    if (
      THEMATIC_BREAK.test(afterQuoteText) ||
      (paragraph && SETEXT_UNDERLINE.test(afterQuoteText))
    ) {
      closeParagraph();
      continue;
    }

    let contentStart = afterQuote;
    /** 入れ物 (引用とリストの項目) の中身が始まる列。 */
    let baseColumn = quote.column + quote.consumedTabColumns;
    if (listMarker) {
      if (!inList) {
        topItemContentWidths.clear();
      }
      // 深い引用の中のリストの値は、その引用を抜けた行では使わない。
      for (const depth of topItemContentWidths.keys()) {
        if (depth > quoteDepth) {
          topItemContentWidths.delete(depth);
        }
      }
      const markerIndent = /^ */.exec(listMarker[0])![0].length;
      const topWidth = topItemContentWidths.get(quoteDepth);
      const nested = topWidth !== undefined && markerIndent >= topWidth;
      if (!nested) {
        topItemContentWidths.set(
          quoteDepth,
          listItemContentColumn(
            listMarker[0],
            listMarker[0].length === afterQuoteText.length,
            quote.column,
          ) - quote.column,
        );
      }
      inList = true;
      listQuoteDepth = quoteDepth;
      previousEmptyListItem =
        listMarker[0].length === afterQuoteText.length && !nested;
      if (markerInterrupts || leavesParagraphQuote) {
        closeParagraph();
      }
      contentStart += listMarker[0].length;
      baseColumn = advanceColumn(listMarker[0], quote.column);
    } else if (inList && /^[ \t]/.test(afterQuoteText)) {
      const leading = /^[ \t]*/.exec(afterQuoteText)![0];
      contentStart += leading.length;
      baseColumn = advanceColumn(leading, quote.column);
    }

    const lineText = content.slice(contentStart, lineEnd);
    const indentText = /^[ \t]*/.exec(lineText)![0];
    const contentColumn =
      contentStart === afterQuote ? quote.column : baseColumn;
    const indent = advanceColumn(indentText, contentColumn) - baseColumn;
    if (
      !listMarker &&
      !inList &&
      !paragraph &&
      !followsDefinition &&
      indent >= 4
    ) {
      // インデントのコードブロック。
      continue;
    }

    const textStart =
      indent < 4 ? contentStart + indentText.length : contentStart;
    const text = content.slice(textStart, lineEnd);

    const fenceOpen = FENCE_OPEN.exec(text);
    if (
      fenceOpen &&
      !(fenceOpen[1]![0] === '`' && fenceOpen[2]!.includes('`'))
    ) {
      closeParagraph();
      fence = {
        char: fenceOpen[1]![0]!,
        length: fenceOpen[1]!.length,
        quoteDepth,
        maxCloseColumn: baseColumn + 3,
      };
      continue;
    }

    const htmlWithEnd = HTML_BLOCKS_WITH_END.find(({ start }) =>
      start.test(text),
    );
    if (htmlWithEnd) {
      closeParagraph();
      if (!htmlWithEnd.end.test(text)) {
        htmlBlock = { end: htmlWithEnd.end, quoteDepth };
      }
      continue;
    }
    if (
      HTML_BLOCK_TAG.test(text) ||
      (!paragraph && HTML_SINGLE_TAG_LINE.test(text))
    ) {
      closeParagraph();
      htmlBlock = { end: null, quoteDepth };
      continue;
    }

    if (ATX_HEADING.test(text)) {
      closeParagraph();
      segments.push([{ start: textStart, end: lineEnd }]);
      continue;
    }

    if (!paragraph && text.startsWith('[')) {
      const definition = parseDefinition(
        content,
        textStart,
        lineEnd,
        lines[index + 1],
      );
      if (definition) {
        if (!definitions.has(definition.label)) {
          definitions.set(definition.label, {
            url: definition.url,
            range: definition.range,
          });
        }
        index += definition.extraLines;
        previousDefinition = true;
        definitionQuoteDepth = quoteDepth;
        continue;
      }
    }

    if (!paragraph) {
      paragraph = [];
      paragraphQuoteDepth = quoteDepth;
    }
    paragraph.push({ start: contentStart, end: lineEnd });
  }

  closeParagraph();
  return { segments, definitions };
}

/**
 * 行の引用の記号を 1 回の走査で読み、項目の中身の列より浅い位置で始まる引用があれば、その深さ以上の幅を捨てる。
 * 引用の記号の前の空白は、`LIST_MARKER` の記号の前の空白と同じく、前の記号と後の空白 1 つの後から数える。
 *
 * @param content - Markdown の本文。
 * @param lineStart - 行の開始位置。
 * @param quoteDepth - 行の引用の深さ。
 * @param widths - 引用の深さごとの、最上位の項目の中身が始まる列。
 */
function discardOuterListWidths(
  content: string,
  lineStart: number,
  quoteDepth: number,
  widths: Map<number, number>,
): void {
  let position = lineStart;
  for (let depth = 0; depth < quoteDepth; depth += 1) {
    let indent = 0;
    while (content[position] === ' ') {
      position += 1;
      indent += 1;
    }
    const width = widths.get(depth);
    if (width !== undefined && indent < width) {
      for (const key of widths.keys()) {
        if (key >= depth) {
          widths.delete(key);
        }
      }
      return;
    }
    // 引用の記号と、その後の空白 1 つを読み飛ばす。
    position += 1;
    if (content[position] === ' ') {
      position += 1;
    }
  }
}

/**
 * リストの項目の中身が始まる列を、CommonMark の規則で求める。
 * 記号の後の空白が無い場合、5 列以上の場合、項目に中身が無い場合は、記号の 1 列後とする。
 *
 * @param markerText - 記号の前の空白、記号、記号の後の空白 (`LIST_MARKER` の一致)。
 * @param isEmpty - 項目に中身が無い (記号の後が空白だけの) 場合は true。
 * @param column - 記号の前の空白が始まる列。
 * @returns 中身が始まる列。
 */
function listItemContentColumn(
  markerText: string,
  isEmpty: boolean,
  column: number,
): number {
  const markerEnd = markerText.trimEnd().length;
  const markerColumn = advanceColumn(markerText.slice(0, markerEnd), column);
  const spacing =
    advanceColumn(markerText.slice(markerEnd), markerColumn) - markerColumn;
  return spacing === 0 || spacing >= 5 || isEmpty
    ? markerColumn + 1
    : markerColumn + spacing;
}

/**
 * 段落を中断する行 (区切りの線、ATX の見出し、フェンス、HTML のブロックの開始) であるかを判定する。
 * 引用とリストの項目による中断は、呼び出し側で判定する。
 *
 * @param text - 引用の記号を取り除いた行。
 * @returns 段落を中断する場合は true。
 */
function interruptsParagraph(text: string): boolean {
  if (THEMATIC_BREAK.test(text)) {
    return true;
  }
  const trimmed = text.replace(/^ {0,3}/, '');
  return (
    ATX_HEADING.test(trimmed) ||
    FENCE_OPEN.test(trimmed) ||
    HTML_BLOCK_TAG.test(trimmed) ||
    HTML_BLOCKS_WITH_END.some(({ start }) => start.test(trimmed))
  );
}

/**
 * 本文を行に分ける。改行 (`\r\n`、`\r`、`\n`) は範囲に含めない。先頭の BOM は読み飛ばす。
 *
 * @param content - Markdown の本文。
 * @returns 行の範囲の一覧。
 */
function splitLines(content: string): LinePiece[] {
  const lines: LinePiece[] = [];
  let start = content.charCodeAt(0) === 0xfeff ? 1 : 0;
  const lineBreak = /\r\n|\r|\n/g;
  lineBreak.lastIndex = start;
  let match: RegExpExecArray | null;
  while ((match = lineBreak.exec(content)) !== null) {
    lines.push({ start, end: match.index });
    start = match.index + match[0].length;
  }
  if (start < content.length) {
    lines.push({ start, end: content.length });
  }
  return lines;
}

/** 行の先頭の引用の記号を取り除いた結果。 */
interface QuoteStripResult {
  /** 記号の後の位置。 */
  position: number;
  /** 取り除いた記号の数 (引用の深さ)。 */
  depth: number;
  /** `position` の列 (タブを 4 の倍数の列まで進めて数える)。 */
  column: number;
  /** 記号の後の空白 1 つとして、`position` のタブから使った列の数 (0 か 1)。 */
  consumedTabColumns: number;
}

/**
 * 行の先頭の引用の記号を取り除く。
 *
 * 記号の後の空白 1 つも取り除く。それがタブの場合は、タブの 1 列分だけを記号の一部とみなす (CommonMark と同じ)。
 *
 * @param content - Markdown の本文。
 * @param start - 行の開始位置。
 * @param end - 行の終わりの位置。
 * @param maxDepth - 取り除く記号の数の上限。
 * @returns 記号の後の位置、引用の深さ、列。
 */
function stripBlockquotes(
  content: string,
  start: number,
  end: number,
  maxDepth = Number.POSITIVE_INFINITY,
): QuoteStripResult {
  let position = start;
  let column = 0;
  let depth = 0;
  let consumedTabColumns = 0;
  while (depth < maxDepth) {
    const marker = BLOCKQUOTE_MARKER.exec(content.slice(position, end));
    if (!marker) {
      break;
    }
    position += marker[0].length;
    column += marker[0].length - consumedTabColumns;
    consumedTabColumns = 0;
    depth += 1;
    if (content[position] === ' ') {
      position += 1;
      column += 1;
    } else if (content[position] === '\t') {
      consumedTabColumns = 1;
    }
  }
  return { position, depth, column, consumedTabColumns };
}

/** 文字列を `column` の列から書いた後の列を求める (タブは次の 4 の倍数の列まで進める)。 */
function advanceColumn(text: string, column: number): number {
  for (const char of text) {
    column = char === '\t' ? column + 4 - (column % 4) : column + 1;
  }
  return column;
}

/**
 * フェンスを閉じる行かを判定する。
 *
 * @param content - Markdown の本文。
 * @param quote - 行の、フェンスを開いた深さまでの引用の記号を取り除いた結果。
 * @param end - 行の終わりの位置。
 * @param fence - 開いているフェンス。
 * @returns 閉じる行の場合は true。
 */
function isFenceClose(
  content: string,
  quote: QuoteStripResult,
  end: number,
  fence: OpenFence,
): boolean {
  const text = content.slice(quote.position, end);
  const close = /^([ \t]*)(`+|~+)[ \t]*$/.exec(text);
  return (
    close !== null &&
    advanceColumn(close[1]!, quote.column) <= fence.maxCloseColumn &&
    close[2]![0] === fence.char &&
    close[2]!.length >= fence.length
  );
}

/** ラベルを照合の形にする (空白をまとめ、大文字と小文字を区別しない)。 */
function normalizeLabel(label: string): string {
  return label
    .replace(/[\t\n\r ]+/g, ' ')
    .trim()
    .toLowerCase()
    .toUpperCase();
}

/** リンク先のエスケープと文字参照を解く。 */
function decodeDestination(raw: string): string {
  return raw.replace(
    DESTINATION_ESCAPE,
    (match, escaped: string | undefined, reference: string | undefined) => {
      if (escaped !== undefined) {
        return escaped;
      }
      if (reference!.startsWith('#')) {
        const codePoint =
          reference![1] === 'x' || reference![1] === 'X'
            ? Number.parseInt(reference!.slice(2), 16)
            : Number.parseInt(reference!.slice(1), 10);
        return codePoint > 0 && codePoint <= 0x10ffff
          ? String.fromCodePoint(codePoint)
          : '�';
      }
      return NAMED_CHARACTER_REFERENCES[reference!] ?? match;
    },
  );
}

/**
 * 参照の定義を読む。リンク先が次の行にある場合と、title が次の行にある場合は、次の行も読む。
 *
 * @param content - Markdown の本文。
 * @param start - 行の本文の開始位置 (`[` の位置)。
 * @param end - 行の終わりの位置。
 * @param nextLine - 次の行の範囲。
 * @returns 定義と、読んだ次の行の数。定義でない場合は `null`。
 */
function parseDefinition(
  content: string,
  start: number,
  end: number,
  nextLine: LinePiece | undefined,
): {
  label: string;
  url: string;
  range: SourceRange;
  extraLines: number;
} | null {
  let position = start + 1;
  while (position < end) {
    const char = content[position];
    if (char === '\\' && position + 1 < end) {
      position += 2;
      continue;
    }
    if (char === '[') {
      return null;
    }
    if (char === ']') {
      break;
    }
    position += 1;
  }
  const rawLabel = content.slice(start + 1, position);
  if (
    position >= end ||
    content[position + 1] !== ':' ||
    rawLabel.trim() === '' ||
    rawLabel.length > MAX_LABEL_LENGTH ||
    rawLabel.startsWith('^')
  ) {
    return null;
  }

  let lineEnd = end;
  let extraLines = 0;
  position = skipSpaces(content, position + 2, lineEnd);
  if (position === lineEnd) {
    if (!nextLine) {
      return null;
    }
    const next = stripBlockquotes(content, nextLine.start, nextLine.end);
    position = skipSpaces(content, next.position, nextLine.end);
    lineEnd = nextLine.end;
    extraLines = 1;
    if (position === lineEnd) {
      return null;
    }
  }

  const destination = readDestination(content, position, lineEnd, false);
  if (!destination) {
    return null;
  }

  const afterDestination = skipSpaces(content, destination.end, lineEnd);
  if (afterDestination === lineEnd) {
    // 行の残りが空の場合は、title が次の行にあれば読む。
    const titleLine = extraLines === 0 ? nextLine : undefined;
    if (titleLine) {
      const next = stripBlockquotes(content, titleLine.start, titleLine.end);
      if (
        DEFINITION_TITLE_LINE.test(content.slice(next.position, titleLine.end))
      ) {
        extraLines += 1;
      }
    }
  } else {
    if (afterDestination === destination.end) {
      return null;
    }
    const titleEnd = readTitle(content, afterDestination, lineEnd);
    if (
      titleEnd === null ||
      skipSpaces(content, titleEnd, lineEnd) !== lineEnd
    ) {
      return null;
    }
  }

  return {
    label: normalizeLabel(rawLabel),
    url: decodeDestination(destination.raw),
    range: { start: destination.start, end: destination.end },
    extraLines,
  };
}

/** 空白とタブを読み飛ばす。 */
function skipSpaces(content: string, position: number, end: number): number {
  while (
    position < end &&
    (content[position] === ' ' || content[position] === '\t')
  ) {
    position += 1;
  }
  return position;
}

/**
 * リンク先を読む。
 *
 * @param text - 読む文字列。
 * @param start - リンク先の開始位置。
 * @param end - 読む範囲の終わり。
 * @param stopAtParen - 対にならない `)` でリンク先を終えるか (インラインの画像)。
 * @returns リンク先の範囲 (山括弧を含む) と、山括弧を除いた原文。リンク先でない場合は `null`。
 */
function readDestination(
  text: string,
  start: number,
  end: number,
  stopAtParen: boolean,
): { start: number; end: number; raw: string } | null {
  if (text[start] === '<') {
    let position = start + 1;
    while (position < end) {
      const char = text[position];
      if (char === '\\' && position + 1 < end) {
        position += 2;
        continue;
      }
      if (char === '\n' || char === '<') {
        return null;
      }
      if (char === '>') {
        return {
          start,
          end: position + 1,
          raw: text.slice(start + 1, position),
        };
      }
      position += 1;
    }
    return null;
  }

  let position = start;
  let depth = 0;
  while (position < end) {
    const char = text[position]!;
    if (
      char === '\\' &&
      position + 1 < end &&
      ASCII_PUNCTUATION.test(text[position + 1]!)
    ) {
      position += 2;
      continue;
    }
    if (char <= ' ' || char === '\u007f') {
      break;
    }
    if (char === '(') {
      depth += 1;
      if (depth > MAX_PAREN_DEPTH) {
        return null;
      }
    } else if (char === ')') {
      if (depth === 0) {
        if (stopAtParen) {
          break;
        }
        return null;
      }
      depth -= 1;
    }
    position += 1;
  }
  if (position === start || depth !== 0) {
    return null;
  }
  return { start, end: position, raw: text.slice(start, position) };
}

/**
 * title (`"..."`、`'...'`、`(...)`) を読む。
 *
 * @returns title の直後の位置。title でない場合は `null`。
 */
function readTitle(text: string, start: number, end: number): number | null {
  const open = text[start];
  const close = open === '(' ? ')' : open;
  if (open !== '"' && open !== "'" && open !== '(') {
    return null;
  }
  let position = start + 1;
  while (position < end) {
    const char = text[position];
    if (char === '\\' && position + 1 < end) {
      position += 2;
      continue;
    }
    if (char === close) {
      return position + 1;
    }
    if (open === '(' && char === '(') {
      return null;
    }
    position += 1;
  }
  return null;
}

/** 改行を 1 つまで含む空白を読み飛ばす。 */
function skipWhitespaceWithLineBreak(text: string, position: number): number {
  position = skipSpaces(text, position, text.length);
  if (text[position] === '\n') {
    position = skipSpaces(text, position + 1, text.length);
  }
  return position;
}

/**
 * 段落や見出しの中のインラインの画像を探す。
 *
 * 行をつないだ文字列の上で、コードの区切りと括弧の対応を先に求めてから、`![` を読む。
 *
 * @param content - Markdown の本文。
 * @param pieces - 段落や見出しの、行ごとの範囲。
 * @param definitions - 参照の定義。
 * @param addImage - 見つけた画像を記録する関数。
 */
function scanInline(
  content: string,
  pieces: LinePiece[],
  definitions: Map<string, LinkDefinition>,
  addImage: (url: string, range: SourceRange) => void,
): void {
  const offsets: number[] = [];
  let joinedLength = 0;
  const parts: string[] = [];
  for (const piece of pieces) {
    offsets.push(joinedLength);
    parts.push(content.slice(piece.start, piece.end));
    joinedLength += piece.end - piece.start + 1;
  }
  const text = parts.join('\n');
  if (!text.includes('![')) {
    return;
  }

  /** つないだ文字列の位置を、原文の位置に戻す。 */
  const toSourceOffset = (position: number): number => {
    let low = 0;
    let high = offsets.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (offsets[middle]! <= position) {
        low = middle;
      } else {
        high = middle - 1;
      }
    }
    return pieces[low]!.start + (position - offsets[low]!);
  };

  const codeSpanEnds = findCodeSpans(text);
  const commentEnds = new Map<number, number>();
  /** 前回の `-->` の検索の開始位置と結果 (検索の開始位置より後で最初の `-->`)。 */
  let commentSearchFrom = -1;
  let commentSearchResult = -1;
  /** `<!--` で始まるコメントの終わりを求める。閉じない場合は -1。 */
  const findCommentEnd = (position: number): number => {
    const from = position + 4;
    // `<!-->` と `<!--->` は、それだけで閉じたコメントである。
    if (text.startsWith('>', from)) {
      return from + 1;
    }
    if (text.startsWith('->', from)) {
      return from + 2;
    }
    // 前回の結果は、前回の開始位置から今回の開始位置までに `-->` が無い場合に限り使える。
    const reusable =
      commentSearchFrom !== -1 &&
      from >= commentSearchFrom &&
      (commentSearchResult === -1 || commentSearchResult >= from);
    if (!reusable) {
      commentSearchFrom = from;
      commentSearchResult = text.indexOf('-->', from);
    }
    return commentSearchResult === -1 ? -1 : commentSearchResult + 3;
  };

  // 括弧の対応を求める。コード、エスケープ、HTML のコメントの中は数えない。
  const bracketMatches = new Map<number, number>();
  const openBrackets: number[] = [];
  for (let position = 0; position < text.length;) {
    const skipped = skipInert(
      text,
      position,
      codeSpanEnds,
      commentEnds,
      findCommentEnd,
    );
    if (skipped !== position) {
      position = skipped;
      continue;
    }
    const char = text[position];
    if (char === '[') {
      openBrackets.push(position);
    } else if (char === ']') {
      const open = openBrackets.pop();
      if (open !== undefined) {
        bracketMatches.set(open, position);
      }
    }
    position += 1;
  }

  /** 定義を引いて、参照形式の画像を記録する。 */
  const addReference = (label: string): boolean => {
    if (definitions.size === 0 || label.length > MAX_LABEL_LENGTH) {
      return false;
    }
    const definition = definitions.get(normalizeLabel(label));
    if (!definition) {
      return false;
    }
    addImage(definition.url, definition.range);
    return true;
  };

  for (let position = 0; position < text.length;) {
    const skipped = skipInert(
      text,
      position,
      codeSpanEnds,
      commentEnds,
      findCommentEnd,
    );
    if (skipped !== position) {
      position = skipped;
      continue;
    }
    if (text[position] !== '!' || text[position + 1] !== '[') {
      position += 1;
      continue;
    }

    const labelClose = bracketMatches.get(position + 1);
    if (labelClose === undefined) {
      position += 1;
      continue;
    }
    const alt = text.slice(position + 2, labelClose);
    const next = labelClose + 1;

    if (text[next] === '(') {
      const inline = readInlineResource(text, next + 1);
      if (inline) {
        if (inline.destination) {
          const { start, end, raw } = inline.destination;
          addImage(decodeDestination(raw), {
            start: toSourceOffset(start),
            end: toSourceOffset(end - 1) + 1,
          });
        }
        position = inline.end;
        continue;
      }
    } else if (text[next] === '[') {
      const referenceClose = bracketMatches.get(next);
      if (referenceClose !== undefined) {
        const label = text.slice(next + 1, referenceClose);
        if (!label.includes('[') && addReference(label === '' ? alt : label)) {
          position = referenceClose + 1;
          continue;
        }
      }
      // `]` の直後が `[` の場合は、完全参照と省略形の参照だけを試す (micromark と同じ)。
      // ラベルが未定義でも、alt のショートカット参照には戻らない。
      position += 1;
      continue;
    }

    if (addReference(alt)) {
      position = next;
      continue;
    }
    position += 1;
  }
}

/**
 * インラインのリンク先と title (`(dest "title")` の `(` の後から) を読む。
 *
 * @returns リンク先 (空の場合は `null`) と、`)` の直後の位置。書き方が成り立たない場合は `null`。
 */
function readInlineResource(
  text: string,
  start: number,
): {
  destination: { start: number; end: number; raw: string } | null;
  end: number;
} | null {
  let position = skipWhitespaceWithLineBreak(text, start);
  if (text[position] === ')') {
    return { destination: null, end: position + 1 };
  }
  const destination = readDestination(text, position, text.length, true);
  if (!destination) {
    return null;
  }
  position = skipWhitespaceWithLineBreak(text, destination.end);
  if (text[position] === ')') {
    return { destination, end: position + 1 };
  }
  if (position === destination.end) {
    return null;
  }
  const titleEnd = readTitle(text, position, text.length);
  if (titleEnd === null) {
    return null;
  }
  position = skipWhitespaceWithLineBreak(text, titleEnd);
  return text[position] === ')' ? { destination, end: position + 1 } : null;
}

/**
 * コード、エスケープ、HTML のコメントを読み飛ばす。
 *
 * @returns 読み飛ばした後の位置。読み飛ばすものが無い場合は `position` のまま。
 */
function skipInert(
  text: string,
  position: number,
  codeSpanEnds: Map<number, number>,
  commentEnds: Map<number, number>,
  findCommentEnd: (position: number) => number,
): number {
  const codeSpanEnd = codeSpanEnds.get(position);
  if (codeSpanEnd !== undefined) {
    return codeSpanEnd;
  }
  const char = text[position];
  if (
    char === '\\' &&
    position + 1 < text.length &&
    ASCII_PUNCTUATION.test(text[position + 1]!)
  ) {
    return position + 2;
  }
  if (char === '<' && text.startsWith('<!--', position)) {
    let end = commentEnds.get(position);
    if (end === undefined) {
      end = findCommentEnd(position);
      commentEnds.set(position, end);
    }
    if (end !== -1) {
      return end;
    }
  }
  return position;
}

/**
 * インラインコードの範囲を求める。
 *
 * 同じ長さのバッククォートの並びで閉じる。エスケープした `` ` `` で始まる並びは開かない。
 *
 * @param text - 段落や見出しの文字列。
 * @returns 開始位置からインラインコードの終わりの位置を引く表。
 */
function findCodeSpans(text: string): Map<number, number> {
  /** バッククォートの並び。 */
  const runs: Array<{ start: number; length: number; canOpen: boolean }> = [];
  for (let position = 0; position < text.length;) {
    if (text[position] !== '`') {
      position += 1;
      continue;
    }
    let end = position;
    while (text[end] === '`') {
      end += 1;
    }
    let backslashes = 0;
    while (text[position - 1 - backslashes] === '\\') {
      backslashes += 1;
    }
    runs.push({
      start: position,
      length: end - position,
      canOpen: backslashes % 2 === 0,
    });
    position = end;
  }

  /** 長さごとの、並びの添字の一覧 (昇順)。 */
  const runsByLength = new Map<number, number[]>();
  runs.forEach((run, index) => {
    const list = runsByLength.get(run.length);
    if (list) {
      list.push(index);
    } else {
      runsByLength.set(run.length, [index]);
    }
  });

  const spans = new Map<number, number>();
  for (let index = 0; index < runs.length;) {
    const run = runs[index]!;
    if (!run.canOpen) {
      index += 1;
      continue;
    }
    const candidates = runsByLength.get(run.length)!;
    const closeIndex = firstGreaterThan(candidates, index);
    if (closeIndex === undefined) {
      index += 1;
      continue;
    }
    const close = runs[closeIndex]!;
    spans.set(run.start, close.start + close.length);
    index = closeIndex + 1;
  }
  return spans;
}

/** 昇順の一覧から、`value` より大きい最初の値を二分探索で求める。 */
function firstGreaterThan(sorted: number[], value: number): number | undefined {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (sorted[middle]! <= value) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return sorted[low];
}
