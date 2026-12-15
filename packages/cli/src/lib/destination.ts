import {
  documentTagsSchema,
  MAX_TAG_LENGTH,
  parseFolderReference,
  splitTagList,
  validateTag,
} from '@patto-md/shared';

/** 投稿先の指定の解釈の結果。 */
export type DestinationParseResult<T> =
  { ok: true; value: T } | { ok: false; message: string };

/**
 * `--folder` の指定から、フォルダの slug を取り出す。
 *
 * slug、別名、フォルダのページの URL (`https://.../f/<slug>`) を受け付ける。
 *
 * @param input - `--folder` に渡された値。
 * @returns 正規の形の slug。形式が合わない場合は、案内の文言。
 */
export function parseFolderOption(
  input: unknown,
): DestinationParseResult<string> {
  // 数字だけの指定は引数解析で数値になるため、文字列に戻して扱う。
  const text =
    typeof input === 'string' || typeof input === 'number' ? String(input) : '';
  const slug = parseFolderReference(text);
  if (slug === null) {
    return {
      ok: false,
      message:
        '--folder にはフォルダの slug、またはフォルダのページの URL (https://.../f/<slug>) を 1 つ指定してください。',
    };
  }
  return { ok: true, value: slug };
}

/**
 * `--tag` の指定から、検証と正規化を済ませたタグの一覧を作る。
 *
 * 繰り返しの指定 (`--tag a --tag b`) と、カンマや空白で区切った指定 (`--tag a,b`) を、まとめて受け付ける。
 * 重複は除き、件数と各タグの形式は API と同じ規則で検査する。
 *
 * @param input - `--tag` に渡された値 (1 つ、または繰り返しの配列)。
 * @returns 正規化したタグの一覧。不正な場合は、理由の文言。
 */
export function parseTagOption(
  input: unknown,
): DestinationParseResult<string[]> {
  const values = Array.isArray(input) ? input : [input];
  const rawTags: string[] = [];
  for (const value of values) {
    // 値の無い指定や空の指定は、スクリプトの変数が空だった場合などの誤りとして、黙って捨てずに知らせる。
    const split =
      typeof value === 'string' || typeof value === 'number'
        ? splitTagList(String(value))
        : [];
    if (split.length === 0) {
      return {
        ok: false,
        message:
          '--tag にはタグを 1 つ以上指定してください。(空の指定があります)',
      };
    }
    rawTags.push(...split);
  }

  for (const raw of rawTags) {
    const result = validateTag(raw);
    if (!result.ok) {
      const reason =
        result.reason === 'length'
          ? `長さは 1〜${MAX_TAG_LENGTH} 文字にしてください`
          : '空白、カンマ、括弧、縦棒、見えない文字は使えず、先頭にハイフンも置けません';
      return {
        ok: false,
        message: `--tag の指定が不正です: 「${raw}」は使えません。${reason}。`,
      };
    }
  }

  const result = documentTagsSchema.safeParse(rawTags);
  if (!result.success) {
    const reason = result.error.issues[0]?.message ?? 'タグの形式が不正です。';
    return { ok: false, message: `--tag の指定が不正です: ${reason}` };
  }
  return { ok: true, value: result.data };
}
