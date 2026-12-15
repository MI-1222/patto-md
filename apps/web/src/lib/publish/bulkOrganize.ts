import { MAX_TAGS_PER_DOCUMENT } from '@patto-md/shared';
import { planOrganize, type OrganizePlan } from './destination';

/** `planBulkOrganize` の入力。 */
export interface BulkOrganizeInput {
  /** フォルダの選択の値 (`KEEP_FOLDER_VALUE`、空文字列、フォルダの ID のいずれか)。 */
  selectedFolderId: string;
  /** 文書の今の所属先の ID。所属が無いときは `null`、分からないときは `undefined`。 */
  currentFolderId: string | null | undefined;
  /** 文書の今のタグ。分からないときは `undefined`。 */
  currentTags: readonly string[] | undefined;
  /** すべての文書に追加するタグ (検査と正規化を済ませたもの)。 */
  addTags: readonly string[];
  /** すべての文書から外すタグ (検査と正規化を済ませたもの)。 */
  removeTags: readonly string[];
}

/** 文書 1 件の整理の計画。 */
export interface BulkOrganizePlan {
  /** 整理 API に送る要求。変更が無いときは `null`。 */
  request: OrganizePlan['request'];
  /** この文書を整理できない理由。整理できるときは `null`。 */
  error: string | null;
}

/**
 * 複数の文書の整理のうち、文書 1 件分の要求を組み立てる。
 *
 * タグは、今のタグに追加分を加え、外す分を除いた全体を送る (API はタグを全体で置き換えるため)。
 * 今のタグが分からない文書は、タグを触る場合に限り、整理できない。
 * 付け替え後のタグが上限を超える文書も、整理できない。
 *
 * @param input - 選択した操作と、文書の今の状態。
 * @returns 要求と、整理できない場合の理由。
 */
export function planBulkOrganize(input: BulkOrganizeInput): BulkOrganizePlan {
  const { currentTags, addTags, removeTags } = input;
  const changesTags = addTags.length > 0 || removeTags.length > 0;

  let nextTags: readonly string[] = currentTags ?? [];
  if (changesTags) {
    if (currentTags === undefined) {
      return {
        request: null,
        error: '今のタグが分からないため、タグを付け替えられません。',
      };
    }
    const removed = new Set(removeTags);
    nextTags = [...new Set([...currentTags, ...addTags])].filter(
      (tag) => !removed.has(tag),
    );
    if (nextTags.length > MAX_TAGS_PER_DOCUMENT) {
      return {
        request: null,
        error: `タグは ${MAX_TAGS_PER_DOCUMENT} 件までのため、付けられません。(付け替え後 ${nextTags.length} 件)`,
      };
    }
  }

  const plan = planOrganize({
    selectedFolderId: input.selectedFolderId,
    currentFolderId: input.currentFolderId,
    currentTags: currentTags ?? [],
    nextTags,
  });
  return { request: plan.request, error: null };
}
