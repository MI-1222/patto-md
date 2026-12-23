/**
 * 数式 (`$...$`、`$$...$$`) を、Pandoc の `tex_math_dollars` と同じ規則で解析する remark のプラグイン。
 *
 * `remark-math` は、`$` をコードスパンと同じく対にするだけで、`$5 と $10` のような金額の表記も数式にする。
 * 別行立ての `$$` はコードのフェンスと同じく行単位で読むため、開きの行に書いた式は捨てられ、式と同じ行の閉じは閉じにならない。
 * このプラグインは `remark-math` の構文を止め、数式を段落の中の区切りとして、次の規則で読む。
 *
 * - `$` 1 つの数式
 *   - 開きの `$` の直後が空白 (Unicode の空白と改行) でない
 *   - 閉じの `$` の直前が空白、タブ、改行でない
 *   - 閉じの `$` の直後が数字 (`0`〜`9`) でない
 * - `$$` の数式は、空白と数字の条件を持たない。段落の中で閉じる (空行を挟めない)
 * - どちらも、`` \ `` の直後の 1 文字、`{...}` の中、`%` から行末までのコメントの中の `$` は区切りとみなさない (`\text{$x$}` で閉じない)
 * - 数式の原文の前後の空白は除く。末尾の空白が `` \ `` の直後なら、その 1 文字だけ残す (Pandoc の `trimMath`)
 *
 * 条件を満たさない `$` と、閉じていない `$$` は、数式を作らず文字のまま残る。後ろの別の `$` と組み直すことはしない。
 * `$$` の数式が行を占める (前後が行の始まりと終わり) 場合は別行立ての数式にし、段落をその前後で分ける。
 * 行の中に書いた `$$...$$` は、行内の数式にする (Pandoc は別行立てにする)。
 *
 * 出力するトークンは `micromark-extension-math` の行内の数式と同じ種類のため、mdast への変換は `remark-math` の処理を使う。
 * そのため `remark-math` を先に登録して使う。
 *
 * 規則は Pandoc 3.14 の `Text.Pandoc.Parsing.Math` の `mathWith` と `Text.Pandoc.Shared` の `trimMath` に合わせた。
 *
 * @module
 */

import type { Data as UnifiedData, Processor } from 'unified';
import type { Paragraph, Parent, PhrasingContent, Root, Text } from 'mdast';
import type { Element as HastElement } from 'hast';
import { visit } from 'unist-util-visit';

/**
 * micromark の拡張の型。
 * `micromark-util-types` は `apps/web` から直接読めないため、`remark-parse` が `unified` の `Data` に加える型から取り出す。
 */
export type MicromarkExtension = NonNullable<
  UnifiedData['micromarkExtensions']
>[number];

/** micromark の構文 (`Construct`) の型。 */
export type Construct = Exclude<
  NonNullable<NonNullable<MicromarkExtension['text']>[string]>,
  readonly unknown[]
>;

/** micromark の字句解析の関数の型。 */
type Tokenizer = Construct['tokenize'];

/** 字句解析の文脈 (`this`) の型。 */
type TokenizeContext = ThisParameterType<Tokenizer>;

/** トークンを出力する操作の型。 */
type Effects = Parameters<Tokenizer>[0];

/** 字句解析の状態の型。 */
type State = Parameters<Tokenizer>[1];

/** micromark の文字の符号。改行やタブは負の値になる。入力の終わりは `null`。 */
type Code = Parameters<State>[0];

/** micromark のトークンの型。 */
type Token = ReturnType<Effects['enter']>;

/** micromark のトークンの種類の型。 */
type TokenType = Token['type'];

/**
 * `remark-math` (`micromark-extension-math`) と同じトークンの種類。
 * これらの名前は `micromark-extension-math` の型定義が `TokenTypeMap` に加えるが、`apps/web` からはその型定義が見えないため、型を指定して持つ。
 */
const TOKEN_MATH_TEXT = 'mathText' as TokenType;
const TOKEN_MATH_TEXT_SEQUENCE = 'mathTextSequence' as TokenType;
const TOKEN_MATH_TEXT_DATA = 'mathTextData' as TokenType;

/** 止める `remark-math` の構文の名前 (別行立てと行内)。 */
const DISABLED_REMARK_MATH_CONSTRUCTS = ['mathFlow', 'mathText'];

/** `$` の符号。 */
const CODE_DOLLAR = 36;

/** `\` の符号。 */
const CODE_BACKSLASH = 92;

/** `%` の符号。 */
const CODE_PERCENT = 37;

/** `{` の符号。 */
const CODE_LEFT_BRACE = 123;

