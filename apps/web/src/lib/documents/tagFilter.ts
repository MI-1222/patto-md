/**
 * 文書一覧のタグの絞り込みの状態と、URL の `tag` との相互変換。
 *
 * 絞り込みは、選んだタグを AND で積む「チップ」と、OR、括弧、除外を含む「式」の 2 通りで持つ。
 * チップは式に変換できるが、式がチップに戻せるのは、正のタグだけの AND のときに限る。
 * 式の構文の検査は、通信せず、共有の `parseTagFilter` で手元で行う。
 *
 * @module
 */
import {
  MAX_TAG_FILTER_DEPTH,
  MAX_TAG_FILTER_LENGTH,
  MAX_TAG_FILTER_TERMS,
  parseTagFilter,
  type TagFilterErrorKind,
  type TagFilterNode,
} from '@patto-md/shared';

/** タグの絞り込みの状態。 */
export interface TagFilterState {
  /** 選んだタグ。すべてを含む文書に絞る(AND)。 */
  chips: string[];
  /** 絞り込みの式。空でなければ、チップより優先する。 */
  expression: string;
}

/** 絞り込み無しの状態。 */
export const EMPTY_TAG_FILTER: TagFilterState = { chips: [], expression: '' };

/**
 * 絞り込み中かどうかを返す。
 *
 * @param state - 絞り込みの状態。
 * @returns チップか、空白だけでない式があれば `true`。
 */
export function isTagFilterActive(state: TagFilterState): boolean {
  return state.chips.length > 0 || state.expression.trim() !== '';
}

/**
 * 絞り込みの状態から、削除したタグを外す。
 *
 * - チップの絞り込み: そのチップだけを外す。他のチップは残す。
 * - 式の絞り込み: 式の項にそのタグがあれば、式を使えなくなるため、絞り込みを解除する。
 *
 * 変わらないときは、同じ状態の参照を返す。
 *
 * @param state - 絞り込みの状態。
 * @param tag - 削除したタグ。
 * @returns 削除したタグを外した、絞り込みの状態。
 */
export function removeTagFromFilter(
  state: TagFilterState,
  tag: string,
): TagFilterState {
  const expression = state.expression.trim();
  if (expression !== '') {
    const terms = expression
      .split(/[\s()|]+/u)
      .map((term) => term.replace(/^-/u, ''))
      .filter((term) => term !== '');
    return terms.includes(tag) ? EMPTY_TAG_FILTER : state;
  }
  if (!state.chips.includes(tag)) return state;
  return { chips: state.chips.filter((chip) => chip !== tag), expression: '' };
}

/**
 * 絞り込みの状態を、API と URL の `tag` に渡す式にする。
 *
 * @param state - 絞り込みの状態。
 * @returns 式があれば前後の空白を除いた式、なければチップを空白で結んだ式。何も無ければ空の文字列。
 */
export function tagFilterToQuery(state: TagFilterState): string {
  const expression = state.expression.trim();
  return expression !== '' ? expression : state.chips.join(' ');
}

/**
 * 構文木が、正のタグだけの AND ならば、そのタグの一覧を返す。
 *
 * @param node - 構文木。
 * @returns タグの一覧(重複は 1 つにする)。OR、除外、入れ子を含むときは `null`。
 */
function nodeToChips(node: TagFilterNode): string[] | null {
  if (node.kind === 'tag') {
    return [node.tag];
  }
  if (node.kind !== 'and') {
    return null;
  }
  const tags: string[] = [];
  for (const operand of node.operands) {
    if (operand.kind !== 'tag') {
      return null;
    }
    tags.push(operand.tag);
  }
  return tags;
}

/** 重複を除く。最初に現れた順を保つ。 */
function unique(values: string[]): string[] {
  return [...new Set(values)];
}

/**
 * 構文木に現れるタグを、重複を除かずに現れた順で集める。
 *
 * @param node - 構文木。
 * @returns タグの一覧。
 */
function collectTags(node: TagFilterNode): string[] {
  switch (node.kind) {
    case 'tag':
      return [node.tag];
    case 'not':
      return collectTags(node.operand);
    default:
      return node.operands.flatMap(collectTags);
  }
}

/**
 * URL の `tag` から、絞り込みの状態を作る。
 *
 * チップに戻せる式はチップにし、戻せない式と、構文が正しくない式は、式のまま残す。
 * 構文が正しくない式を捨てると、共有されたリンクが何を指していたか分からなくなるためである。
 *
 * @param query - URL の `tag` の値。
 * @returns 絞り込みの状態。
 */
export function parseTagFilterQuery(
  query: string | null | undefined,
): TagFilterState {
  const trimmed = query?.trim() ?? '';
  if (trimmed === '') {
    return { chips: [], expression: '' };
  }
  const parsed = parseTagFilter(trimmed);
  if (parsed.ok) {
    const chips = nodeToChips(parsed.filter);
    if (chips) {
      return { chips: unique(chips), expression: '' };
    }
  }
  return { chips: [], expression: trimmed };
}

