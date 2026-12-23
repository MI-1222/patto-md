/**
 * 添付の一覧の 3 方向の統合。
 *
 * 更新の要求は添付の一覧を丸ごと送るため、本文だけを統合すると、最新の側で追加された添付が一覧から外れる。
 * 最新の一覧を土台にし、自分が外した添付だけを取り除いて、双方の変更を取り込む。
 *
 * @module
 */

/** 統合できる添付。識別子を持つ。 */
export interface IdentifiedAttachment {
  /** 添付の識別子。 */
  id: string;
}

/** 添付の統合の入力。 */
export interface MergeAttachmentsInput<T extends IdentifiedAttachment> {
  /** 編集の元にした版の添付。 */
  base: readonly T[];
  /** 自分が維持する添付。 */
  mine: readonly T[];
  /** 最新の版の添付。 */
  theirs: readonly T[];
}

/**
 * 添付の一覧を統合する。
 *
 * 最新の一覧の添付を、最新の順で残す。ただし、自分が外した添付 (編集の元にした版にあり、自分の一覧に無いもの) は除く。
 * 最新の側で追加された添付は取り込み、外された添付は、自分が残していても外す。
 * 最新の側で付け替えられたストレージのキーを使うため、添付は最新の一覧のものを返す。
 * 自分の一覧は、編集の元にした版の一覧の部分集合であることを前提とする (編集画面は既存の添付を減らすだけである)。
 * 統合後の本文が、外れた添付を参照していないかは、呼び出し側で確かめる。
 *
 * @param input - 3 つの添付の一覧。
 * @returns 統合した添付の一覧。
 */
export function mergeAttachments<T extends IdentifiedAttachment>(
  input: MergeAttachmentsInput<T>,
): T[] {
  const mineIds = new Set(input.mine.map((item) => item.id));
  const removedByMine = new Set(
    input.base.filter((item) => !mineIds.has(item.id)).map((item) => item.id),
  );
  return input.theirs.filter((item) => !removedByMine.has(item.id));
}
