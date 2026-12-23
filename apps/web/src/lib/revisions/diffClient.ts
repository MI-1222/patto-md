/**
 * 差分の計算を Web Worker で行うクライアント。
 *
 * 計算は文書の行数に応じて重くなるため、Web Worker に移して画面を止めない。
 * Worker を作れない環境と、Worker の読み込みに失敗した場合は、メインスレッドで計算する。
 *
 * @module
 */

import {
  computeDiff,
  DEFAULT_MAX_EDIT_LENGTH,
  DEFAULT_TIMEOUT_MS,
  DiffTooLargeError,
  type ComputeDiffOptions,
  type DiffResult,
} from './diff';
import type {
  DiffWorkerRequest,
  DiffWorkerResponse,
} from './diffWorkerMessages';

/**
 * Web Worker で計算するときの、行単位の編集の数の上限。
 * 画面を止めないため、メインスレッドの既定の上限 (`DEFAULT_MAX_EDIT_LENGTH`) より大きくできる。
 * 5 万行の日本語の文書で、約 10% の行を変えた差分 (編集の数は約 1 万 3 千) が収まる値にした。
 */
export const WORKER_MAX_EDIT_LENGTH = 20_000;

/** Web Worker で計算するときに、行単位の計算を打ち切る時間 (ミリ秒)。 */
export const WORKER_TIMEOUT_MS = 6000;

/** 差分の計算を取り消したときに、結果の `Promise` が拒否される理由。 */
export class DiffCancelledError extends Error {
  constructor() {
    super('差分の計算を取り消しました。');
    this.name = 'DiffCancelledError';
  }
}

/** 差分の計算に使う Web Worker のうち、使う部分だけの形。 */
export interface DiffWorkerLike {
  onmessage: ((event: MessageEvent<DiffWorkerResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(message: DiffWorkerRequest): void;
  terminate(): void;
}

/** 実行中の差分の計算。 */
export interface DiffJob {
  /** 計算の結果。取り消すと `DiffCancelledError`、上限を超えると `DiffTooLargeError` で拒否される。 */
  result: Promise<DiffResult>;
  /** 計算を取り消し、Worker を止める。計算が終わった後に呼んでも害は無い。 */
  cancel(): void;
}

/** 差分の計算の開始に渡す、差し替え可能な依存。 */
export interface StartDiffDependencies {
  /** Worker を作る。作れない場合は `null` を返し、メインスレッドで計算する。 */
  createWorker?: () => DiffWorkerLike | null;
}

/** 既定の Worker の作成。Worker に対応していない環境と、作成に失敗した場合は `null`。 */
function createDefaultWorker(): DiffWorkerLike | null {
  if (typeof Worker === 'undefined') {
    return null;
  }
  try {
    return new Worker(new URL('./diffWorker.ts', import.meta.url), {
      type: 'module',
    });
  } catch {
    return null;
  }
}

/**
 * 差分の計算を始める。
 *
 * Worker での計算を基本とし、Worker を作れない場合と、Worker がエラーを起こした場合 (読み込みの失敗など) は、
 * メインスレッドで計算し直す。メインスレッドの計算は画面を止めるため、上限は既定の値 (`DEFAULT_MAX_EDIT_LENGTH`、
 * `DEFAULT_TIMEOUT_MS`) を超えない。
 *
 * @param oldText - 比較元の本文。
 * @param newText - 比較先の本文。
 * @param options - 計算の指定。
 * @param dependencies - 差し替え可能な依存。テストで Worker を差し替える。
 * @returns 結果の `Promise` と、取り消しの関数。
 */
export function startDiff(
  oldText: string,
  newText: string,
  options: ComputeDiffOptions = {},
  dependencies: StartDiffDependencies = {},
): DiffJob {
  const createWorker = dependencies.createWorker ?? createDefaultWorker;
  let worker: DiffWorkerLike | null = null;
  let isSettled = false;
  let rejectResult: (reason: unknown) => void = () => {};

  const stopWorker = () => {
    worker?.terminate();
    worker = null;
  };

  const result = new Promise<DiffResult>((resolve, reject) => {
    rejectResult = reject;
    const settle = (action: () => void) => {
      if (isSettled) return;
      isSettled = true;
      stopWorker();
      action();
    };
    const computeOnMainThread = () => {
      // 呼び出し側が `cancel` を呼ぶ余地を残すため、次のタスクで計算する。
      setTimeout(() => {
        if (isSettled) return;
        try {
          const computed = computeDiff(oldText, newText, {
            ...options,
            maxEditLength: Math.min(
              options.maxEditLength ?? DEFAULT_MAX_EDIT_LENGTH,
              DEFAULT_MAX_EDIT_LENGTH,
            ),
            timeoutMs: Math.min(
              options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
              DEFAULT_TIMEOUT_MS,
            ),
          });
          settle(() => resolve(computed));
        } catch (error) {
          settle(() => reject(error));
        }
      }, 0);
    };

    worker = createWorker();
    if (worker === null) {
      computeOnMainThread();
      return;
    }
    worker.onmessage = (event) => {
      const response = event.data;
      if (response.ok) {
        settle(() => resolve(response.result));
      } else if (response.tooLarge) {
        settle(() => reject(new DiffTooLargeError()));
      } else {
        settle(() => reject(new Error(response.message)));
      }
    };
    worker.onerror = () => {
      // Worker の読み込みと実行の失敗。計算そのものの失敗は、`onmessage` に届く。
      stopWorker();
      computeOnMainThread();
    };
    worker.postMessage({ oldText, newText, options });
  });

  return {
    result,
    cancel: () => {
      if (isSettled) return;
      isSettled = true;
      stopWorker();
      rejectResult(new DiffCancelledError());
    },
  };
}
