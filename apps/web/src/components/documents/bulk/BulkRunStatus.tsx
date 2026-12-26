import { useEffect, useRef, useState, type FC } from 'react';
import { compactButtonClass } from '../classes';
import type { BulkRunFailure, BulkRunTarget } from './useBulkRun';

/** 一括の処理の状況の表示の `props` 定義。 */
export interface BulkRunStatusProps {
  /** 処理中の進捗。処理中でなければ `null`。 */
  progress: { completed: number; total: number } | null;
  /** 直近の処理で失敗した文書。 */
  failures: readonly BulkRunFailure<BulkRunTarget>[];
  /** これまでに成功した件数。 */
  succeededCount: number;
  /** 回数の上限で待っている間の情報。待っていなければ `null` か省略。 */
  rateLimitWait?: { seconds: number; startedAt: number } | null;
  /** 待機の表示の「中止する」を押したときに呼ぶ。 */
  onCancel?: () => void;
}

/** 回数の上限で待っていることと、残りの秒数、中止の操作を示す。 */
const RateLimitWaitNotice: FC<{
  wait: { seconds: number; startedAt: number };
  onCancel?: () => void;
}> = ({ wait, onCancel }) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [wait]);
  const remainingSeconds = Math.max(
    0,
    Math.ceil((wait.startedAt + wait.seconds * 1000 - now) / 1000),
  );

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-warning">
      {/* 秒数は毎秒変わるため、読み上げの対象から外し、文言だけを伝える。 */}
      <p role="status">
        実行回数の上限に達したため、少し待ってから続けます。
        <span aria-hidden="true">(あと {remainingSeconds} 秒)</span>
      </p>
      {onCancel && (
        <button
          type="button"
          onClick={onCancel}
          className={compactButtonClass('default')}
        >
          中止する
        </button>
      )}
    </div>
  );
};

/** `BulkPaceNotice` の `props` 定義。 */
export interface BulkPaceNoticeProps {
  /** 操作の名前 (「延長」「削除」)。 */
  operation: string;
  /** 対象の件数。 */
  count: number;
  /** API が、時間の枠ごとに受け付ける件数。 */
  limit: number;
  /** 回数を数える時間の枠 (秒)。 */
  windowSeconds: number;
}

/**
 * 対象が API の回数の上限を超えるとき、途中で待ち時間が入ることを、実行の前に知らせる。
 *
 * 上限以下の件数では、何も表示しない。待つのは、上限に達するたびの 1 枠分で、目安の分数は枠の数から求める。
 */
export const BulkPaceNotice: FC<BulkPaceNoticeProps> = ({
  operation,
  count,
  limit,
  windowSeconds,
}) => {
  if (count <= limit) return null;
  const waitMinutes = Math.ceil(
    ((Math.ceil(count / limit) - 1) * windowSeconds) / 60,
  );
  return (
    <p className="text-xs text-fg-muted">
      {operation}は 1 分に {limit} 件までのため、{count}{' '}
      件では途中で待ち時間が入ります (目安は約 {waitMinutes}{' '}
      分)。待ち時間は自動で進み、途中で中止もできます。
    </p>
  );
};

/** 失敗の一覧に出す件数の上限。 */
const MAX_LISTED_FAILURES = 10;

/**
 * 一括の処理の状況 (進捗、失敗した文書の一覧) を表示する。
 *
 * 進捗は `role="status"`、失敗は `role="alert"` で伝える。処理が終わって失敗が残ると、
 * 失敗の表示へフォーカスを移す (処理中は、押したボタンも入力欄も無効になるため)。
 *失敗が一部だけの場合は、成功した件数も示し、
 * 失敗した分だけを再試行できることを案内する。
 */
export const BulkRunStatus: FC<BulkRunStatusProps> = ({
  progress,
  failures,
  succeededCount,
  rateLimitWait = null,
  onCancel,
}) => {
  const failureRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (failures.length > 0) failureRef.current?.focus();
  }, [failures]);

  return (
    <>
      {rateLimitWait !== null && (
        <RateLimitWaitNotice wait={rateLimitWait} onCancel={onCancel} />
      )}
      {progress !== null && (
        <p role="status" className="text-xs text-fg-muted">
          {progress.completed} / {progress.total} 件を処理しました。
        </p>
      )}
      {failures.length > 0 && (
        <div
          ref={failureRef}
          role="alert"
          tabIndex={-1}
          className="space-y-1.5 text-sm text-danger outline-none"
        >
          <p>
            {failures.length} 件に失敗しました。
            {succeededCount > 0
              ? `(${succeededCount} 件は完了済みです。失敗した分だけを再試行できます。)`
              : ''}
          </p>
          <ul className="max-h-40 space-y-1 overflow-y-auto text-xs">
            {failures.slice(0, MAX_LISTED_FAILURES).map((failure) => (
              <li key={failure.target.id}>
                <span className="font-medium">「{failure.target.title}」</span>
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
};
