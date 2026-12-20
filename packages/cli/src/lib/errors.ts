/**
 * 利用者の入力や環境が原因で、想定内の失敗として扱うエラー。
 *
 * コマンドの最上位で捕捉し、`lines` を 1 行ずつ標準エラー出力へ書いて、終了コードを 1 にする。
 * スタックトレースは出さない。
 */
export class CliUserError extends Error {
  /** 標準エラー出力へ 1 行ずつ書く文言。 */
  readonly lines: readonly string[];

  /**
   * @param first - 標準エラー出力へ書く最初の文言。
   * @param rest - 続けて書く文言。
   */
  constructor(first: string, ...rest: string[]) {
    const lines = [first, ...rest];
    super(lines.join('\n'));
    this.name = 'CliUserError';
    this.lines = lines;
  }
}

/**
 * 捕捉した例外のメッセージを、`CliUserError` に変える。
 *
 * @param error - 捕捉した例外。
 * @param prefix - メッセージの前に付ける文言。
 * @returns 例外のメッセージを持つ `CliUserError`。
 */
export function toCliUserError(error: unknown, prefix = ''): CliUserError {
  const message = error instanceof Error ? error.message : String(error);
  return new CliUserError(`${prefix}${message}`);
}
