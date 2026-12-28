# apps/api

patto-md の API です。Cloudflare Workers 上の Hono アプリで、文書の公開と閲覧、フォルダとタグ、OAuth と PAT、Remote MCP、同時編集を担います。データは D1 と R2 に置き、同時編集の部屋には Durable Objects を使います。

## コマンド

リポジトリのルートで実行します。`.dev.vars` の用意などのローカルの準備は [docs/development.md](../../docs/development.md) にあります。

```sh
pnpm --filter @patto-md/api db:migrate:local  # ローカルの D1 へマイグレーションを適用
pnpm dev:api                                  # http://localhost:8787
pnpm --filter @patto-md/api typecheck         # src、tests、scripts の型チェック
pnpm --filter @patto-md/api test              # node:test
pnpm --filter @patto-md/api build             # wrangler deploy --dry-run
```

`scripts/` の運用の補助は、次のコマンドで実行します。`:remote` は本番の D1 を書き換えます。

```sh
pnpm --filter @patto-md/api db:expire:local <slug>
pnpm --filter @patto-md/api db:suspend:local <slug>
pnpm --filter @patto-md/api db:suspend:remote <slug>
pnpm --filter @patto-md/api db:unsuspend:local <slug>
pnpm --filter @patto-md/api db:unsuspend:remote <slug>
```

公開された文書を確かめて、停止や削除をする画面は、次のコマンドで起動します。内容は [`scripts/review/`](scripts/review/README.md) にあります。

```sh
pnpm --filter @patto-md/api review:local   # ローカルのデータ
pnpm --filter @patto-md/api review:remote  # 本番のデータ (操作は本番に反映される)
```

## ディレクトリ

| ディレクトリ                                | 内容                                        |
| :------------------------------------------ | :------------------------------------------ |
| [`src/`](src/README.md)                     | Worker のソース                             |
| [`scripts/`](scripts/README.md)             | D1 の文書の状態を手で変える運用と開発の補助 |
| [`tests/helpers/`](tests/helpers/README.md) | テストの代用品と準備の部品                  |

## 関係図

ラベルの無い矢印は import の向き、ラベルのある矢印は呼び出しや参照です。各要素は、このディレクトリを青の太い枠、下のディレクトリを緑、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart TD
  web["apps/web"]
  cli["packages/cli・MCP クライアント"]
  wrangler["wrangler.jsonc"]
  src["src/"]
  scripts["scripts/"]
  helpers["tests/helpers/"]
  migrations["migrations/"]
  shared["packages/shared"]
  d1["D1"]
  r2["R2"]
  room["Durable Objects（CollabRoom）"]

  web -->|"HTTP、Service Binding"| src
  cli -->|"HTTP"| src
  wrangler -->|"main"| src
  wrangler -->|"migrations_dir"| migrations
  src --> shared
  src -->|"DB"| d1
  src -->|"BUCKET"| r2
  src -->|"COLLAB_ROOM"| room
  scripts -->|"wrangler d1 execute"| d1
  helpers --> src
  helpers -->|"SQL を読み込む"| migrations

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef sub fill:#e6efe3,stroke:#6a8a5f,stroke-width:1px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class wrangler own
  class src,scripts,helpers,migrations sub
  class web,cli,shared,d1,r2,room ext
```

## 担当する範囲

- HTTP API と Remote MCP
- 認可、回数の制限、保存容量の確認
- D1 のスキーマ (`migrations/`) と R2 のオブジェクトの管理
- 同時編集の部屋 (Durable Objects)

## 担当しない範囲

- 画面と Markdown の描画: [`apps/web`](../web/README.md)
- ローカルから公開するコマンド: [`packages/cli`](../../packages/cli/README.md)
- ほかのパッケージと共有するスキーマ、定数、型: [`packages/shared`](../../packages/shared/README.md)

## 注意

- `worker-configuration.d.ts` は `wrangler types` の生成物なので、手で編集しません。生成物に無いバインディングと環境変数は、`src/types.ts` の `AppBindings` で補っています
- D1 のマイグレーションはデプロイに含まれません。マイグレーションを含む版は、デプロイの前に本番の D1 へ適用します
- `wrangler.jsonc` の `invocation_logs: false` は、OAuth のコールバックの `code` と `state` をログに残さないための設定です
- テストは `tests/` にあり、`node --experimental-strip-types` で `src` を直接読み込みます
