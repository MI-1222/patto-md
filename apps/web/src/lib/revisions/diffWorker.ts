/**
 * 差分の計算を行う Web Worker の入口。
 *
 * 大きな文書の計算で画面を止めないよう、`diffClient.ts` から起動する。
 * 依頼を 1 件受け取り、計算の結果か失敗を返す。
 *
 * @module
 */

import { computeDiff, DiffTooLargeError } from './diff';
import type {
  DiffWorkerRequest,
  DiffWorkerResponse,
} from './diffWorkerMessages';

/** Web Worker のグローバルのうち、使う部分だけの形。 */
interface WorkerScope {
  onmessage: ((event: MessageEvent<DiffWorkerRequest>) => void) | null;
  postMessage(message: DiffWorkerResponse): void;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = (event) => {
  const { oldText, newText, options } = event.data;
  try {
    scope.postMessage({
      ok: true,
      result: computeDiff(oldText, newText, options),
    });
  } catch (error) {
    scope.postMessage({
      ok: false,
      tooLarge: error instanceof DiffTooLargeError,
      message:
        error instanceof Error ? error.message : '差分の計算に失敗しました。',
    });
  }
};
