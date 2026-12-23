import { useCallback, useRef, useState } from 'react';
import { runBulk } from '../../../lib/documents/bulk';

/** 一括の処理の対象に必要な項目。 */
export interface BulkRunTarget {
  /** 文書の ID。 */
  id: string;
  /** 文書の題名。失敗の一覧に出す。 */
  title: string;
}

/** 失敗した文書 1 件の記録。 */
export interface BulkRunFailure<T extends BulkRunTarget> {
  /** 失敗した文書。 */
  target: T;
  /** 失敗の説明。 */
  error: string;
}

/** `useBulkRun` の戻り値。 */
export interface BulkRunState<T extends BulkRunTarget> {
  /** 処理が済んでいない文書。最初は対象のすべてで、失敗した文書だけが残る。 */
  remaining: readonly T[];
  /** 直近の処理で失敗した文書。 */
  failures: readonly BulkRunFailure<T>[];
  /** これまでに成功した件数。 */
  succeededCount: number;
  /**
   * 処理中か。すべて成功して終わった後も、呼び出し側が一覧を取り直すまでの間、真のままにして送信中の状態を保つ。
   * 失敗が残った場合は、偽に戻す。
   */
  isRunning: boolean;
  /** 処理中の進捗。処理中でなければ `null`。 */
  progress: { completed: number; total: number } | null;
  /**
   * 回数の上限 (429) で待っている間の情報。待っていなければ `null`。
   * 待つ秒数と、待ち始めた時刻 (ミリ秒) を持つ。残りの秒数は、表示の側で数える。
   */
  rateLimitWait: { seconds: number; startedAt: number } | null;
  /** 残りの文書を処理する。すべて成功した場合に `true` を返す。 */
  run: () => Promise<boolean>;
  /**
   * 処理を中止する。待機を打ち切り、始めていない文書は失敗として残す。実行中の要求は、終わるまで待つ。
   * 中止した後も、`run` でその文書だけをやり直せる。
   */
  cancel: () => void;
}

/**
 * 複数の文書への一括の操作を実行し、成否を記録する。同時に動かす数は `runBulk` の既定に従う。
 *
 * 失敗した文書は `remaining` に残り、もう一度 `run` を呼ぶと、その文書だけをやり直す。
 * 成功した文書は、やり直しの対象に含めない (削除や再公開を二重に行わないため)。
 * 回数の上限 (429) で断られた場合は、`Retry-After` の秒数だけ待ってから、自動で続ける (`runBulk`)。待つ間は `rateLimitWait` で知らせ、`cancel` で中止できる。
 *
 * @param targets - 対象の文書。
 * @param runOne - 文書 1 件の処理。失敗は例外で表す。
 * @returns 処理の状態と、実行の関数。
 */
export function useBulkRun<T extends BulkRunTarget>(
  targets: readonly T[],
  runOne: (target: T) => Promise<void>,
): BulkRunState<T> {
  const [remaining, setRemaining] = useState<readonly T[]>(targets);
  const [failures, setFailures] = useState<readonly BulkRunFailure<T>[]>([]);
  const [succeededCount, setSucceededCount] = useState(0);
  const [isRunning, setIsRunning] = useState(false);
  const [progress, setProgress] = useState<BulkRunState<T>['progress']>(null);
  const [rateLimitWait, setRateLimitWait] =
    useState<BulkRunState<T>['rateLimitWait']>(null);
  /** 実行中の処理の中止の合図。実行中でなければ `null`。 */
  const abortControllerRef = useRef<AbortController | null>(null);
  /** 処理の関数は、呼ぶ時点の最新を使う。 */
  const runOneRef = useRef(runOne);
  runOneRef.current = runOne;

  const run = useCallback(async (): Promise<boolean> => {
    setIsRunning(true);
    setFailures([]);
    setProgress({ completed: 0, total: remaining.length });
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const results = await runBulk(
      remaining,
      (target) => runOneRef.current(target),
      {
        onProgress: (completed, total) => setProgress({ completed, total }),
        onRateLimitWait: (seconds) =>
          setRateLimitWait(
            seconds === null ? null : { seconds, startedAt: Date.now() },
          ),
        signal: controller.signal,
      },
    );
    abortControllerRef.current = null;
    setRateLimitWait(null);
    const failed = results.flatMap((result) =>
      result.error === null
        ? []
        : [{ target: result.target, error: result.error }],
    );
    setSucceededCount((count) => count + results.length - failed.length);
    setRemaining(failed.map((failure) => failure.target));
    setFailures(failed);
    setProgress(null);
    if (failed.length === 0) return true;
    setIsRunning(false);
    return false;
  }, [remaining]);

  const cancel = useCallback(() => abortControllerRef.current?.abort(), []);

  return {
    remaining,
    failures,
    succeededCount,
    isRunning,
    progress,
    rateLimitWait,
    run,
    cancel,
  };
}
