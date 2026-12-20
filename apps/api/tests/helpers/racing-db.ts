/**
 * 認可の後や、書き込みの直前に、別の操作が割り込んだ状況を再現する D1 のラッパー。
 *
 * 元の D1 の `prepare` と `batch` を `Proxy` で包み、テストが差し替えるフックを、操作の前後で呼ぶ。
 * 元の D1 は変えない。
 */

/** 操作への割り込みと、失敗の注入。テストの途中で差し替えられる。 */
export interface RacingDbHooks {
  /** 次の `batch` の直前に、1 度だけ呼ぶ。呼んだ後は、`null` に戻す。 */
  beforeBatch?: (() => void) | null;

  /** `true` の間、`batch` を、何も書き込まずに失敗させる。 */
  failBatch?: boolean;

  /** `true` の間、`batch` が確定した後に、失敗を返す。確定したのに切断された状況を再現する。 */
  failAfterBatch?: boolean;

  /** `prepare` の直前に、文の SQL を渡して呼ぶ。 */
  onPrepare?: ((query: string) => void) | null;

  /** 真を返す SQL の `prepare` を、例外にする。 */
  failPrepare?: ((query: string) => boolean) | null;
}

/**
 * D1 を、割り込みと失敗の注入のできるラッパーにする。
 *
 * @param db - 元の D1。
 * @param hooks - フックの置き場。テストはこのオブジェクトのプロパティを差し替える。
 * @returns 包んだ D1。
 */
export function createRacingDb(
  db: D1Database,
  hooks: RacingDbHooks,
): D1Database {
  return new Proxy(db, {
    get(target, property, receiver) {
      if (property === 'prepare') {
        return (query: string) => {
          if (hooks.failPrepare?.(query)) {
            throw new Error('D1 の準備に失敗: テストで注入');
          }
          hooks.onPrepare?.(query);
          return target.prepare(query);
        };
      }
      if (property === 'batch') {
        return async (...args: Parameters<D1Database['batch']>) => {
          const hook = hooks.beforeBatch;
          hooks.beforeBatch = null;
          hook?.();
          if (hooks.failBatch) {
            throw new Error('D1 の batch の失敗: テストで注入');
          }
          const results = await target.batch(...args);
          if (hooks.failAfterBatch) {
            throw new Error('確定後の切断: テストで注入');
          }
          return results;
        };
      }
      return Reflect.get(target, property, receiver);
    },
  });
}
