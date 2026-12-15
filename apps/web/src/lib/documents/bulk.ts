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
  /** 1 件の処理が終わるたびに呼ぶ。完了した数と全体の数を渡す。 */
  onProgress?: (completed: number, total: number) => void;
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
  return error instanceof Error && error.message
    ? error.message
    : UNKNOWN_FAILURE_MESSAGE;
}

/**
 * 複数の対象に同じ処理を行い、対象ごとの成否を集める。
 *
 * 1 件が失敗しても、残りの対象の処理は続ける。同時に動かす数は `concurrency` で抑え、
 * 結果は対象の並びと同じ順序で返す。
 *
 * @param targets - 処理する対象。
 * @param worker - 1 件の処理。失敗は例外で表す。
 * @param options - 同時実行数と進捗の通知。
 * @returns 対象ごとの結果。
 */
export async function runBulk<T>(
  targets: readonly T[],
  worker: (target: T) => Promise<void>,
  options: RunBulkOptions = {},
): Promise<BulkItemResult<T>[]> {
  const { concurrency = DEFAULT_BULK_CONCURRENCY, onProgress } = options;
  const results: BulkItemResult<T>[] = targets.map((target) => ({
    target,
    error: null,
  }));
  let nextIndex = 0;
  let completed = 0;

  const runLane = async (): Promise<void> => {
    while (nextIndex < targets.length) {
      const index = nextIndex++;
      try {
        await worker(targets[index]);
      } catch (error) {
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
  return results;
}
