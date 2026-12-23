/**
 * タグの絞り込みの式の構文解析。
 *
 * 式の書き方は次のとおりである。
 *
 * - タグを空白で区切ると AND である (`設計 mcp`)
 * - `|` は OR である (`設計 | 運用`)。AND は OR より強く結びつく (`a b | c` は `(a b) | c`)
 * - 括弧でグループにして、結びつきを変える (`(設計 | 運用) mcp`)
 * - タグまたは括弧の直前の `-` は、除外である (`-古い`、`-(a | b)`)。空白を挟めない
 *
 * 全角の括弧、縦棒、ハイフンマイナス、空白も、半角と同じ記号として受け付ける。
 * タグ自体は `validateTag` で正規化して検証する。タグに括弧と縦棒、先頭のハイフンを使えないため、記号と区別が付く。
 *
 * @module
 */

import {
  MAX_TAG_FILTER_DEPTH,
  MAX_TAG_FILTER_LENGTH,
  MAX_TAG_FILTER_TERMS,
} from '../constants/tag.ts';
import { validateTag } from './folder.ts';

/** タグの絞り込みの式の構文木の節。 */
export type TagFilterNode =
  | { kind: 'tag'; tag: string }
  | { kind: 'not'; operand: TagFilterNode }
  | { kind: 'and'; operands: TagFilterNode[] }
  | { kind: 'or'; operands: TagFilterNode[] };

/**
 * 構文解析に失敗した理由。
 *
 * - `empty`: 式が空である
 * - `too-long`: 式が `MAX_TAG_FILTER_LENGTH` を超える
 * - `too-many-terms`: タグの数が `MAX_TAG_FILTER_TERMS` を超える
 * - `too-deep`: 括弧の入れ子が `MAX_TAG_FILTER_DEPTH` を超える
 * - `unbalanced-parenthesis`: 括弧の開きと閉じが対応しない
 * - `empty-group`: 括弧の中が空である
 * - `missing-operand`: `|` の前後など、タグまたはグループがあるべき所に無い
 * - `unexpected-token`: 除外の `-` の直後にタグも開き括弧も無い
 * - `invalid-tag`: タグとして使えない文字列である
 */
export type TagFilterErrorKind =
  | 'empty'
  | 'too-long'
  | 'too-many-terms'
  | 'too-deep'
  | 'unbalanced-parenthesis'
  | 'empty-group'
  | 'missing-operand'
  | 'unexpected-token'
  | 'invalid-tag';

/** 構文解析の結果。失敗では、問題の箇所を入力の UTF-16 のコード単位の位置 (0 始まり) で返す。 */
export type TagFilterParseResult =
  | { ok: true; filter: TagFilterNode }
  | { ok: false; kind: TagFilterErrorKind; position: number };

/** 字句の 1 つ。`position` は入力の UTF-16 のコード単位の位置である。 */
type Token =
  | { type: 'open'; position: number }
  | { type: 'close'; position: number }
  | { type: 'or'; position: number }
  | { type: 'minus'; position: number }
  | { type: 'term'; position: number; tag: string };

/** 字句解析と構文解析の失敗。`parseTagFilter` の内側だけで投げて受ける。 */
class TagFilterSyntaxError extends Error {
  readonly kind: TagFilterErrorKind;
  readonly position: number;

  constructor(kind: TagFilterErrorKind, position: number) {
    super(kind);
    this.kind = kind;
    this.position = position;
  }
}

/** 構文解析の途中の状態。 */
interface ParserState {
  tokens: Token[];
  index: number;
  inputLength: number;
}

/**
 * 1 文字を、互換正規化 (NFKC) した後の値にする。
 * 全角の括弧、縦棒、ハイフンマイナスを、半角の記号として扱うためである。
 */
function foldCharacter(character: string): string {
  return character.normalize('NFKC');
}

/**
 * 式を字句に分ける。
 *
 * 空白と記号 (括弧、縦棒) の間の文字列を、タグの候補にする。
 * タグの候補の先頭が `-` なら、除外の字句と、残りのタグに分ける。
 * 開き括弧の直前の `-` は、除外の字句だけにする。
 */