/** `}` の符号。 */
const CODE_RIGHT_BRACE = 125;

/** 半角の空白の符号。 */
const CODE_SPACE = 32;

/** micromark のタブの符号 (`horizontalTab`)。 */
const CODE_HORIZONTAL_TAB = -2;

/** micromark のタブの後ろを埋める仮想の空白の符号 (`virtualSpace`)。 */
const CODE_VIRTUAL_SPACE = -1;

/** `0` の符号。 */
const CODE_DIGIT_ZERO = 48;

/** `9` の符号。 */
const CODE_DIGIT_NINE = 57;

/** 改行 (CR、LF、CRLF) かどうかを判定する。micromark は改行を `-5`〜`-3` で表す。 */
function isLineEnding(code: Code): boolean {
  return code !== null && code < CODE_HORIZONTAL_TAB;
}

/** 半角の空白かタブかを判定する。Pandoc の `spaceChar` に当たる。 */
function isSpaceOrTab(code: Code): boolean {
  return (
    code === CODE_SPACE ||
    code === CODE_HORIZONTAL_TAB ||
    code === CODE_VIRTUAL_SPACE
  );
}

/** 改行と Unicode の空白 (全角の空白を含む) かどうかを判定する。Pandoc の開きの `$` の直後の判定 (`space`) に当たる。 */
function isUnicodeWhitespace(code: Code): boolean {
  if (code === null) {
    return false;
  }
  return code < 0 || /\s/u.test(String.fromCharCode(code));
}

/** 数字 (`0`〜`9`) かどうかを判定する。 */
function isAsciiDigit(code: Code): boolean {
  return code !== null && code >= CODE_DIGIT_ZERO && code <= CODE_DIGIT_NINE;
}

/**
 * `$` 1 つと `$$` の数式を読む字句解析。
 *
 * 出力するトークンは `mathText`、`mathTextSequence` (開きと閉じの区切り)、`mathTextData` (本文)、`lineEnding` (本文の中の改行) である。
 * 規則を満たさない場合は `nok` を返し、micromark が `$` を文字として扱い直す。
 */
