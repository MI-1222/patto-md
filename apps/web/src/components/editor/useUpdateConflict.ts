/**
 * 編集画面の更新の競合。最新の本文との統合と、選んだ方法の適用を扱う。
 *
 * @module
 */

import { useCallback, useState } from 'react';
import type { DocumentResponse } from '@patto-md/shared';
import { fetchDocument } from '../../lib/api';
import type { ExistingAttachmentItem } from '../../lib/api/pipeline/update';
import {
  findDanglingAssetReferences,
  remapAssetKeys,
} from '../../lib/merge/assetReferences';
import { mergeAttachments } from '../../lib/merge/mergeAttachments';
import {
  countSeparatorLines,
  hasConflictMarkers,
  mergeText,
  renderMergedText,
} from '../../lib/merge/mergeText';
import {
  startDiff,
  WORKER_MAX_EDIT_LENGTH,
  WORKER_TIMEOUT_MS,
} from '../../lib/revisions/diffClient';
import type { DiffResult } from '../../lib/revisions/diff';

/** 最新の本文の取得を待つ時間の上限 (ミリ秒)。応答が無い間も編集が止まったままにならないようにする。 */
const LATEST_DOCUMENT_FETCH_TIMEOUT_MS = 20_000;

/**
 * 最新の本文の取得に使う `fetch`。
 * 公開文書の応答には、短い間のキャッシュが付く。古い更新日時を受け取ると、統合の後の保存が、再び断られるため、
 * キャッシュを使わずに取得する。
 */
const fetchWithoutCache: typeof fetch = (input, init) =>
  fetch(input, {
    ...init,
    cache: 'no-store',
    signal: AbortSignal.timeout(LATEST_DOCUMENT_FETCH_TIMEOUT_MS),
  });

/** 統合を取り込んだ後に表示する案内。 */
const MERGE_APPLIED_NOTICE =
  '統合した本文を取り込みました。内容を確かめてから、保存してください。';

/** 衝突の印を含む統合を取り込んだ後に表示する案内。 */
const MERGE_APPLIED_WITH_CONFLICT_NOTICE =
  '統合した本文を取り込みました。衝突した箇所には印が入っています。印の行を消して、残す内容を決めてから、保存してください。';

/** 更新の競合の統合の確認の、確認文。 */
const KEEP_MINE_CONFIRM_MESSAGE =
  '最新の本文に加えられた変更が、保存すると失われます。自分の本文で上書きする編集を続けますか？';

/** 最新の本文を採用する確認の、確認文。 */
const USE_LATEST_CONFIRM_MESSAGE =
  '自分の編集が破棄されます。最新の本文を採用しますか？';

/** 統合の元にする、編集中の内容。 */
export interface EditDraft {
  /** 編集の元にした版。 */
  base: DocumentResponse;
  /** 編集中の題名。 */
  title: string;
  /** 編集中の本文。 */
  content: string;
  /** 維持する登録済みの添付。 */
  attachments: ExistingAttachmentItem[];
}

/** 更新が、編集の元にした版の後の更新のために断られたときに、統合の方法を選ばせるための状態。 */
export interface UpdateConflictState {
  /** 取得した最新の文書。取り込むと、編集の元にした版になる。 */
  latest: DocumentResponse;
  /** キーを付け替えた、自分の本文。自分の本文で上書きするときに使う。 */
  mineText: string;
  /** 統合した本文。衝突の印を含みうる。 */
  mergedText: string;
  /** 統合した題名。 */
  mergedTitle: string;
  /** 統合した添付。 */
  mergedAttachments: ExistingAttachmentItem[];
  /** 衝突の数。 */
  conflictCount: number;
  /** 最新の本文から自分の本文への差分。求められなかった場合は `null`。 */
  diff: DiffResult | null;
  /** 題名について知らせる文。 */
  titleNotice: string | null;
  /** 統合した本文と自分の本文が参照する、統合した添付に無いキー。 */
  danglingAssetKeys: string[];
}

/** 統合の方法。 */
export type ConflictResolution = 'merged' | 'mine' | 'latest';

/** 選んだ方法を反映した、編集の内容。 */
export interface ResolvedDraft extends EditDraft {
  /** 追加した画像を破棄するか。 */
  discardsNewFiles: boolean;
}

/**
 * 最新の文書と編集中の内容を統合する。
 *
 * 本文は、編集の元にした版、自分の編集後の本文、最新の本文の 3 つで統合する。
 * 題名は、自分が変更していれば自分のものを、していなければ最新のものを使う。
 * 添付は、最新の一覧から、自分が外したものだけを除く。
 *
 * @param latest - 最新の文書。
 * @param draft - 編集中の内容。
 * @returns 差分を除く、統合の状態。
 */
