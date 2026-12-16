import type { ComputeDiffOptions, DiffResult } from './diff';

/** メインスレッドから Web Worker へ送る、差分の計算の依頼。 */
export interface DiffWorkerRequest {
  /** 比較元の本文。 */
  oldText: string;
  /** 比較先の本文。 */
  newText: string;
  /** 計算の指定。 */
  options: ComputeDiffOptions;
}

/** Web Worker からメインスレッドへ返す、差分の計算の結果。 */
export type DiffWorkerResponse =
  | { ok: true; result: DiffResult }
  | {
      ok: false;
      /** 編集の数か時間が上限を超えて、計算を打ち切ったか。 */
      tooLarge: boolean;
      /** 失敗の内容。 */
      message: string;
    };
