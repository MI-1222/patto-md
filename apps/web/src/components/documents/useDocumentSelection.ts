/**
 * 文書一覧の、一括の操作のための選択。
 *
 * @module
 */

import { useState } from 'react';
import type { DocumentListItem, DocumentListResponse } from '@patto-md/shared';

/**
 * 一覧の文書の選択を扱う。一覧から外れた文書は、選択からも外す。
 *
 * @param list - 表示中の一覧の応答。応答が無ければ `null`。
 * @param visibleDocs - 検索での絞り込みの後に、画面に出ている文書。
 * @returns 選択の状態と操作。`selectedDocs` は、画面に出ていて選択している文書。
 */
export function useDocumentSelection(
  list: DocumentListResponse | null,
  visibleDocs: DocumentListItem[],
) {
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  /** 選択 (`selectedIds`) を最後に整理した時点の、一覧の応答。 */
  const [selectionList, setSelectionList] = useState(list);

  // 一覧から外れた文書 (ページや絞り込みの切り替え) は、描画の途中で選択から外す。
  // 比較には文書の配列を使わない。応答が無い間は描画ごとに別の空配列になり、更新が止まらないため。
  if (selectionList !== list) {
    setSelectionList(list);
    const listedIds = new Set(list?.items.map((doc) => doc.id));
    setSelectedIds((previous) => {
      const next = new Set([...previous].filter((id) => listedIds.has(id)));
      return next.size === previous.size ? previous : next;
    });
  }

  /** 画面に出ていて、選択している文書。検索で隠れた文書は含めない。 */
  const selectedDocs = visibleDocs.filter((doc) => selectedIds.has(doc.id));

  /** 文書の選択を切り替える。 */
  const toggle = (documentId: string) => {
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (!next.delete(documentId)) next.add(documentId);
      return next;
    });
  };

  /** 画面に出ている文書をすべて選ぶ。すべて選んでいる場合は、すべて解除する。 */
  const toggleAll = () => {
    setSelectedIds(
      selectedDocs.length === visibleDocs.length
        ? new Set()
        : new Set(visibleDocs.map((doc) => doc.id)),
    );
  };

  /** すべての選択を解除する。 */
  const clear = () => setSelectedIds(new Set());

  return {
    /** 選択している文書の ID。検索で隠れた文書も含む。 */
    selectedIds,
    selectedDocs,
    toggle,
    toggleAll,
    clear,
  };
}
