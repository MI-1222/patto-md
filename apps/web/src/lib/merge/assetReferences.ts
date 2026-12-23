/**
 * 本文の添付の参照 (`/api/assets/<キー>`) と、添付の一覧の突き合わせ。
 *
 * 更新の統合で添付の一覧が変わると、統合した本文が、一覧に無い添付を参照することがある。
 * 参照先の添付は配信されないため、画像が表示されなくなる。保存の前に利用者へ知らせるために使う。
 *
 * @module
 */

/** 本文の添付の参照を拾うパターン。空白、閉じ括弧、引用符、山括弧、クエリとフラグメントの手前で終わる。 */
const ASSET_REFERENCE_PATTERN = /\/api\/assets\/([^\s)>"'<?#]+)/g;

/**
 * パーセントエンコードを復号する。復号できない場合は、そのまま返す。
 *
 * @param value - 参照のキー。
 */
function decodeKey(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * 本文が参照していて、添付の一覧に無いキーを返す。
 *
 * 空白を含むキーは、参照の途中で切れて拾われる。このため、添付のキーが、拾ったキーで始まる場合は、
 * 添付があるものとして扱い、誤って知らせない。
 *
 * @param text - 本文。
 * @param attachments - 添付の一覧。
 * @returns 添付の無いキー。本文の順で、重複を除く。
 */
export function findDanglingAssetReferences(
  text: string,
  attachments: readonly { r2Key: string }[],
): string[] {
  const dangling: string[] = [];
  for (const match of text.matchAll(ASSET_REFERENCE_PATTERN)) {
    const key = decodeKey(match[1]);
    const hasAttachment = attachments.some((attachment) =>
      attachment.r2Key.startsWith(key),
    );
    if (!hasAttachment && !dangling.includes(key)) {
      dangling.push(key);
    }
  }
  return dangling;
}

/** 添付のうち、キーの付け替えの対応づけに使う部分。 */
export interface KeyedAttachment {
  /** 添付の識別子。 */
  id: string;
  /** ストレージのキー。 */
  r2Key: string;
}

/**
 * 本文の添付の参照のキーを、添付の識別子の対応で付け替える。
 *
 * 文書の有効期限の延長は、添付のストレージのキーと、本文の参照を書き換える。
 * 延長の前の版を元にした編集は、旧いキーの参照を持つため、最新の添付のキーへ付け替えてから統合する。
 * 識別子は付け替えの前後で変わらない。最新の側に無い添付と、キーが同じ添付は、そのままにする。
 *
 * @param text - 本文。
 * @param from - 本文が参照しているキーを持つ添付 (編集の元にした版の添付)。
 * @param to - 付け替えた後のキーを持つ添付 (最新の添付)。
 * @returns 付け替えた本文。
 */
export function remapAssetKeys(
  text: string,
  from: readonly KeyedAttachment[],
  to: readonly KeyedAttachment[],
): string {
  const newKeyById = new Map(
    to.map((attachment) => [attachment.id, attachment.r2Key]),
  );
  let result = text;
  for (const attachment of from) {
    const newKey = newKeyById.get(attachment.id);
    if (newKey === undefined || newKey === attachment.r2Key) continue;
    result = result.replaceAll(
      `/api/assets/${attachment.r2Key}`,
      `/api/assets/${newKey}`,
    );
  }
  return result;
}
