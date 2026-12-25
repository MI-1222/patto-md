/**
 * コマンドライン引数の生の文字列から、指定したオプションの値を取り出す。
 *
 * 引数の解析器 (cac) は、数値として読める値を数値に変換する。`--tag 007` は `7`、`--folder 1e3` は `1000` になり、
 * 元の表記を戻せない。文字列として扱いたいオプションの値は、解析の前の引数から読み直す。
 *
 * @module
 */

/** 取り出すオプションの定義。キーは解析後のオプション名、値は引数に書くフラグ。 */
export type RawOptionFlags = Readonly<Record<string, readonly string[]>>;

/**
 * 引数から、指定したオプションの値を、書かれた順にすべて取り出す。
 *
 * `--flag value`、`--flag=value`、`-f value`、`-f=value` の形を受け付ける。
 * 値が無い場合 (末尾、または次の引数が `-` で始まる場合) は、空文字列を返す。
 * 解析器は値の無いオプションを真偽値として扱うため、呼び出し側で誤りにできるようにするためである。
 * `--` 以降は読まない。
 *
 * @param argv - `process.argv` の形の引数 (先頭の 2 要素は実行ファイルとスクリプト)。
 * @param flags - 取り出すオプションの定義。
 * @returns オプション名ごとの値の一覧。引数に現れなかったオプションは含めない。
 */
export function collectRawOptionValues(
  argv: readonly string[],
  flags: RawOptionFlags,
): Record<string, string[]> {
  const flagToName = new Map<string, string>();
  for (const [name, names] of Object.entries(flags)) {
    for (const flag of names) {
      flagToName.set(flag, name);
    }
  }

  const result: Record<string, string[]> = {};
  const append = (name: string, value: string) => {
    (result[name] ??= []).push(value);
  };

  for (let index = 2; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--') {
      break;
    }
    const equalsIndex = argument.startsWith('-') ? argument.indexOf('=') : -1;
    if (equalsIndex > 0) {
      const name = flagToName.get(argument.slice(0, equalsIndex));
      if (name !== undefined) {
        append(name, argument.slice(equalsIndex + 1));
      }
      continue;
    }
    const name = flagToName.get(argument);
    if (name === undefined) {
      continue;
    }
    const next = argv[index + 1];
    if (next === undefined || next === '--' || next.startsWith('-')) {
      append(name, '');
      continue;
    }
    append(name, next);
    index += 1;
  }
  return result;
}

/**
 * 値の無い指定を、解析の結果の真偽値のまま残すオプション。
 *
 * 残すと、解析器が「値が無い」というエラーにする。空文字列に戻すと、`--title` は本文から抽出した
 * タイトルで公開が進んでしまうためである。
 */
const KEEP_MISSING_VALUE: ReadonlySet<string> = new Set(['title', 'passcode']);

/**
 * 引数の解析器が数値に変えた文字列のオプションを、書かれたとおりの文字列に戻す。
 *
 * `--tag 007` や `--folder 1e3` は、解析の結果では `7` や `1000` になる。
 * 投稿先の指定は、別の値になると別のフォルダやタグに化けるため、生の引数から読み直す。
 * タイトルとパスコードも、数値のままでは文字列として扱えず、先頭の 0 も失われるため、同じように読み直す。
 * 繰り返した指定は配列、1 回だけの指定は文字列にする。
 *
 * @param options - 解析済みのオプション。値を書き換える。
 * @param argv - 解析前の引数。
 */
export function restoreRawStringOptions(
  options: Record<string, unknown>,
  argv: readonly string[],
): void {
  const raw = collectRawOptionValues(argv, {
    folder: ['--folder', '-f'],
    tag: ['--tag'],
    title: ['--title', '-t'],
    passcode: ['--passcode', '-p'],
  });
  for (const [name, values] of Object.entries(raw)) {
    if (options[name] === true && KEEP_MISSING_VALUE.has(name)) {
      continue;
    }
    options[name] = values.length === 1 ? values[0] : values;
  }
}
