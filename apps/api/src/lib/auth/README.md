# lib/auth

要求の利用者を、セッションの Cookie、PAT (パーソナルアクセストークン)、MCP の OAuth のアクセストークンから解決します。パスコードの照合、閲覧トークン、所有者の判定もここに置きます。

## ファイル

| ファイル               | 内容                                                                         |
| :--------------------- | :--------------------------------------------------------------------------- |
| `bearer.ts`            | `Authorization` ヘッダーからの Bearer トークンの取り出し                     |
| `mcp-oauth.ts`         | MCP の OAuth 認可のエンドポイントのパス、`resource` の照合、秘密の値の生成   |
| `mcp-oauth-grant.ts`   | MCP の OAuth のアクセストークンから、許可の行を読んで利用者と権限を解決      |
| `mcp-oauth-request.ts` | MCP の OAuth の認可の要求の検査と、接続元への戻り先の組み立て                |
| `mcp-oauth-token.ts`   | MCP の OAuth のアクセストークンの発行と検証、PKCE の照合                     |
| `ownership.ts`         | 文書やフォルダの行の所有者が、指定の利用者かの判定                           |
| `passcode.ts`          | パスコードの `PBKDF2` ハッシュの生成と照合                                   |
| `pat.ts`               | PAT の D1 との照合と、利用者 ID (`provider:providerUserId`) の組み立てと分解 |
| `request-user.ts`      | 要求の利用者をセッションか PAT から解決し、Hono のコンテキストに保存         |
| `session.ts`           | セッション JWT の生成と検証、OAuth の `state` の生成、復帰先 URL の検査      |
| `view-token.ts`        | パスコード照合後の閲覧トークンと Cookie、署名用の秘密鍵の解決                |

## 関係図

矢印は import の向きです。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Callers["呼び出し元<br>（middlewares・routes・lib）"]:::ext
  RequestUser["request-user.ts"]:::own
  Bearer["bearer.ts"]:::own
  Pat["pat.ts"]:::own
  Session["session.ts"]:::own
  ViewToken["view-token.ts"]:::own
  Passcode["passcode.ts"]:::own
  Ownership["ownership.ts"]:::own
  McpOAuth["mcp-oauth.ts"]:::own
  McpOAuthRequest["mcp-oauth-request.ts"]:::own
  McpOAuthToken["mcp-oauth-token.ts"]:::own
  McpOAuthGrant["mcp-oauth-grant.ts"]:::own

  Callers --> RequestUser
  Callers --> ViewToken
  Callers --> Passcode
  Callers --> Ownership
  Callers --> McpOAuth
  Callers --> McpOAuthRequest
  Callers --> McpOAuthToken
  Callers --> McpOAuthGrant
  McpOAuthGrant --> McpOAuthToken
  McpOAuthRequest --> McpOAuth
  RequestUser --> Bearer
  RequestUser --> Pat
  RequestUser --> Session
  RequestUser --> ViewToken

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
```

## 担当する範囲

- セッション、PAT、MCP の OAuth のアクセストークンからの利用者の解決
- パスコードのハッシュと、閲覧トークンの発行と検証
- 署名に使う秘密鍵 (`JWT_SECRET`) の解決

## 担当しない範囲

- ログインと OAuth のコールバックのルートは [`routes/`](../../routes/README.md)、プロバイダとの通信は [`lib/oauth`](../oauth/README.md) が担当します
- 文書とフォルダの閲覧や管理の可否は [`lib/documents`](../documents/README.md) と [`lib/folders`](../folders/README.md) で判定します
- PAT の生成、ハッシュ、形式の検査は `packages/shared` にあります (`pat.ts` は再エクスポートします)

## 注意

- セッションの利用者は、PAT の解決より前に引きます。`resolvePatAuth` は、利用者が未設定の場合に PAT の利用者を `c.get('user')` にも保存します。順序を逆にすると、スコープの足りない PAT がログイン中の利用者として扱われます
- `JWT_SECRET` の代用の鍵は、`ENVIRONMENT` が `development` の場合にだけ使います。それ以外で未設定なら例外を投げます
- 保存済みのパスコードハッシュは反復回数を持ちません。`PASSCODE_PBKDF2_ITERATIONS` (50000) を変えると、既存のパスコードは照合できなくなります
- 閲覧トークンの署名鍵はパスコードハッシュを含むため、パスコードを変えると発行済みのトークンは無効になります
- テストは `apps/api/tests/` にあります
