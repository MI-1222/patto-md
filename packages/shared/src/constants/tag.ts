/**
 * タグと、タグの絞り込みの式に関する制約値。
 *
 * @module
 */

/** タグの最大文字数 (正規化の後のコードポイント数)。 */
export const MAX_TAG_LENGTH = 32;

/**
 * 1 つの文書に付けられるタグの最大件数。
 * 利用者全体や、システム全体で作れるタグの種類の数には、上限を設けない。
 */
export const MAX_TAGS_PER_DOCUMENT = 30;

/**
 * 1 つのフォルダの部分木 (子孫のフォルダを含む) の文書で使えるタグの種類の上限の既定値。
 * フォルダの管理者は、フォルダごとにこの値より下げられるが、上げられない。DB の列の制約も同じ値を持つ。
 */
export const MAX_TAGS_PER_FOLDER = 200;

/** タグの件数の一覧で、件数の上限を指定しなかったときの件数。 */
export const TAG_COUNT_DEFAULT_LIMIT = 50;

/** タグの件数の一覧で、一度に返せるタグの最大件数。 */
export const MAX_TAG_COUNT_LIMIT = 100;

/**
 * 全体の公開一覧のタグの件数を数える、新しい公開文書の件数。
 * 全体の文書を数えると、タグの行の総数に比例して D1 の読み取りが増えるため、最近の文書に限る。
 */
export const PUBLIC_TAG_COUNT_RECENT_DOCUMENTS = 500;

/** タグの絞り込みの式の最大文字数 (UTF-16 のコード単位)。 */
export const MAX_TAG_FILTER_LENGTH = 500;

/**
 * タグの絞り込みの式に書けるタグの最大数 (同じタグの重複も数える)。
 * 1 つのタグが 1 つの束縛変数になるため、D1 の 1 クエリの束縛変数の上限 (100 個) に収まる値にする。
 */
export const MAX_TAG_FILTER_TERMS = 20;

/** タグの絞り込みの式で、括弧を入れ子にできる最大の深さ。SQL の入れ子の深さを抑える。 */
export const MAX_TAG_FILTER_DEPTH = 5;