function tokenizePandocMath(
  this: TokenizeContext,
  effects: Effects,
  ok: State,
  nok: State,
): State {
  /** 開きの区切りの `$` の数 (1 か 2)。 */
  let delimiterSize = 0;
  /** 開いている `{` の数。0 より大きい間は `$` で閉じない。 */
  let groupDepth = 0;
  /** 直前に読んだ文字が空白、タブ、改行かどうか。`$` 1 つの数式は、その直後の `$` では閉じられない。 */
  let afterWhitespace = false;
  /** 本文を 1 文字以上読んだかどうか。 */
  let hasContent = false;
  /** `mathTextData` のトークンを開いているかどうか。 */
  let dataOpen = false;
  /** `$$` の閉じの候補として開いたトークン。2 つ目の `$` が続かない場合は本文に改める。 */
  let closingCandidate: Token | undefined;

  return start;

  /** 本文のトークンを開いていなければ開く。 */
  function enterData(): void {
    if (!dataOpen) {
      effects.enter(TOKEN_MATH_TEXT_DATA);
      dataOpen = true;
    }
  }

  /** 本文のトークンを開いていれば閉じる。 */
  function exitData(): void {
    if (dataOpen) {
      effects.exit(TOKEN_MATH_TEXT_DATA);
      dataOpen = false;
    }
  }

  /** 本文の 1 文字を読む。 */
  function consumeData(code: Code): void {
    enterData();
    effects.consume(code);
  }

  /** 本文の中の改行を読む。 */
  function consumeLineEnding(code: Code): void {
    exitData();
    effects.enter('lineEnding');
    effects.consume(code);
    effects.exit('lineEnding');
  }

  /** 開きの区切り。 */
  function start(code: Code): State | undefined {
    effects.enter(TOKEN_MATH_TEXT);
    effects.enter(TOKEN_MATH_TEXT_SEQUENCE);
    return openingSequence(code);
  }

  /** 開きの区切りの `$` を 2 つまで読む。 */
  function openingSequence(code: Code): State | undefined {
    if (code === CODE_DOLLAR && delimiterSize < 2) {
      effects.consume(code);
      delimiterSize += 1;
      return openingSequence;
    }
    effects.exit(TOKEN_MATH_TEXT_SEQUENCE);
    return afterOpening(code);
  }

  /** 開きの区切りの直後。`$` 1 つの数式は、空白から始められない。 */
  function afterOpening(code: Code): State | undefined {
    if (code === null) {
      return nok(code);
    }
    if (delimiterSize === 1 && isUnicodeWhitespace(code)) {
      return nok(code);
    }
    return content(code);
  }

  /** 数式の本文。 */
  function content(code: Code): State | undefined {
    if (code === null) {
      return nok(code);
    }
    if (code === CODE_DOLLAR && groupDepth === 0 && hasContent) {
      exitData();
      if (delimiterSize === 1) {
        if (afterWhitespace) {
          return nok(code);
        }
        effects.enter(TOKEN_MATH_TEXT_SEQUENCE);
        effects.consume(code);
        effects.exit(TOKEN_MATH_TEXT_SEQUENCE);
        return afterSingleClosing;
      }
      closingCandidate = effects.enter(TOKEN_MATH_TEXT_SEQUENCE);
      effects.consume(code);
      return doubleClosingSequence;
    }

    hasContent = true;
    if (isLineEnding(code)) {
      consumeLineEnding(code);
      afterWhitespace = true;
      return content;
    }
    if (isSpaceOrTab(code)) {
      consumeData(code);
      afterWhitespace = true;
      return content;
    }

    afterWhitespace = false;
    if (code === CODE_BACKSLASH) {
      consumeData(code);
      return escaped;
    }
    if (code === CODE_PERCENT) {
      consumeData(code);
      return comment;
    }
    if (code === CODE_LEFT_BRACE) {
      groupDepth += 1;
    } else if (code === CODE_RIGHT_BRACE && groupDepth > 0) {
      groupDepth -= 1;
    }
    consumeData(code);
    return content;
  }

  /** `\` の直後の 1 文字。区切りや括弧として扱わない。 */
  function escaped(code: Code): State | undefined {
    if (code === null) {
      return nok(code);
    }
    if (isLineEnding(code)) {
      consumeLineEnding(code);
    } else {
      consumeData(code);
    }
    return content;
  }

  /** `%` から行末までのコメント。行末の改行までを含め、入力の終わりで切れた場合は数式にしない。 */
  function comment(code: Code): State | undefined {
    if (code === null) {
      return nok(code);
    }
    if (isLineEnding(code)) {
      consumeLineEnding(code);
      return content;
    }
    consumeData(code);
    return comment;
  }

  /** `$` 1 つの数式の閉じの直後。数字が続く場合 (`$5`) は数式にしない。 */
  function afterSingleClosing(code: Code): State | undefined {
    if (isAsciiDigit(code)) {
      return nok(code);
    }
    effects.exit(TOKEN_MATH_TEXT);
    return ok(code);
  }

  /** `$$` の閉じの候補の 1 つ目の `$` の直後。2 つ目が続かなければ、読んだ `$` を本文に改める。 */
  function doubleClosingSequence(code: Code): State | undefined {
    if (code === CODE_DOLLAR) {
      effects.consume(code);
      effects.exit(TOKEN_MATH_TEXT_SEQUENCE);
      return afterDoubleClosing;
    }
    if (closingCandidate) {
      closingCandidate.type = TOKEN_MATH_TEXT_DATA;
    }
    dataOpen = true;
    afterWhitespace = false;
    return content(code);
  }

  /** `$$` の数式の閉じの直後。 */
  function afterDoubleClosing(code: Code): State | undefined {
    effects.exit(TOKEN_MATH_TEXT);
    return ok(code);
  }
}

/**
 * 直前の文字が `$` の位置から始めないための判定。`$$` の 2 文字目から数式を始めない。
 * `\$` のようにエスケープした `$` の直後からは始めてよい。
 */
function previousAllowsPandocMath(this: TokenizeContext, code: Code): boolean {
  return (
    code !== CODE_DOLLAR ||
    this.events[this.events.length - 1]?.[1].type === 'characterEscape'
  );
}

