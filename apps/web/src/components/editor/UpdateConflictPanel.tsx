import { useEffect, useRef, type FC } from 'react';
import { formatDateTime } from '../../lib/format/dateTime';
import type { DiffResult } from '../../lib/revisions/diff';
import { TOUCH_TARGET_CLASS } from '../ui/classes';
import { RevisionDiffView } from '../revisions/RevisionDiffView';

/** `UpdateConflictPanel` のプロパティ定義。 */
export interface UpdateConflictPanelProps {
  /** 最新の本文が保存された日時 (ISO 8601)。 */
  latestUpdatedAt: string;
  /** 統合に、自動では解消できない衝突があるか。 */
  hasConflict: boolean;
  /** 自動では解消できない衝突の数。 */
  conflictCount: number;
  /**
   * 最新の本文から自分の本文への差分。
   * 差分が大きすぎて求められなかった場合は `null` とし、差分を表示しない。
   */
  diff: DiffResult | null;
  /** 題名について利用者へ知らせる文。知らせることが無ければ `null`。 */
  titleNotice: string | null;
  /** 本文 (統合した本文と自分の本文) が参照していて、統合した添付に無いキー。 */
  danglingAssetKeys: readonly string[];
  /** 統合した本文を、編集欄へ取り込むときに呼ぶ。 */
  onApplyMerged: () => void;
  /** 自分の本文で、最新の本文を上書きする編集を続けるときに呼ぶ。 */
  onKeepMine: () => void;
  /** 最新の本文を採用し、自分の編集を破棄するときに呼ぶ。 */
  onUseLatest: () => void;
  /** 何も選ばずに閉じるときに呼ぶ。 */
  onClose: () => void;
}

/**
 * 文書の更新が、編集の元にした版の後に他の更新があったために断られたとき、統合の方法を選ばせるパネル。
 *
 * 最新の本文と自分の編集の差分を示し、統合した本文の取り込み、自分の本文での上書き、最新の本文の採用のいずれかを選ばせる。
 * 表示されたときに、見出しへフォーカスを移し、支援技術にも知らせる。
 * 統合の方法を選ぶか閉じるまでの間、編集は止める (呼び出し側の責務)。
 */
export const UpdateConflictPanel: FC<UpdateConflictPanelProps> = ({
  latestUpdatedAt,
  hasConflict,
  conflictCount,
  diff,
  titleNotice,
  danglingAssetKeys,
  onApplyMerged,
  onKeepMine,
  onUseLatest,
  onClose,
}) => {
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  return (
    <section
      aria-labelledby="update-conflict-heading"
      data-update-conflict
      className="space-y-4 rounded-lg border border-warning/40 bg-warning/10 p-4 text-sm text-amber-100"
    >
      <div className="space-y-2">
        <h3
          id="update-conflict-heading"
          ref={headingRef}
          tabIndex={-1}
          className="text-base font-semibold text-amber-200 focus:outline-none"
        >
          編集の開始後に、文書が更新されています
        </h3>
        <p className="leading-relaxed text-neutral-300">
          {formatDateTime(latestUpdatedAt)}{' '}
          に、他の更新が保存されました。自分の編集と最新の本文の差分を確かめ、統合の方法を選んでください。選ぶか閉じるまで、編集はできません。
        </p>
        {hasConflict ? (
          <p className="leading-relaxed text-amber-200" data-conflict-summary>
            自動では統合できない箇所が {conflictCount}{' '}
            件あります。取り込むと、本文に
            <code className="mx-1 rounded bg-neutral-800 px-1">
              {'<<<<<<<'}
            </code>
            <code className="mx-1 rounded bg-neutral-800 px-1">=======</code>
            <code className="mx-1 rounded bg-neutral-800 px-1">
              {'>>>>>>>'}
            </code>
            の印が入ります。印を解消するまで、保存はできません。
          </p>
        ) : (
          <p className="leading-relaxed text-neutral-300" data-conflict-summary>
            重なる変更はなく、自動で統合できます。取り込んだ内容を確かめてから、保存してください。
          </p>
        )}
        {titleNotice && (
          <p className="leading-relaxed text-neutral-300" data-title-notice>
            {titleNotice}
          </p>
        )}
        {danglingAssetKeys.length > 0 && (
          <div data-dangling-assets>
            <p className="leading-relaxed text-amber-200">
              本文が参照している次の画像は、統合後の添付に無いため、このまま保存すると表示されません。
            </p>
            <ul className="mt-1 list-inside list-disc font-mono text-xs break-all text-neutral-300">
              {danglingAssetKeys.map((key) => (
                <li key={key}>{key}</li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <details
        open
        className="rounded-lg border border-neutral-800 bg-neutral-950/60"
      >
        <summary className="cursor-pointer px-3 py-2 text-xs font-medium text-fg max-sm:py-3.5 pointer-coarse:py-3.5">
          最新の本文と自分の編集の差分
        </summary>
        <div className="max-h-96 overflow-auto p-2">
          {diff === null ? (
            <p className="p-2 text-xs text-neutral-400" data-diff-unavailable>
              差分を表示できませんでした。
            </p>
          ) : (
            <>
              <p
                className="px-2 pb-2 text-xs text-neutral-400"
                data-diff-legend
              >
                赤 (−) の行は最新の本文、緑 (+) の行は自分の編集です。
              </p>
              <RevisionDiffView
                oldLabel="最新の本文"
                newLabel="自分の編集"
                result={diff}
                mode="unified"
              />
            </>
          )}
        </div>
      </details>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onApplyMerged}
          className={`${TOUCH_TARGET_CLASS} rounded-control bg-primary px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-primary-hover`}
        >
          統合した本文を編集欄へ取り込む
        </button>
        <button
          type="button"
          onClick={onKeepMine}
          className={`${TOUCH_TARGET_CLASS} rounded-control border border-line-strong px-3 py-2 text-xs font-medium text-fg transition-colors hover:bg-surface-strong`}
        >
          自分の本文で上書きする
        </button>
        <button
          type="button"
          onClick={onUseLatest}
          className={`${TOUCH_TARGET_CLASS} rounded-control border border-line-strong px-3 py-2 text-xs font-medium text-fg transition-colors hover:bg-surface-strong`}
        >
          最新の本文を採用する (自分の編集を破棄)
        </button>
        <button
          type="button"
          onClick={onClose}
          className={`${TOUCH_TARGET_CLASS} rounded-control px-3 py-2 text-xs font-medium text-fg-muted transition-colors hover:text-fg`}
        >
          閉じる
        </button>
      </div>
    </section>
  );
};
