# middlewares

ルーターの前段に置く Hono ミドルウェアです。認可、回数の制限、送信元とボットの検証、要求のログを扱います。

## ファイル

| ファイル               | 内容                                                                                 |
| :--------------------- | :----------------------------------------------------------------------------------- |
| `auth.ts`              | 文書の認可 (編集用と本文更新用のトークン、PAT、所有者のセッション、フォルダの管理者) |
| `edit-scope.ts`        | 編集を保護フォルダの中に限る設定の確認                                               |
| `mcp-auth.ts`          | MCP の認可。PAT か OAuth のアクセストークンの解決と、401 の `WWW-Authenticate`       |
| `pat-auth.ts`          | PAT の認可とスコープの確認、PAT の利用者単位の回数制限、PAT か Turnstile の振り分け  |
| `session.ts`           | セッション Cookie の解決と、ログインを必須にするガード                               |
| `origin.ts`            | 自分のフロントエンドからの要求に限るガード                                           |
| `turnstile.ts`         | Turnstile によるボット検証                                                           |
| `rate-limit.ts`        | 回数の制限と、制限の応答ヘッダー                                                     |
| `oauth-client-auth.ts` | MCP の OAuth のトークンと失効のエンドポイントの、フォーム読み取りとクライアント認証  |
| `request-logger.ts`    | メソッド、パス、ステータス、所要時間の 1 行のログ                                    |

## 関係図

矢印は import の向きです。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart TD
  index["src/index.ts"]
  routes["routes/"]
  auth["auth.ts"]
  scope["edit-scope.ts"]
  mcp["mcp-auth.ts"]
  pat["pat-auth.ts"]
  session["session.ts"]
  origin["origin.ts"]
  turnstile["turnstile.ts"]
  rate["rate-limit.ts"]
  logger["request-logger.ts"]
  client["oauth-client-auth.ts"]
  libauth["lib/auth・lib/folders"]
  libpolicy["lib/policy"]
  libhttp["lib/http"]

  index --> logger
  routes --> auth
  routes --> scope
  routes --> mcp
  mcp --> libauth
  mcp --> libhttp
  routes --> pat
  routes --> session
  routes --> origin
  routes --> turnstile
  routes --> rate
  routes --> client
  client --> libhttp
  pat --> rate
  pat --> turnstile
  auth --> libauth
  pat --> libauth
  session --> libauth
  scope --> libpolicy
  rate --> libhttp
  origin --> libhttp
  turnstile --> libhttp

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class auth,scope,mcp,pat,session,origin,turnstile,rate,logger,client own
  class index,routes,libauth,libpolicy,libhttp ext
```

## 担当する範囲

- 要求をハンドラーへ渡す前の判定と、拒否の応答
- 認可で解決した値 (`authDoc`、`tokenRole`、`user`、`patUser`、`oauthClient`) の受け渡し

## 担当しない範囲

- 回数の数え方、Turnstile の照合、CORS のオリジンの判定: [`lib/http`](../lib/http/README.md)
- トークン、セッション、PAT の検証: [`lib/auth`](../lib/auth/README.md)
- 保護フォルダの判定: [`lib/policy`](../lib/policy/README.md)
- MCP のツールの中の権限の確認: [`lib/mcp`](../lib/mcp/README.md)

## 注意

- 順序に前提があります。`createEditScopeMiddleware` は `createDocumentAuthMiddleware` の後 (`authDoc` を読むため)、`requireAuthMiddleware` は `authSessionMiddleware` の後に置きます
- 回数の制限は Cache API で数えるため、上限は保証しません
- テストは `apps/api/tests/` にあります