function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let termCount = 0;
  let index = 0;

  const readCharacter = (at: number): string =>
    String.fromCodePoint(input.codePointAt(at) ?? 0);
  const isBoundary = (character: string): boolean => {
    const folded = foldCharacter(character);
    return (
      /\s/u.test(character) ||
      folded === '(' ||
      folded === ')' ||
      folded === '|'
    );
  };

  while (index < input.length) {
    const character = readCharacter(index);
    const folded = foldCharacter(character);

    if (/\s/u.test(character)) {
      index += character.length;
    } else if (folded === '(') {
      tokens.push({ type: 'open', position: index });
      index += character.length;
    } else if (folded === ')') {
      tokens.push({ type: 'close', position: index });
      index += character.length;
    } else if (folded === '|') {
      tokens.push({ type: 'or', position: index });
      index += character.length;
    } else {
      const runStart = index;
      let runEnd = index;
      while (runEnd < input.length) {
        const next = readCharacter(runEnd);
        if (isBoundary(next)) break;
        runEnd += next.length;
      }

      let termStart = runStart;
      if (folded === '-') {
        const afterMinus = runStart + character.length;
        const followedByGroup =
          afterMinus === runEnd &&
          afterMinus < input.length &&
          foldCharacter(readCharacter(afterMinus)) === '(';
        if (afterMinus === runEnd && !followedByGroup) {
          throw new TagFilterSyntaxError('unexpected-token', runStart);
        }
        tokens.push({ type: 'minus', position: runStart });
        termStart = afterMinus;
      }

      if (termStart < runEnd) {
        termCount += 1;
        if (termCount > MAX_TAG_FILTER_TERMS) {
          throw new TagFilterSyntaxError('too-many-terms', termStart);
        }
        const validation = validateTag(input.slice(termStart, runEnd));
        if (!validation.ok) {
          throw new TagFilterSyntaxError('invalid-tag', termStart);
        }
        tokens.push({
          type: 'term',
          position: termStart,
          tag: validation.tag,
        });
      }
      index = runEnd;
    }
  }
  return tokens;
}

/** 同じ種類の入れ子を 1 つにまとめ、要素が 1 つなら、その要素を返す。 */
function combine(kind: 'and' | 'or', operands: TagFilterNode[]): TagFilterNode {
  const flattened = operands.flatMap((operand) =>
    operand.kind === kind ? operand.operands : [operand],
  );
  return flattened.length === 1 ? flattened[0] : { kind, operands: flattened };
}

/** OR の式 (`|` でつないだ AND の式) を読む。 */
function parseOr(state: ParserState, depth: number): TagFilterNode {
  const operands = [parseAnd(state, depth)];
  while (state.tokens[state.index]?.type === 'or') {
    state.index += 1;
    operands.push(parseAnd(state, depth));
  }
  return combine('or', operands);
}

/** AND の式 (空白でつないだ、除外、タグ、グループの並び) を読む。 */
function parseAnd(state: ParserState, depth: number): TagFilterNode {
  const operands: TagFilterNode[] = [];
  for (;;) {
    const token = state.tokens[state.index];
    if (!token || token.type === 'or') break;
    if (token.type === 'close') {
      if (operands.length === 0 && depth === 0) {
        throw new TagFilterSyntaxError(
          'unbalanced-parenthesis',
          token.position,
        );
      }
      break;
    }
    operands.push(parseUnary(state, depth));
  }
  if (operands.length === 0) {
    const token = state.tokens[state.index];
    throw new TagFilterSyntaxError(
      'missing-operand',
      token ? token.position : state.inputLength,
    );
  }
  return combine('and', operands);
}

/** 除外の接頭辞が付くことのある、タグまたはグループを読む。 */
function parseUnary(state: ParserState, depth: number): TagFilterNode {
  const token = state.tokens[state.index];
  if (token?.type === 'minus') {
    state.index += 1;
    return { kind: 'not', operand: parseAtom(state, depth) };
  }
  return parseAtom(state, depth);
}

