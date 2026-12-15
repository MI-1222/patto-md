import { cac } from 'cac';
import { version as packageVersion } from '../package.json';
import { runLogin } from './commands/login.ts';
import { runLogout } from './commands/logout.ts';
import { runPublish } from './commands/publish.ts';
import { runWhoami } from './commands/whoami.ts';
import { collectRawOptionValues } from './lib/raw-options.ts';
import type {
  LoginCommandOptions,
  PublishCommandOptions,
  WhoamiCommandOptions,
} from './types.ts';

/** CLIのバージョン番号。`package.json` の `version` をビルド時に取り込む。 */
export const CLI_VERSION: string = packageVersion;

/**
 * patto-md CLI インスタンスを構築する。
 *
 * @returns 構築済みの CAC インスタンス。
 */
export function createCli() {
  const cli = cac('patto-md');

  cli
    .command('login', 'パーソナルアクセストークン(PAT)を入力してローカルに保存')
    .option('--token <token>', '保存するパーソナルアクセストークン(PAT)')
    .option('--api-url <url>', '接続先APIベースURL')
    .option('--frontend-url <url>', 'フロントエンドベースURL')
    .action(async (options: LoginCommandOptions) => {
      await runLogin(options);
    });

  cli
    .command('logout', 'ローカルに保存されたパーソナルアクセストークンを消去')
    .action(async () => {
      await runLogout();
    });

  cli
    .command('whoami', '現在のログイン状態およびAPI接続状況を確認')
    .option('--token <token>', '検証するパーソナルアクセストークン(PAT)')
    .option('--api-url <url>', '接続先APIベースURL')
    .action(async (options: WhoamiCommandOptions) => {
      await runWhoami(options);
    });

  cli
    .command('publish <file>', '指定した Markdown ファイルと参照画像を公開')
    .option('-t, --title <title>', 'ドキュメントタイトル')
    .option(
      '-e, --expiration <preset>',
      '有効期限(1day, 7days, 30days, never)',
      {
        default: '7days',
      },
    )
    .option(
      '--visibility <type>',
      '公開範囲(public, unlisted, protected)。--passcode 指定時は自動的に protected に設定',
    )
    .option('-p, --passcode <passcode>', 'パスコード保護時の暗証番号')
    .option(
      '-f, --folder <folder>',
      '投稿先のフォルダ(slug、別名、またはフォルダのページの URL)。自分のフォルダか、投稿を受け付けているフォルダを指定。パスコード保護のフォルダは所有者のみ',
    )
    .option(
      '--tag <tag>',
      '文書に付けるタグ(繰り返しの指定、またはカンマ区切りで複数指定可。空白で区切る場合は引用符で囲む)',
    )
    .option(
      '--token <token>',
      'ワンタイム指定のパーソナルアクセストークン(PAT)',
    )
    .option('--api-url <url>', '接続先APIベースURL')
    .option('--frontend-url <url>', 'フロントエンドベースURL')
    .option('--no-copy', '公開完了時のクリップボード自動コピーを無効化')
    .option(
      '--allow-missing',
      '参照画像が存在しない場合でもスキップして公開を継続',
    )
    .option('--allow-incomplete', 'allow-missing のエイリアス')
    .option(
      '--root <dir>',
      '画像の読み込みを許可するディレクトリ(既定は Markdown のディレクトリ)',
    )
    .action(async (file: string, options: PublishCommandOptions) => {
      await runPublish(file, options);
    });

  cli
    .command('[file]', '指定した Markdown ファイルを公開(publish のエイリアス)')
    .option('-t, --title <title>', 'ドキュメントタイトル')
    .option(
      '-e, --expiration <preset>',
      '有効期限(1day, 7days, 30days, never)',
      {
        default: '7days',
      },
    )
    .option(
      '--visibility <type>',
      '公開範囲(public, unlisted, protected)。--passcode 指定時は自動的に protected に設定',
    )
    .option('-p, --passcode <passcode>', 'パスコード保護時の暗証番号')
    .option(
      '-f, --folder <folder>',
      '投稿先のフォルダ(slug、別名、またはフォルダのページの URL)。自分のフォルダか、投稿を受け付けているフォルダを指定。パスコード保護のフォルダは所有者のみ',
    )
    .option(
      '--tag <tag>',
      '文書に付けるタグ(繰り返しの指定、またはカンマ区切りで複数指定可。空白で区切る場合は引用符で囲む)',
    )
    .option(
      '--token <token>',
      'ワンタイム指定のパーソナルアクセストークン(PAT)',
    )
    .option('--api-url <url>', '接続先APIベースURL')
    .option('--frontend-url <url>', 'フロントエンドベースURL')
    .option('--no-copy', '公開完了時のクリップボード自動コピーを無効化')
    .option(
      '--allow-missing',
      '参照画像が存在しない場合でもスキップして公開を継続',
    )
    .option('--allow-incomplete', 'allow-missing のエイリアス')
    .option(
      '--root <dir>',
      '画像の読み込みを許可するディレクトリ(既定は Markdown のディレクトリ)',
    )
    .action(async (file?: string, options: PublishCommandOptions = {}) => {
      if (file) {
        await runPublish(file, options);
      } else {
        cli.outputHelp();
      }
    });

  cli.help();
  cli.version(CLI_VERSION);

  return cli;
}

/**
 * CLIを実行する。
 *
 * @param argv - コマンドライン引数。
 */
export async function run(argv: string[] = process.argv): Promise<void> {
  const cli = createCli();
  cli.parse(argv, { run: false });
  restoreRawStringOptions(cli.options, argv);
  await cli.runMatchedCommand();
}

/**
 * 引数の解析器が数値に変えた文字列のオプションを、書かれたとおりの文字列に戻す。
 *
 * `--tag 007` や `--folder 1e3` は、解析の結果では `7` や `1000` になる。
 * 投稿先の指定は、別の値になると別のフォルダやタグに化けるため、生の引数から読み直す。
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
  });
  for (const [name, values] of Object.entries(raw)) {
    options[name] = values.length === 1 ? values[0] : values;
  }
}

export * from './types.ts';
