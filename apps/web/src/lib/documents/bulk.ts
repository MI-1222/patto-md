import { ApiError } from '../api/client';
import { getErrorMessage } from '../api/errors';

/** 一括の処理で、文書 1 件ごとに記録する結果。 */
export interface BulkItemResult<T> {
  /** 処理した対象。 */
  target: T;
  /** 失敗した場合の説明。成功した場合は `null`。 */
  error: string | null;
}

/** `runBulk` の設定。 */
export interface RunBulkOptions {
  /** 同時に処理する数。既定は 3。 */
  concurrency?: number;
  /** 1 件の処理が終わるたびに呼ぶ。完了した数と全体の数を渡す。回数の上限で待ってやり直す分は、数えない。 */
  onProgress?: (completed: number, total: number) => void;
  /**
   * 回数の上限 (429) で、処理を止めて待つとき、待ち始めに待つ秒数を、待ち終えたときに `null` を渡して呼ぶ。
   * 待つ間は、すべての処理を止める。
   */
  onRateLimitWait?: (waitSeconds: number | null) => void;
  /**
   * 中止の合図。中止すると、新しい対象を始めず、待機も打ち切る。
   * 始めていない対象は、`RUN_ABORTED_MESSAGE` の失敗として返す。実行中の処理は、終わるまで待つ。
   */
  signal?: AbortSignal;
  /** 同じ対象を、回数の上限でやり直す最大の回数。既定は 5。 */
  maxRateLimitRetries?: number;
  /** 待つ処理。テストで差し替える。既定は `setTimeout` で、中止の合図で早めに終える。 */
  sleep?: (milliseconds: number, signal?: AbortSignal) => Promise<void>;
}

/** 中止したために処理しなかった対象の、失敗の説明。 */
export const RUN_ABORTED_MESSAGE = '中止したため、処理していません。';

/** 回数の上限で断られたとき、やり直せるまでの秒数が示されなかった場合に待つ秒数。 */
const DEFAULT_RATE_LIMIT_WAIT_SECONDS = 60;

/** 回数の上限で待つ秒数の上限。示された秒数が極端に長くても、この秒数までしか待たない。 */
const MAX_RATE_LIMIT_WAIT_SECONDS = 120;

/** 同じ対象を、回数の上限でやり直す回数の既定値。 */
const DEFAULT_MAX_RATE_LIMIT_RETRIES = 5;

/** 既定の待ち方。中止の合図があれば、その時点で終える。 */
function defaultSleep(
  milliseconds: number,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, milliseconds);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * 例外が回数の上限 (429) による断りなら、待つ秒数を返す。
 *
 * 秒数が示されなければ既定の秒数とし、極端な値は 1 秒から上限の秒数までに収める。
 * 429 は、処理を始める前に断るため、やり直しても二重に実行されない。
 *
 * @param error - 捕まえた例外。
 * @returns 待つ秒数。回数の上限による断りでなければ `null`。
 */
function getRateLimitWaitSeconds(error: unknown): number | null {
  if (!(error instanceof ApiError) || error.status !== 429) {
    return null;
  }
  const seconds = error.retryAfterSeconds ?? DEFAULT_RATE_LIMIT_WAIT_SECONDS;
  return Math.min(Math.max(seconds, 1), MAX_RATE_LIMIT_WAIT_SECONDS);
}

/** 一括の処理の同時実行数の既定値。API への負荷と待ち時間の釣り合いで 3 にしている。 */
const DEFAULT_BULK_CONCURRENCY = 3;

/** 失敗の理由を読み取れないときの説明。 */
const UNKNOWN_FAILURE_MESSAGE = '原因が分からない失敗が起きました。';

/**
 * 例外から、利用者に見せる失敗の説明を取り出す。
 *
 * @param error - 捕まえた例外。
 * @returns 説明。読み取れない場合は既定の文言。
 */
export function describeBulkError(error: unknown): string {
  return getErrorMessage(error, UNKNOWN_FAILURE_MESSAGE);
}

/**
 * 複数の対象に同じ処理を行い、対象ごとの成否を集める。
 *
 * 1 件が失敗しても、残りの対象の処理は続ける。同時に動かす数は `concurrency` で抑え、
 * 結果は対象の並びと同じ順序で返す。
 *
 * 回数の上限 (429) で断られた対象は、失敗にせず、示された秒数だけ全体を止めて待ち、同じ対象をやり直す。
 * 待つ間の通知は `onRateLimitWait` で行い、`signal` で中止できる。やり直しが `maxRateLimitRetries` を超えた場合は、
 * その断りを失敗として記録する。
 *
 * @param targets - 処理する対象。
 * @param worker - 1 件の処理。失敗は例外で表す。
 * @param options - 同時実行数、通知、中止の合図、待ち方。
 * @returns 対象ごとの結果。
 */
export async function runBulk<T>(
  targets: readonly T[],
  worker: (target: T) => Promise<void>,
  options: RunBulkOptions = {},
): Promise<BulkItemResult<T>[]> {
  const {
    concurrency = DEFAULT_BULK_CONCURRENCY,
    onProgress,
    onRateLimitWait,
    signal,
    maxRateLimitRetries = DEFAULT_MAX_RATE_LIMIT_RETRIES,
    sleep = defaultSleep,
  } = options;
  const results: BulkItemResult<T>[] = targets.map((target) => ({
    target,
    error: null,
  }));
  /** まだ始めていない対象の番号。やり直しの対象は、先頭へ戻す。 */
  const pending = targets.map((_, index) => index);
  const retryCounts = targets.map(() => 0);
  let completed = 0;
  /** 回数の上限で全体を止めている間の待機。止めていなければ `null`。 */
  let pause: Promise<void> | null = null;

  const startPause = (seconds: number): void => {
    if (pause !== null) return;
    onRateLimitWait?.(seconds);
    pause = sleep(seconds * 1000, signal).then(() => {
      pause = null;
      onRateLimitWait?.(null);
    });
  };

  const runLane = async (): Promise<void> => {
    while (signal?.aborted !== true) {
      if (pause !== null) {
        await pause;
        continue;
      }
      const index = pending.shift();
      if (index === undefined) return;
      try {
        await worker(targets[index]);
      } catch (error) {
        const waitSeconds = getRateLimitWaitSeconds(error);
        if (waitSeconds !== null && retryCounts[index] < maxRateLimitRetries) {
          retryCounts[index]++;
          pending.unshift(index);
          startPause(waitSeconds);
          continue;
        }
        results[index] = {
          target: targets[index],
          error: describeBulkError(error),
        };
      }
      completed++;
      onProgress?.(completed, targets.length);
    }
  };

  const laneCount = Math.max(1, Math.min(concurrency, targets.length));
  await Promise.all(Array.from({ length: laneCount }, runLane));
  for (const index of pending) {
    results[index] = { target: targets[index], error: RUN_ABORTED_MESSAGE };
  }
  return results;
}
