/**
 * フォルダの slug とタグの、正規化、検証、生成を行うユーティリティ。
 *
 * @module
 */

import {
  FOLDER_SLUG_PATTERN,
  MAX_FOLDER_SLUG_LENGTH,
  MIN_FOLDER_SLUG_LENGTH,
  MIN_RANDOM_FOLDER_SLUG_LENGTH,
  RANDOM_FOLDER_SLUG_LENGTH,
  RESERVED_FOLDER_SLUGS,
} from '../constants/folder.ts';
import { MAX_TAG_LENGTH } from '../constants/tag.ts';

/** ランダムな slug に使う文字 (小文字の英数字 36 種)。 */
const RANDOM_SLUG_CHARACTERS = 'abcdefghijklmnopqrstuvwxyz0123456789';

/**
 * 乱数のバイトのうち、文字の割り当てに使える上限 (含まない)。
 * 256 以下で 36 の最大の倍数 (36 * 7) とし、これ以上の値を捨てて剰余の偏りを除く。
 */
const RANDOM_SLUG_BYTE_LIMIT = 252;

/** 予約語の集合。判定を一定時間で行うために使う。 */
const RESERVED_SLUG_SET: ReadonlySet<string> = new Set(RESERVED_FOLDER_SLUGS);

/** フォルダの slug の検証の結果。 */
export type FolderSlugValidation =
  | { ok: true; slug: string }
  | { ok: false; reason: 'length' | 'format' | 'reserved' };

/** タグの検証の結果。 */
export type TagValidation =
  { ok: true; tag: string } | { ok: false; reason: 'length' | 'format' };

/**
 * フォルダの slug の入力を、前後の空白を除いて小文字にそろえる。
 * 形式の検査はしない。検証は `validateFolderSlug` で行う。
 *
 * @param input - 利用者が入力した slug。
 * @returns 正規化した slug。
 */
export function normalizeFolderSlug(input: string): string {
  return input.trim().toLowerCase();
}

/**
 * フォルダの slug が予約語かを判定する。入力は正規化してから比較する。
 *
 * @param input - 判定する slug。
 * @returns 予約語の場合は `true`。
 */
export function isReservedFolderSlug(input: string): boolean {
  return RESERVED_SLUG_SET.has(normalizeFolderSlug(input));
}

/**
 * フォルダの slug の入力を、正規化して検証する。
 *
 * 長さ、形式、予約語の順に調べ、最初に当たった理由を返す。
 * 既存の slug を引くだけの用途では、`allowReserved` で予約語の検査を省ける。
 *
 * @param input - 利用者が入力した slug。
 * @param options - `allowReserved` が `true` の場合は、予約語を拒否しない。
 * @returns 正規化した slug、または拒否の理由。
 */
export function validateFolderSlug(
  input: string,
  options: { allowReserved?: boolean } = {},
): FolderSlugValidation {
  const slug = normalizeFolderSlug(input);
  if (
    slug.length < MIN_FOLDER_SLUG_LENGTH ||
    slug.length > MAX_FOLDER_SLUG_LENGTH
  ) {
    return { ok: false, reason: 'length' };
  }
  if (!FOLDER_SLUG_PATTERN.test(slug)) {
    return { ok: false, reason: 'format' };
  }
  if (!options.allowReserved && RESERVED_SLUG_SET.has(slug)) {
    return { ok: false, reason: 'reserved' };
  }
  return { ok: true, slug };
}

/**
 * 暗号論的乱数で、フォルダの slug をランダムに生成する。
 *
 * 小文字の英数字だけを使う。剰余の偏りを避けるため、`RANDOM_SLUG_BYTE_LIMIT` 以上のバイトは捨てる。
 * 返す値は `validateFolderSlug` を通る。予約語になった場合は引き直す。
 *
 * @param length - 生成する文字数。`MIN_RANDOM_FOLDER_SLUG_LENGTH` 以上 `MAX_FOLDER_SLUG_LENGTH` 以下の整数で、既定は `RANDOM_FOLDER_SLUG_LENGTH`。
 * @returns 生成した slug。
 * @throws {RangeError} `length` が範囲内の整数ではない場合。
 */
export function generateRandomFolderSlug(
  length: number = RANDOM_FOLDER_SLUG_LENGTH,
): string {
  if (
    !Number.isInteger(length) ||
    length < MIN_RANDOM_FOLDER_SLUG_LENGTH ||
    length > MAX_FOLDER_SLUG_LENGTH
  ) {
    throw new RangeError(
      `slug の長さは ${MIN_RANDOM_FOLDER_SLUG_LENGTH} 以上 ${MAX_FOLDER_SLUG_LENGTH} 以下の整数で指定してください。`,
    );
  }

  const buffer = new Uint8Array(length * 2);
  let bufferIndex = buffer.length;

  for (;;) {
    let result = '';
    while (result.length < length) {
      if (bufferIndex >= buffer.length) {
        globalThis.crypto.getRandomValues(buffer);
        bufferIndex = 0;
      }
      const randomByte = buffer[bufferIndex++];
      if (randomByte < RANDOM_SLUG_BYTE_LIMIT) {
        result +=
          RANDOM_SLUG_CHARACTERS[randomByte % RANDOM_SLUG_CHARACTERS.length];
      }
    }
    if (!RESERVED_SLUG_SET.has(result)) {
      return result;
    }
  }
}