/**
 * Pandoc の規則で `$` 1 つと `$$` の数式を読む micromark の構文。
 *
 * 字句解析の状態の遷移を次の図に示す。区切りは `$` 1 つか 2 つで、括弧内は実装の関数名である。
 *
 * ```mermaid
 * stateDiagram-v2
 *   state "開きの区切り（openingSequence）" as opening
 *   state "開きの直後（afterOpening）" as afterOpening
 *   state "本文（content）" as body
 *   state "エスケープした文字（escaped）" as escaped
 *   state "コメント（comment）" as comment
 *   state "区切り 1 つの閉じの直後（afterSingleClosing）" as single
 *   state "区切り 2 つの閉じの判定（doubleClosingSequence）" as double
 *   state "数式が成立（ok）" as success
 *   state "不成立（nok）" as failure
 *   [*] --> opening
 *   opening --> afterOpening : 区切りを 2 つまで読む
 *   afterOpening --> body : 本文がある
 *   afterOpening --> failure : 入力の終わり、または<br>区切り 1 つで直後が空白
 *   body --> escaped : バックスラッシュ
 *   escaped --> body : 1 文字
 *   body --> comment : パーセント
 *   comment --> body : 改行
 *   body --> single : 区切り 1 つの閉じ
 *   body --> double : 区切り 2 つの閉じの 1 文字目
 *   double --> success : 2 文字目がある
 *   double --> body : 2 文字目が無い
 *   single --> success : 直後が数字でない
 *   single --> failure : 直後が数字
 *   body --> failure : 入力の終わり、または<br>区切り 1 つの閉じの直前が空白
 *   escaped --> failure : 入力の終わり
 *   comment --> failure : 入力の終わり
 * ```
 *
 * 本文の `$` は、`{...}` の外にあり、本文を 1 文字以上読んだ後の場合だけ、閉じの区切りとみなす。
 * 直前の文字が `$` の位置からは、数式を始めない。`\$` のようにエスケープした `$` の直後は除く。
 */
export const pandocMathConstruct: Construct = {
  name: 'pandocMath',
  tokenize: tokenizePandocMath,
  previous: previousAllowsPandocMath,
};

/**
 * 数式の原文の前後の空白 (半角の空白、タブ、改行) を除く。
 * 末尾の空白が `` \ `` の直後にある場合は、`\ ` (空白のコマンド) を崩さないよう `` \ `` の直後の 1 文字を残す。Pandoc の `trimMath` と同じ。
 */
export function trimMath(tex: string): string {
  const withoutLeading = tex.replace(/^[ \t\r\n]+/, '');
  const trailing = /[ \t\r\n]+$/.exec(withoutLeading);
  if (!trailing) {
    return withoutLeading;
  }
  const body = withoutLeading.slice(0, trailing.index);
  return body.endsWith('\\') ? body + trailing[0][0] : body;
}

/** mdast の位置の点。 */
type Point = NonNullable<Paragraph['position']>['start'];

/** mdast の行内の数式 (`remark-math` の `inlineMath`)。 */
interface InlineMathNode {
  type: 'inlineMath';
  value: string;
  position?: PhrasingContent['position'];
  data?: { hChildren?: { type: string; value?: string }[] };
}

/** mdast の別行立ての数式 (`remark-math` の `math`)。 */
interface DisplayMathNode {
  type: 'math';
  value: string;
  meta: null;
  position?: PhrasingContent['position'];
  data: { hName: 'pre'; hChildren: HastElement[] };
}

/** 段落の子が行内の数式かどうかを判定する。 */
function isInlineMath(node: unknown): node is InlineMathNode {
  return (
    typeof node === 'object' &&
    node !== null &&
    (node as { type?: unknown }).type === 'inlineMath'
  );
}

/** 行内の数式の原文を書き換える。hast へ変換するときの子 (`data.hChildren`) も合わせる。 */
function setInlineMathValue(node: InlineMathNode, value: string): void {
  node.value = value;
  const textChild = node.data?.hChildren?.find(
    (child) => child.type === 'text',
  );
  if (textChild) {
    textChild.value = value;
  }
}

/** 原文の位置 (オフセット) から、行と列を求める。 */
function createPointFinder(source: string) {
  const lineStarts = [0];
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (char === '\n' || (char === '\r' && source[index + 1] !== '\n')) {
      lineStarts.push(index + 1);
    }
  }
  return {
    /** 行 (1 から) の始まりのオフセット。 */
    lineStart(line: number): number {
      return lineStarts[Math.min(line, lineStarts.length) - 1];
    },
    /** オフセットの位置の点。 */
    pointAt(offset: number) {
      let line = 1;
      while (line < lineStarts.length && lineStarts[line] <= offset) {
        line += 1;
      }
      return { line, column: offset - lineStarts[line - 1] + 1, offset };
    },
  };
}

/** 原文で、数式が `$$` で始まるかどうかを判定する。 */
function startsWithDoubleDollar(node: InlineMathNode, source: string): boolean {
  const offset = node.position?.start.offset;
  return typeof offset === 'number' && source.startsWith('$$', offset);
}

/** 数式の直前が行の始まりかどうかを、直前の兄弟で判定する (無い場合と、改行で終わる文字)。 */
function isAtLineStart(previous: PhrasingContent | undefined): boolean {
  return (
    previous === undefined ||
    (previous.type === 'text' && /(?:\r\n|\r|\n)[ \t]*$/.test(previous.value))
  );
}