/** タグ、または括弧で囲んだグループを読む。 */
function parseAtom(state: ParserState, depth: number): TagFilterNode {
  const token = state.tokens[state.index];
  state.index += 1;
  if (token?.type === 'term') {
    return { kind: 'tag', tag: token.tag };
  }
  if (token?.type !== 'open') {
    // 字句解析が、除外の直後に、タグまたは開き括弧が続くことを保証する。
    throw new TagFilterSyntaxError(
      'unexpected-token',
      token ? token.position : state.inputLength,
    );
  }

  const groupDepth = depth + 1;
  if (groupDepth > MAX_TAG_FILTER_DEPTH) {
    throw new TagFilterSyntaxError('too-deep', token.position);
  }
  const next = state.tokens[state.index];
  if (!next) {
    throw new TagFilterSyntaxError('unbalanced-parenthesis', token.position);
  }
  if (next.type === 'close') {
    throw new TagFilterSyntaxError('empty-group', token.position);
  }
  const inner = parseOr(state, groupDepth);
  if (state.tokens[state.index]?.type !== 'close') {
    throw new TagFilterSyntaxError('unbalanced-parenthesis', token.position);
  }
  state.index += 1;
  return inner;
}

/**
 * タグの絞り込みの式を、構文木にする。
 *
 * タグは正規化する。入れ子の同じ種類の AND と OR は 1 つにまとめ、要素が 1 つのグループは、その要素にする。
 * 除外だけの式 (`-古い`) も、正しい式である。
 * 同じタグの重複は、そのまま残し、`MAX_TAG_FILTER_TERMS` の数にも数える。
 *
 * 次の図は、式を読む順序と文法の段、各段で返す失敗の理由を示す。
 *
 * ```mermaid
 * flowchart TD
 *   Input["式"] --> Length{{"長さが上限以内か"}}
 *   Length -- "超える" --> TooLong["too-long"]
 *   Length -- "以内" --> Lex["字句解析<br>括弧、縦棒、除外の記号、タグに分け、<br>タグを正規化して検証"]
 *   Lex -- "失敗" --> LexError["unexpected-token<br>too-many-terms<br>invalid-tag"]
 *   Lex -- "成功" --> Empty{{"字句があるか"}}
 *   Empty -- "無い" --> EmptyError["empty"]
 *   Empty -- "有る" --> Or["OR の式<br>AND の式を縦棒でつなぐ"]
 *   Or -- "対応の無い閉じ括弧" --> Stray["unbalanced-parenthesis"]
 *   Or --> And["AND の式<br>単項を 1 つ以上並べる"]
 *   And -- "単項が無い" --> Missing["missing-operand"]
 *   And --> Unary["単項<br>原子（直前に - があれば除外）"]
 *   Unary --> Atom{{"原子の種類"}}
 *   Atom -- "タグ" --> Tag["タグの節"]
 *   Atom -- "開き括弧" --> Group["OR の式と閉じ括弧"]
 *   Group -. "入れ子" .-> Or
 *   Group -- "失敗" --> GroupError["too-deep<br>empty-group<br>unbalanced-parenthesis"]
 * ```
 *
 * @param input - 利用者が入力した式。
 * @returns 構文木、または失敗の理由と位置。位置は入力の UTF-16 のコード単位の位置 (0 始まり) である。
 */
export function parseTagFilter(input: string): TagFilterParseResult {
  if (input.length > MAX_TAG_FILTER_LENGTH) {
    return { ok: false, kind: 'too-long', position: MAX_TAG_FILTER_LENGTH };
  }
  try {
    const tokens = tokenize(input);
    if (tokens.length === 0) {
      return { ok: false, kind: 'empty', position: 0 };
    }
    const state: ParserState = { tokens, index: 0, inputLength: input.length };
    const filter = parseOr(state, 0);
    const rest = state.tokens[state.index];
    if (rest) {
      // 最上位の `parseOr` が止まるのは、閉じ括弧に当たったときだけである。
      throw new TagFilterSyntaxError('unbalanced-parenthesis', rest.position);
    }
    return { ok: true, filter };
  } catch (error) {
    if (error instanceof TagFilterSyntaxError) {
      return { ok: false, kind: error.kind, position: error.position };
    }
    throw error;
  }
}