/** 式の検査の結果。 */
export type TagExpressionCheck =
  | {
      ok: true;
      /** 式に現れるタグ。重複は 1 つにする。 */
      tags: string[];
      /** 式に現れるタグの数。重複も数える(上限の判定に使う数である)。 */
      tagCount: number;
      /** チップへ戻せるときは、そのタグの一覧。戻せなければ `null`。 */
      chips: string[] | null;
    }
  | {
      ok: false;
      /** 式が空である(誤りではなく、未入力として扱う)。 */
      empty: boolean;
      kind: TagFilterErrorKind;
      /** 利用者に見せる、誤りの理由。 */
      message: string;
      /** 誤りの位置。入力の UTF-16 のコード単位の位置(0 始まり)。 */
      position: number;
    };

/**
 * 失敗の理由を、利用者に見せる文にする。
 *
 * 式の入力欄の直下に出す短い文であり、API が返す文言(共有の `TAG_FILTER_MESSAGES`)は
 * 「タグの絞り込みの式」で始まる長い文のため、画面用に別に持つ。
 *
 * @param kind - 失敗の種類。
 * @returns 句点で終わる文。
 */
export function describeTagFilterError(kind: TagFilterErrorKind): string {
  switch (kind) {
    case 'empty':
      return '式が空です。';
    case 'too-long':
      return `式は ${MAX_TAG_FILTER_LENGTH} 文字までです。`;
    case 'too-many-terms':
      return `タグは ${MAX_TAG_FILTER_TERMS} 件までです。`;
    case 'too-deep':
      return `括弧の入れ子は ${MAX_TAG_FILTER_DEPTH} 段までです。`;
    case 'unbalanced-parenthesis':
      return '括弧の対応が取れていません。';
    case 'empty-group':
      return '括弧の中が空です。';
    case 'missing-operand':
      return 'タグまたは括弧が足りません。「|」の前後には、タグが必要です。';
    case 'unexpected-token':
      return '除外の「-」は、タグか括弧の直前に付けます。';
    case 'invalid-tag':
      return 'タグとして使えない文字が含まれています。';
  }
}

/**
 * 式を、通信せずに検査する。
 *
 * @param expression - 利用者が入力した式。
 * @returns 正しければタグの一覧など、正しくなければ理由と位置。
 */
export function checkTagExpression(expression: string): TagExpressionCheck {
  const parsed = parseTagFilter(expression);
  if (!parsed.ok) {
    return {
      ok: false,
      empty: parsed.kind === 'empty',
      kind: parsed.kind,
      message: describeTagFilterError(parsed.kind),
      position: parsed.position,
    };
  }
  const all = collectTags(parsed.filter);
  const chips = nodeToChips(parsed.filter);
  return {
    ok: true,
    tags: unique(all),
    tagCount: all.length,
    chips: chips ? unique(chips) : null,
  };
}

/**
 * タグをチップへ足せるかどうかを返す。
 *
 * チップは式に変換して API へ渡すため、式のタグの数の上限(`MAX_TAG_FILTER_TERMS`)と、
 * 式の長さの上限(`MAX_TAG_FILTER_LENGTH`)を超えられない。長いタグが並ぶと、件数より先に長さの上限に達する。
 *
 * @param chips - 選択中のタグ。
 * @param tag - 足すタグ。
 * @returns 足せるなら `true`。
 */
export function canAddTagChip(chips: string[], tag: string): boolean {
  return (
    chips.length < MAX_TAG_FILTER_TERMS &&
    [...chips, tag].join(' ').length <= MAX_TAG_FILTER_LENGTH
  );
}

/**
 * タグの選択を切り替える。選択済みなら外し、未選択なら末尾へ足す。
 *
 * 上限に達していて足せないときは、元のチップをそのまま返す。
 *
 * @param chips - 選択中のタグ。
 * @param tag - 切り替えるタグ。
 * @returns 新しいチップの配列。
 */
export function toggleTagChip(chips: string[], tag: string): string[] {
  if (chips.includes(tag)) {
    return chips.filter((chip) => chip !== tag);
  }
  return canAddTagChip(chips, tag) ? [...chips, tag] : chips;
}

/** 等幅の表示で、2 桁を占める文字(全角の文字など)か。 */
const WIDE_CHARACTER =
  /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6\u2705\u274C\u2B1B\u2B1C\u2B50\u2B55\u{1F300}-\u{1FAFF}\u{20000}-\u{3FFFD}]/u;

/**
 * 式の位置までの、等幅の表示での桁数を数える。誤りの位置を、式の下の記号で示すために使う。
 *
 * 半角の文字は 1 桁、全角の文字と絵文字、補助面の漢字は 2 桁として数える。
 *
 * @param expression - 式。
 * @param position - 位置(UTF-16 のコード単位、0 始まり)。
 * @returns 位置の手前までの桁数。位置が式の長さを超える場合は、式の全体の桁数。
 */
export function errorColumn(expression: string, position: number): number {
  let columns = 0;
  let index = 0;
  while (index < expression.length && index < position) {
    const character = String.fromCodePoint(expression.codePointAt(index) ?? 0);
    columns += WIDE_CHARACTER.test(character) ? 2 : 1;
    index += character.length;
  }
  return columns;
}
