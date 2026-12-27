# apps/web

patto-md の Web 画面を配信するパッケージ (`@patto-md/web`) です。Astro と React の island で構成し、Cloudflare Workers で動かします。データは [`apps/api`](../api/README.md) の Worker から HTTP で取得します。

## コマンド

リポジトリのルートで実行します。

```sh
pnpm run dev:web                        # 開発サーバー (astro dev)
pnpm --filter @patto-md/web build       # dist/ へビルド
pnpm --filter @patto-md/web preview     # ビルド結果を wrangler dev で起動
pnpm --filter @patto-md/web typecheck   # astro sync と astro-check
pnpm --filter @patto-md/web test        # Vitest
pnpm --filter @patto-md/web test:dist   # ビルドした Worker のテスト (build の後に実行)
```

開発時の API の接続先は、`PUBLIC_API_URL` を指定しなければ `http://localhost:8787` です。API は `pnpm run dev:api` で起動します。

## ファイル

| ファイル           | 内容                                                                       |
| :----------------- | :------------------------------------------------------------------------- |
| `DESIGN.md`        | 画面の見た目、情報の順位、用語の規則                                       |
| `astro.config.mjs` | Cloudflare アダプター、React、Tailwind CSS v4、Web Worker のバンドルの設定 |
| `vitest.config.ts` | Astro の Vite の設定を引き継ぐテストの設定                                 |
| `wrangler.jsonc`   | Worker の環境変数、API への Service Binding、静的な資産の配信の設定        |

## ディレクトリ

| ディレクトリ                                                                                   | 内容                                        |
| :--------------------------------------------------------------------------------------------- | :------------------------------------------ |
| [`src/`](src/README.md)                                                                        | 画面、部品、ロジック、Worker の入口         |
| [`docs/design/`](https://github.com/MI-1222/patto-md/blob/main/apps/web/docs/design/README.md) | 画面ごとの設計書 (優先度、視線の流れ、操作) |

`public/` には、そのまま配信する画像 (favicon、ロゴ、既定の OGP 画像) と、静的な資産の応答ヘッダーの指定 (`_headers`) を置きます。`_headers` は Worker を通らない配信にだけ効き、今は MCP の OAuth の同意の画面を、ほかのサイトの枠内に表示させない指定を書いています。

## 関係図

矢印は import の向きで、点線の矢印は import ではない関係です。このディレクトリのファイルを青の太い枠、下のディレクトリを緑、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  config["astro.config.mjs"]
  vitest["vitest.config.ts"]
  wrangler["wrangler.jsonc"]
  src["src/"]
  pub["public/"]
  dist["dist/<br>（ビルド結果）"]
  api["apps/api の Worker"]
  shared["packages/shared"]

  vitest -. "Vite の設定を引き継ぐ" .-> config
  config -. "workerEntryPoint（src/worker.ts）" .-> src
  src -. "ビルド" .-> dist
  pub -. "そのまま複製" .-> dist
  wrangler -. "main と assets" .-> dist
  wrangler -. "Service Binding（API）" .-> api
  src --> shared

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef sub fill:#e6efe3,stroke:#6a8a5f,stroke-width:1px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class config,vitest,wrangler own
  class src,pub sub
  class dist,api,shared ext
```

## 担当する範囲

- 画面の配信 (静的な HTML と SSR) と、ブラウザで動く処理
- Markdown の描画、画像の照合と圧縮、OGP 画像の生成など、クライアント側に寄せる処理
- Web の Worker の設定

## 担当しない範囲

- 文書の保存、認可、OAuth、MCP、D1 と R2 の操作は [`apps/api`](../api/README.md) が担当します
- API と共有するスキーマ、定数、Markdown の解析は [`packages/shared`](../../packages/shared/README.md) に置きます
- コマンドラインからの公開は [`packages/cli`](../../packages/cli/README.md) が担当します

## 注意

- `wrangler.jsonc` の `assets.run_worker_first` は `/p/*`、`/f/*`、`/api/*` です。静的にしないページを別の経路に足すときは、ここにも追加します。`src/__tests__/assets-config.test.ts` が、ページの `prerender` との食い違いを検査します
- 静的なページは、ビルド時の環境変数 (`PUBLIC_API_URL`、`FRONTEND_ORIGIN`) の値で作られます。デプロイのワークフローは、`FRONTEND_ORIGIN` をビルドと `--var` の両方へ渡します
- `public/` に置いたファイルはそのまま公開されるため、README やメモを置きません
- テストは、`src/` の各ディレクトリの `__tests__/` に置きます。`tests/` に置くのは、`dist/` の出力を使うテストだけです
