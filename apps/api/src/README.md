# src

API の Worker のソースです。`index.ts` が Hono アプリを組み立ててルーターをマウントし、同時編集の Durable Object (`CollabRoom`) を export します。

## ファイル

| ファイル   | 内容                                                                                                                 |
| :--------- | :------------------------------------------------------------------------------------------------------------------- |
| `index.ts` | アプリの組み立て (要求のログ、CORS、404 と 500 の応答、ヘルスチェック、ルーターのマウント) と `CollabRoom` の export |
| `types.ts` | 環境のバインディングと、認可で解決した値の型                                                                         |

## ディレクトリ

| ディレクトリ                            | 内容                                           |
| :-------------------------------------- | :--------------------------------------------- |
| [`routes/`](routes/README.md)           | URL ごとのハンドラー                           |
| [`middlewares/`](middlewares/README.md) | 認可、回数の制限、ログなどの Hono ミドルウェア |
| [`collab/`](collab/README.md)           | 同時編集の部屋と、その周辺の処理               |
| [`lib/`](lib/README.md)                 | ルーターや MCP が共有する処理                  |

## 関係図

ラベルの無い矢印は import の向き、ラベルのある矢印は呼び出しです。各要素は、このディレクトリを青の太い枠、下のディレクトリを緑、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart TD
  client["apps/web・packages/cli・MCP クライアント"]
  index["index.ts"]
  types["types.ts"]
  routes["routes/"]
  middlewares["middlewares/"]
  collab["collab/"]
  lib["lib/"]
  shared["packages/shared"]

  client -->|"HTTP"| index
  index --> routes
  index --> middlewares
  index --> collab
  index --> lib
  index --> shared
  index --> types
  routes --> middlewares
  routes --> lib
  routes --> collab
  middlewares --> lib
  collab --> lib
  lib --> collab

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef sub fill:#e6efe3,stroke:#6a8a5f,stroke-width:1px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class index,types own
  class routes,middlewares,collab,lib sub
  class client,shared ext
```

## 担当する範囲

- Worker の入口と、全体に掛かる設定 (CORS、エラー応答)
- 環境のバインディングと、要求の中で受け渡す値の型 (`AppEnv`)

## 担当しない範囲

- 個々の API の処理: [`routes/`](routes/README.md)
- ほかのパッケージと共有するスキーマと定数: [`packages/shared`](../../../packages/shared/README.md)

## 注意

- ブラウザから送る要求ヘッダーや、ブラウザに読ませる応答ヘッダーを増やすときは、`index.ts` の CORS の `allowHeaders` と `exposeHeaders` に足します
- 相対 import には `.ts` の拡張子を付け、型を消すだけで実行できる構文に限ります。テストが Node.js の型の除去でソースを読み込むためです
- テストは `apps/api/tests/` にあります