function mergeWithLatest(
  latest: DocumentResponse,
  { base, title, content, attachments }: EditDraft,
): Omit<UpdateConflictState, 'diff'> {
  // 有効期限の延長などで、最新の側が添付のキーを付け替えている場合に備えて、自分の本文の参照も付け替える。
  const mineText = remapAssetKeys(
    content,
    base.attachments,
    latest.attachments,
  );
  const merge = mergeText(base.content, mineText, latest.content);
  const mergedAttachments = mergeAttachments({
    base: base.attachments,
    mine: attachments,
    theirs: latest.attachments,
  });
  const mergedText = renderMergedText(merge);
  const isMineTitleChanged = title !== base.title;
  const isLatestTitleChanged = latest.title !== base.title;
  let titleNotice: string | null = null;
  if (isMineTitleChanged && isLatestTitleChanged && title !== latest.title) {
    titleNotice = `タイトルは、自分の編集を残します。最新のタイトルは「${latest.title}」です。`;
  } else if (!isMineTitleChanged && isLatestTitleChanged) {
    titleNotice = 'タイトルは、最新のタイトルに更新します。';
  }

  return {
    latest,
    mineText,
    mergedText,
    mergedTitle: isMineTitleChanged ? title : latest.title,
    mergedAttachments,
    conflictCount: merge.segments.filter(
      (segment) => segment.kind === 'conflict',
    ).length,
    titleNotice,
    // 統合した本文と、自分の本文のどちらを保存しても、添付の無い参照を知らせられるようにする。
    danglingAssetKeys: [
      ...new Set([
        ...findDanglingAssetReferences(mergedText, mergedAttachments),
        ...findDanglingAssetReferences(mineText, mergedAttachments),
      ]),
    ],
  };
}

/** 取り込んだ衝突の印の検査の状態。 */
interface ImportedConflict {
  /**
   * 衝突を取り込んだ直後の、衝突の印を除いた区切りの行 (`=======`) の数。検査をやめた後は `null`。
   * 利用者が開始と終了の行だけを消した場合に、残った区切りの行を、印の消し忘れとして検出する基準にする。
   */
  separatorBaseline: number | null;
}

/** `useUpdateConflict` の引数。 */
export interface UseUpdateConflictOptions {
  /** 編集する文書の ID。 */
  documentId: string;
  /** API のベース URL。 */
  apiBaseUrl?: string;
  /** 編集中の本文。取り込んだ衝突の印が残っているかを調べる。 */
  markdownContent: string;
}

/**
 * 更新の競合の、最新の本文の取得、統合、衝突の印の検査を扱う。
 *
 * 編集の内容は呼び出し側が持ち、`resolve` の戻り値を反映する。
 * `mine` と `latest` は、確認の画面で取りやめると、何も反映せずにパネルを残す。
 * 題名は、自分が変更していれば自分のものを、していなければ最新のものを使う。
 * 添付は、最新の一覧から、自分が外したものだけを除く。
 *
 * `open` で取得と統合を行い、`resolve` で選んだ内容を返す。
 *
 * ```mermaid
 * flowchart TD
 *   Open["open"] --> Fetch["最新の本文を取得<br>（キャッシュを使わない）"]
 *   Fetch -- "失敗、認可されない" --> Error["エラーの文言を返す"]
 *   Fetch -- 成功 --> Merge["3 つの本文を統合し、<br>差分を計算する"]
 *   Merge --> Choice{"パネルの操作"}
 *   Choice -- "resolve の merged" --> Merged["統合した本文、題名、添付<br>（衝突の印が残る間は<br>hasUnresolvedConflict が true）"]
 *   Choice -- "resolve の mine" --> Mine["自分の本文と、<br>統合した題名、添付"]
 *   Choice -- "resolve の latest" --> Latest["最新の内容<br>（追加した画像は破棄）"]
 *   Choice -- close --> Closed["何も反映しない"]
 * ```
 *
 * @param options - 対象の文書と、編集中の本文。
 * @returns 競合の状態と操作。
 */