/**
 * タグの入力を、互換正規化 (NFKC)、前後の空白の除去、小文字化でそろえる。
 * 全角と半角、大文字と小文字、濁点の表記ゆれを同じタグとして扱うためである。
 * 小文字化で合成できる並びが変わる文字があるため、最後にもう一度 NFKC をかけて、結果を冪等にする。
 *
 * @param input - 利用者が入力したタグ。
 * @returns 正規化したタグ。
 */
export function normalizeTag(input: string): string {
  return input.normalize('NFKC').trim().toLowerCase().normalize('NFKC');
}

/**
 * タグに使えない文字。
 *
 * - 空白、制御文字、単独のサロゲート、区切りのカンマと読点
 * - 見えない文字と表示方向を変える文字 (ゼロ幅空白、方向の上書きなどの書式文字、ハングルの塡字、点字の空白、結合書記素接合子)
 * - タグの絞り込みの式で、グループと OR を表す括弧 `(` `)` と縦棒 `|`
 *
 * 絵文字の列や一部の言語の表記に必要な、ゼロ幅接合子 (U+200D) と非接合子 (U+200C) は拒否しない。
 * 異体字セレクタも、絵文字の表示に必要なため拒否しない。見た目が同じ別のタグを完全には防げないが、
 * 影響はタグを付けた本人の一覧に限られる。
 * 全角の括弧と縦棒は、正規化 (NFKC) で半角になるため、この検査で拒否される。
 */
const TAG_FORBIDDEN_PATTERN =
  /[\s\p{Cc}\p{Cs},、()|\u034F\u115F\u1160\u2800\u3164\uFFA0]|(?![\u200C\u200D])\p{Cf}/u;

/**
 * タグの先頭に置けない文字。絞り込みの式で、除外を表す接頭辞 `-` と区別するためである。
 * タグの途中のハイフンは使える。
 */
const TAG_FORBIDDEN_LEADING_PATTERN = /^-/;

/** タグに 1 文字以上含める、見える文字 (文字、数字、記号、句読点)。 */
const TAG_VISIBLE_PATTERN = /[\p{L}\p{N}\p{S}\p{P}]/u;

/**
 * タグの入力を、正規化して検証する。
 *
 * 長さは正規化の後のコードポイント数で数える。空白、制御文字、見えない文字、カンマ、括弧、縦棒を含むタグと、
 * 先頭がハイフンのタグ、見える文字を 1 つも含まないタグは拒否する。
 *
 * @param input - 利用者が入力したタグ。
 * @returns 正規化したタグ、または拒否の理由。
 */
export function validateTag(input: string): TagValidation {
  const tag = normalizeTag(input);
  const length = [...tag].length;
  if (length < 1 || length > MAX_TAG_LENGTH) {
    return { ok: false, reason: 'length' };
  }
  if (
    TAG_FORBIDDEN_PATTERN.test(tag) ||
    TAG_FORBIDDEN_LEADING_PATTERN.test(tag) ||
    !TAG_VISIBLE_PATTERN.test(tag)
  ) {
    return { ok: false, reason: 'format' };
  }
  return { ok: true, tag };
}

/**
 * フォルダを指す入力 (slug、または `/f/<slug>` を含む URL) から、正規の形の slug を取り出す。
 *
 * 次の形を受け付ける。
 * - slug だけ。大文字は小文字にそろえる。
 * - `/f/team-notes` のようなパス。
 * - `https://example.test/f/team-notes?x=1#y` のような URL。末尾のスラッシュ、クエリ、ハッシュは無視する。
 *
 * URL のホストは確かめない。取り出した slug は、呼び出し側が接続している API のフォルダとして引く。
 * 形式が合わない入力は `null` を返す。slug が存在するかは調べない。予約語は拒否しない (既存のフォルダを引くだけのため)。
 *
 * @param input - 利用者が入力または貼り付けた文字列。
 * @returns 正規化した slug。取り出せない場合は `null`。
 */
export function parseFolderReference(input: string): string | null {
  const text = input.trim();
  if (text === '') {
    return null;
  }

  let candidate = text;
  if (/^https?:\/\//i.test(text) || text.startsWith('/')) {
    let pathname: string;
    try {
      pathname = new URL(text, 'https://placeholder.invalid').pathname;
    } catch {
      return null;
    }
    const match = /^\/f\/([^/]+)\/?$/.exec(pathname);
    if (!match) {
      return null;
    }
    try {
      candidate = decodeURIComponent(match[1]);
    } catch {
      return null;
    }
  }

  const result = validateFolderSlug(candidate, { allowReserved: true });
  return result.ok ? result.slug : null;
}

/**
 * タグの一覧の入力を区切る文字。空白 (全角を含む)、カンマ、読点とその互換の文字 (半角の読点、小さい形のカンマと読点) である。
 * タグ自体はこれらを含められない。
 */
const TAG_LIST_SEPARATOR_PATTERN = /[\s,，､、﹐﹑]+/u;

/**
 * 入力欄などに書かれたタグの一覧を、1 件ずつの文字列に分ける。
 *
 * 空白、カンマ、読点で区切り、空の要素を除く。タグはこれらの文字を含められないため、区切っても内容は失われない。
 * 先頭の `#` は取り除かない。タグの検証 (`validateTag`) と重複の除去は、呼び出し側で行う。
 *
 * @param input - 利用者が入力したタグの一覧。
 * @returns 区切った文字列。入力が空なら空の配列。
 */
export function splitTagList(input: string): string[] {
  return input.split(TAG_LIST_SEPARATOR_PATTERN).filter((tag) => tag !== '');
}
