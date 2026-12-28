/**
 * 管理者の確認画面を、手元の `127.0.0.1` で起動する。
 *
 * D1 と R2 は、`wrangler` のバインディングを使う。`--remote` を付けると本番に接続し、`wrangler login` のログインを使う。
 *
 * 使用例:
 * ```bash
 * pnpm --filter @patto-md/api review:local
 * pnpm --filter @patto-md/api review:remote
 * ```
 *
 * オプション: `--port <番号>` (既定は 8799)、`--persist-to <ディレクトリ>` (ローカルの保存先。既定は `.wrangler/state`)。
 *
 * @module
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { getPlatformProxy, unstable_readConfig } from 'wrangler';
import { createReviewApp } from './app.ts';

const API_DIR = fileURLToPath(new URL('../../', import.meta.url));

const { values } = parseArgs({
  options: {
    remote: { type: 'boolean', default: false },
    port: { type: 'string', default: '8799' },
    'persist-to': { type: 'string' },
  },
});
const port = Number(values.port);
if (!Number.isInteger(port) || port <= 0) {
  console.error('エラー: ポート番号が不正です。');
  process.exit(1);
}
const persistTo = resolve(
  values['persist-to'] ?? join(API_DIR, '.wrangler/state'),
);

/**
 * 確認画面が使うバインディングだけの設定を、一時ディレクトリに作る。
 *
 * `wrangler.jsonc` に本番への接続の指定を書くと、開発サーバーも本番につながるため、分ける。
 *
 * @returns 作った設定ファイルのディレクトリとパス。
 */
function writeReviewConfig(): { directory: string; path: string } {
  const config = unstable_readConfig({
    config: join(API_DIR, 'wrangler.jsonc'),
  });
  const directory = mkdtempSync(join(tmpdir(), 'patto-md-review-'));
  const path = join(directory, 'wrangler.json');
  writeFileSync(
    path,
    JSON.stringify({
      name: 'patto-md-review',
      compatibility_date: config.compatibility_date,
      d1_databases: config.d1_databases.map(
        ({ binding, database_name, database_id }) => ({
          binding,
          database_name,
          database_id,
          remote: values.remote,
        }),
      ),
      r2_buckets: config.r2_buckets.map(({ binding, bucket_name }) => ({
        binding,
        bucket_name,
        remote: values.remote,
      })),
    }),
  );
  return { directory, path };
}

/** 要求の本文を読み込む。 */
async function readBody(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

const config = writeReviewConfig();
const proxy = await getPlatformProxy<{ DB: D1Database; BUCKET: R2Bucket }>({
  configPath: config.path,
  // 秘密の値のファイルは読み込まない。
  envFiles: [],
  persist: { path: join(persistTo, 'v3') },
});

const app = createReviewApp({
  env: proxy.env,
  remote: values.remote,
  allowedHosts: [`127.0.0.1:${port}`, `localhost:${port}`],
});

const server = createServer((request, response) => {
  void (async () => {
    const headers = new Headers();
    for (const [name, value] of Object.entries(request.headers)) {
      if (typeof value === 'string') {
        headers.set(name, value);
      }
    }
    const method = request.method ?? 'GET';
    const result = await app.fetch(
      new Request(`http://${request.headers.host}${request.url}`, {
        method,
        headers,
        body:
          method === 'GET' || method === 'HEAD'
            ? undefined
            : new Uint8Array(await readBody(request)),
      }),
    );
    response.writeHead(result.status, Object.fromEntries(result.headers));
    response.end(Buffer.from(await result.arrayBuffer()));
  })().catch((error: unknown) => {
    console.error('要求の処理に失敗:', error);
    response.writeHead(500).end();
  });
});

/** サーバーと接続を閉じて、一時の設定を削除する。 */
async function shutdown(): Promise<void> {
  server.close();
  await proxy.dispose();
  rmSync(config.directory, { recursive: true, force: true });
  process.exit(0);
}
process.once('SIGINT', () => void shutdown());
process.once('SIGTERM', () => void shutdown());

server.listen(port, '127.0.0.1', () => {
  console.log(
    `確認画面 (${values.remote ? '本番' : 'ローカル'}) を起動しました: http://127.0.0.1:${port}/`,
  );
  console.log('終了するには Ctrl+C を押してください。');
});
