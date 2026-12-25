/**
 * テストの時刻の固定。
 *
 * @module
 */

import type { TestContext } from 'node:test';

/**
 * テストの間、`Date.now` を呼び出した時点の値に固定する。テストの終了時に元へ戻る。
 *
 * レート制限は固定の時間の枠で回数を数えるため、枠の切り替わりをまたぐと回数が 0 に戻る。
 * 上限まで要求を送るテストが、切り替わりをまたいで失敗しないようにするために使う。
 *
 * @param t - テストのコンテキスト。
 */
export function freezeDateNow(t: TestContext): void {
  const now = Date.now();
  t.mock.method(Date, 'now', () => now);
}