export function useUpdateConflict({
  documentId,
  apiBaseUrl,
  markdownContent,
}: UseUpdateConflictOptions) {
  /** 更新の競合の最新の本文を取得し、統合を計算している間か。 */
  const [isOpening, setIsOpening] = useState<boolean>(false);
  /** 更新の競合の統合の状態。競合が無ければ `null`。 */
  const [conflict, setConflict] = useState<UpdateConflictState | null>(null);
  /** 統合を取り込んだ後の案内。 */
  const [mergeNotice, setMergeNotice] = useState<string | null>(null);
  /** 衝突の印を含む統合を取り込んだ場合の、検査の状態。取り込んでいなければ `null`。 */
  const [imported, setImported] = useState<ImportedConflict | null>(null);

  /** 取り込んだ衝突の印が、本文に残っているか。残る間は、呼び出し側が保存を止める。 */
  const hasUnresolvedConflict =
    imported !== null &&
    (hasConflictMarkers(markdownContent) ||
      (imported.separatorBaseline !== null &&
        countSeparatorLines(markdownContent) > imported.separatorBaseline));

  // 印を解消したら、区切りの行の検査を止める。解消の後に書いた見出しの下線を、印と取り違えないためである。
  // 開始と終了の行の検査は、印が戻された場合に備えて残す。
  if (
    imported !== null &&
    imported.separatorBaseline !== null &&
    !hasUnresolvedConflict
  ) {
    setImported({ separatorBaseline: null });
  }

  /**
   * 最新の本文を取得し、統合の方法を選べるようにする。
   *
   * @param token - 更新に使った認可トークン。トークンを持たない所有者は `undefined`。
   * @param draft - 編集中の内容。
   * @returns 失敗した場合はエラーのメッセージ、成功した場合は `null`。
   */
  const open = useCallback(
    async (
      token: string | undefined,
      draft: EditDraft,
    ): Promise<string | null> => {
      setIsOpening(true);
      try {
        // トークンがある場合は、Cookie の閲覧用の認可と混ざらないよう、トークンだけで取得する。
        const { document: latest } = await fetchDocument(
          documentId,
          apiBaseUrl,
          fetchWithoutCache,
          token
            ? { token, omitCredentials: true, allowMasked: true }
            : { includeCredentials: true, allowMasked: true },
        );
        if (latest.isProtected) {
          throw new Error('最新の本文の取得が認可されませんでした。');
        }

        const merged = mergeWithLatest(latest, draft);

        // 差分が大きすぎる場合は、差分を示さずに、統合の方法だけを選ばせる。
        let diff: DiffResult | null = null;
        try {
          diff = await startDiff(latest.content, merged.mineText, {
            deferWordDiff: true,
            // Web Worker で計算するため、履歴の画面と同じ上限にする。
            maxEditLength: WORKER_MAX_EDIT_LENGTH,
            timeoutMs: WORKER_TIMEOUT_MS,
          }).result;
        } catch {
          diff = null;
        }

        setConflict({ ...merged, diff });
        return null;
      } catch (error) {
        console.error('最新の本文の取得エラー:', error);
        const detail =
          error instanceof Error ? error.message : '原因は不明です。';
        return `編集の開始後に文書が更新されていたため、保存できませんでした。最新の本文の取得にも失敗しました。${detail}`;
      } finally {
        setIsOpening(false);
      }
    },
    [documentId, apiBaseUrl],
  );

  /**
   * 統合の方法を確定し、パネルを閉じる。
   *
   * @param resolution - 選んだ方法。
   * @returns 編集へ反映する内容。競合が無い場合と、確認で取りやめた場合は `null`。
   */
  const resolve = (resolution: ConflictResolution): ResolvedDraft | null => {
    if (!conflict) {
      return null;
    }
    if (resolution === 'mine' && !window.confirm(KEEP_MINE_CONFIRM_MESSAGE)) {
      return null;
    }
    if (
      resolution === 'latest' &&
      !window.confirm(USE_LATEST_CONFIRM_MESSAGE)
    ) {
      return null;
    }

    const { latest } = conflict;
    const hasMarkers = resolution === 'merged' && conflict.conflictCount > 0;
    setImported(
      hasMarkers
        ? {
            separatorBaseline:
              countSeparatorLines(conflict.mergedText) - conflict.conflictCount,
          }
        : null,
    );
    if (resolution === 'merged') {
      setMergeNotice(
        hasMarkers ? MERGE_APPLIED_WITH_CONFLICT_NOTICE : MERGE_APPLIED_NOTICE,
      );
    } else {
      setMergeNotice(null);
    }
    setConflict(null);

    if (resolution === 'latest') {
      return {
        base: latest,
        title: latest.title,
        content: latest.content,
        attachments: latest.attachments,
        discardsNewFiles: true,
      };
    }
    // 題名は、自分が変更していなければ最新のものを使う。
    // 添付は、最新の側で外されたものと、付け替えられたキーを、自分の本文で上書きしても反映する。
    return {
      base: latest,
      title: conflict.mergedTitle,
      content:
        resolution === 'merged' ? conflict.mergedText : conflict.mineText,
      attachments: conflict.mergedAttachments,
      discardsNewFiles: false,
    };
  };

  /** 統合の方法を選ばずに、パネルを閉じる。 */
  const close = () => setConflict(null);

  /** 保存の開始時に、パネルと取り込みの案内を消す。 */
  const dismiss = useCallback(() => {
    setConflict(null);
    setMergeNotice(null);
  }, []);

  return {
    /** 更新の競合の統合の状態。競合が無ければ `null`。 */
    conflict,
    /** 最新の本文を取得し、統合を計算している間か。 */
    isOpening,
    /** 統合を取り込んだ後の案内。無ければ `null`。 */
    mergeNotice,
    hasUnresolvedConflict,
    open,
    resolve,
    close,
    dismiss,
  };
}