/** 数式の直後が行の終わりかどうかを、直後の兄弟で判定する (無い場合と、改行で始まる文字)。 */
function isAtLineEnd(next: PhrasingContent | undefined): boolean {
  return (
    next === undefined ||
    (next.type === 'text' && /^[ \t]*(?:\r\n|\r|\n)/.test(next.value))
  );
}

/**
 * 段落の中で行を占める `$$` の数式を別行立ての数式にし、段落をその前後で分ける。
 *
 * @returns 置き換える節の一覧。別行立ての数式が無い場合は `null`。
 */
function splitDisplayMath(
  paragraph: Paragraph,
  source: string,
  points: ReturnType<typeof createPointFinder>,
): (Paragraph | DisplayMathNode)[] | null {
  const children = paragraph.children;
  const replacement: (Paragraph | DisplayMathNode)[] = [];
  let pending: PhrasingContent[] = [];
  let pendingStart = paragraph.position?.start;
  let found = false;

  /** ためた子を、`end` で終わる段落として出力する。空白だけの場合は出力しない。 */
  const flushParagraph = (end: Point | undefined) => {
    const meaningful = pending.filter(
      (child) => child.type !== 'text' || child.value.trim() !== '',
    );
    if (meaningful.length > 0 && pendingStart && end) {
      replacement.push({
        type: 'paragraph',
        children: pending,
        position: { start: pendingStart, end },
      });
    }
    pending = [];
  };

  for (let index = 0; index < children.length; index += 1) {
    const child = children[index];
    const previous = children[index - 1];
    const next = children[index + 1];
    const position = child.position;
    if (
      !isInlineMath(child) ||
      !position ||
      !startsWithDoubleDollar(child, source) ||
      !isAtLineStart(previous) ||
      !isAtLineEnd(next)
    ) {
      pending.push(child);
      continue;
    }

    found = true;
    const lastPending = pending[pending.length - 1];
    if (lastPending?.type === 'text') {
      lastPending.value = lastPending.value.replace(
        /[ \t]*(?:\r\n|\r|\n)[ \t]*$/,
        '',
      );
    }
    const previousLineEnd = Math.max(
      0,
      points.lineStart(position.start.line) - 1,
    );
    const previousLineEndOffset =
      source[previousLineEnd] === '\n' && source[previousLineEnd - 1] === '\r'
        ? previousLineEnd - 1
        : previousLineEnd;
    flushParagraph(points.pointAt(previousLineEndOffset));

    replacement.push({
      type: 'math',
      value: child.value,
      meta: null,
      position,
      data: {
        hName: 'pre',
        hChildren: [
          {
            type: 'element',
            tagName: 'code',
            properties: { className: ['language-math', 'math-display'] },
            children: [{ type: 'text', value: child.value }],
          },
        ],
      },
    });

    if (next?.type === 'text') {
      (next as Text).value = next.value.replace(/^[ \t]*(?:\r\n|\r|\n)/, '');
    }
    const nextLineStart = points.lineStart(position.end.line + 1);
    pendingStart = points.pointAt(nextLineStart);
  }

  if (!found) {
    return null;
  }
  flushParagraph(paragraph.position?.end);
  return replacement;
}

/**
 * mdast の数式を整える変換。
 *
 * 数式の原文の前後の空白を除き (`trimMath`)、行を占める `$$` の数式を別行立ての数式にする。
 */
function transformPandocMath(tree: Root, file: { value?: unknown }): void {
  const source = String(file.value ?? '');
  const points = createPointFinder(source);

  visit(tree, (node) => {
    if (isInlineMath(node)) {
      setInlineMathValue(node, trimMath(node.value));
    }
  });

  visit(tree, 'paragraph', (paragraph, index, parent) => {
    if (!parent || typeof index !== 'number') {
      return;
    }
    const replacement = splitDisplayMath(paragraph, source, points);
    if (!replacement) {
      return;
    }
    (parent as Parent).children.splice(
      index,
      1,
      ...(replacement as Parent['children']),
    );
    return index + replacement.length;
  });
}

/**
 * 数式を Pandoc の規則で解析する remark のプラグイン。
 *
 * `remark-math` の後に使う。`remark-math` の構文を止め、mdast への変換だけを使う。
 *
 * @example
 * ```ts
 * unified().use(remarkParse).use(remarkMath).use(remarkPandocMath);
 * ```
 */
export function remarkPandocMath(this: Processor) {
  const data = this.data();
  const micromarkExtensions =
    data.micromarkExtensions ?? (data.micromarkExtensions = []);
  micromarkExtensions.push(
    { disable: { null: DISABLED_REMARK_MATH_CONSTRUCTS } },
    { text: { [CODE_DOLLAR]: pandocMathConstruct } },
  );
  return transformPandocMath;
}
