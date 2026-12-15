import type { FC } from 'react';
import type { BulkRunFailure, BulkRunTarget } from './useBulkRun';

/** 一括の処理の状況の表示の `props` 定義。 */
export interface BulkRunStatusProps {
  /** 処理中の進捗。処理中でなければ `null`。 */
  progress: { completed: number; total: number } | null;
  /** 直近の処理で失敗した文書。 */
  failures: readonly BulkRunFailure<BulkRunTarget>[];
  /** これまでに成功した件数。 */
  succeededCount: number;
}

/** 失敗の一覧に出す件数の上限。 */
const MAX_LISTED_FAILURES = 10;

/**
 * 一括の処理の状況 (進捗、失敗した文書の一覧) を表示する。
 *
 * 進捗は `role="status"`、失敗は `role="alert"` で伝える。失敗が一部だけの場合は、成功した件数も示し、
 * 失敗した分だけをやり直せることを案内する。
 */
export const BulkRunStatus: FC<BulkRunStatusProps> = ({
  progress,
  failures,
  succeededCount,
}) => (
  <>
    {progress !== null && (
      <p role="status" className="text-xs text-neutral-400">
        {progress.completed} / {progress.total} 件を処理しました。
      </p>
    )}
    {failures.length > 0 && (
      <div role="alert" className="space-y-1.5 text-sm text-red-400">
        <p>
          {failures.length} 件に失敗しました。
          {succeededCount > 0
            ? `(${succeededCount} 件は完了済みです。失敗した分だけをやり直せます。)`
            : ''}
        </p>
        <ul className="max-h-40 space-y-1 overflow-y-auto text-xs">
          {failures.slice(0, MAX_LISTED_FAILURES).map((failure) => (
            <li key={failure.target.id}>
              <span className="font-medium text-red-300">
                「{failure.target.title}」
              </span>
              {failure.error}
            </li>
          ))}
          {failures.length > MAX_LISTED_FAILURES && (
            <li>ほか {failures.length - MAX_LISTED_FAILURES} 件</li>
          )}
        </ul>
      </div>
    )}
  </>
);
