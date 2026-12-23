/**
 * リクエストの記録用 Hono ミドルウェア。
 *
 * @module
 */
import type { MiddlewareHandler } from 'hono';
import type { AppEnv } from '../types.ts';

/** ログの 1 行を出力する関数。 */
export type LogPrinter = (line: string) => void;

/**
 * 処理の完了時に、メソッド、パス、ステータス、所要時間を 1 行で記録するミドルウェア。
 *
 * クエリ文字列は記録しない。OAuth のコールバックの `code` と `state` など、
 * 利用者に紐づく値が URL に載るため、ログに残さない。
 * 開始時の行は出さず、1 つの要求につき 1 行に抑える (ログの保存量に上限があるため)。
 * 所要時間は、応答の生成までである。ストリームの本文の送信は含まない。
 *
 * @param print 行の出力先。省略時は `console.log`。
 * @returns Hono ミドルウェアハンドラー。
 */
export function createRequestLogger(
  // 通常の記録は Workers Logs へ送る。警告やエラーとは区別して `log` の水準で出す。
  // eslint-disable-next-line no-console
  print: LogPrinter = (line) => console.log(line),
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const startedAt = Date.now();
    await next();
    print(
      `${c.req.method} ${c.req.path} ${c.res.status} ${Date.now() - startedAt}ms`,
    );
  };
}
