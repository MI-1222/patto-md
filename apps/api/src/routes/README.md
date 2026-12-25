# routes

API の URL ごとのハンドラーです。各ファイルがサブルーターを持ち、`src/index.ts` がマウントします。文書の API は `documents/` に分けています。各 API の条件と応答は、ソースの doc コメントにあります。

## ファイル

| ファイル                 | 内容                                                                                  |
| :----------------------- | :------------------------------------------------------------------------------------ |
| `upload.ts`              | R2 へ直接アップロードする署名付き URL の発行 (`POST /api/upload/sign`)                |
| `assets.ts`              | 添付と OGP 画像の配信 (`GET /api/assets/:key`)                                        |
| `collab.ts`              | 同時編集のチケットの発行、添付の登録、WebSocket の接続 (`/api/documents/:id/collab`)  |
| `folders.ts`             | フォルダの作成、一覧、更新、移動、削除、パスコードの照合、別名とタグ (`/api/folders`) |
| `tags.ts`                | タグの件数の一覧 (`GET /api/tags`)                                                    |
| `auth.ts`                | GitHub と Discord の OAuth ログインとセッション (`/api/auth`)                         |
| `user-tokens.ts`         | PAT の発行、一覧、失効 (`/api/user/tokens`)                                           |
| `user-oauth-clients.ts`  | MCP の OAuth クライアントの発行、一覧、削除 (`/api/user/oauth-clients`)               |
| `user-profile.ts`        | 同時編集で見せる表示名 (`/api/user/profile`)                                          |
| `mcp.ts`                 | Remote MCP の Streamable HTTP エンドポイント (`/api/mcp`、`/mcp`)                     |
| `oauth-metadata.ts`      | MCP の OAuth 認可のメタデータ (`/.well-known/`)                                       |
| `oauth-authorization.ts` | MCP の OAuth の同意の画面の内容と、許可と拒否 (`/api/oauth/authorize`)                |
| `oauth-token.ts`         | MCP の OAuth のトークンのエンドポイント (`/api/oauth/token`)                          |
| `oauth-revocation.ts`    | MCP の OAuth の失効のエンドポイント (`/api/oauth/revoke`)                             |
| `config.ts`              | 画面の出し分けに使うサイト設定 (`GET /api/config`)                                    |

## ディレクトリ

| ディレクトリ                        | 内容                          |
| :---------------------------------- | :---------------------------- |
| [`documents/`](documents/README.md) | 文書の API (`/api/documents`) |

## 関係図

矢印は import の向きで、主なものだけを示します。各要素は、このディレクトリを青の太い枠、下のディレクトリを緑、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart TD
  index["src/index.ts"]
  subgraph here["routes/"]
    documents["documents/"]
    collab["collab.ts"]
    folders["folders.ts"]
    upload["upload.ts"]
    assets["assets.ts"]
    tags["tags.ts"]
    auth["auth.ts"]
    user["user-profile.ts<br>user-tokens.ts<br>user-oauth-clients.ts"]
    mcp["mcp.ts"]
    oauth["oauth-authorization.ts<br>oauth-metadata.ts<br>oauth-token.ts<br>oauth-revocation.ts"]
    config["config.ts"]
  end
  middlewares["middlewares/"]
  lib["lib/"]
  room["collab/"]
  tools["lib/mcp/tools/"]

  index --> here
  here --> middlewares
  here --> lib
  collab --> room
  folders --> room
  documents --> room
  mcp --> tools

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef sub fill:#e6efe3,stroke:#6a8a5f,stroke-width:1px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class collab,folders,upload,assets,tags,auth,user,mcp,oauth,config own
  class documents sub
  class index,middlewares,lib,room,tools ext
```

## 担当する範囲

- 要求の検証、認可のミドルウェアの組み合わせ、応答の組み立て
- URL ごとのキャッシュの指定と回数の制限

## 担当しない範囲

- 複数の経路や MCP で共有する処理: [`lib/`](../lib/README.md)
- ミドルウェアの本体: [`middlewares/`](../middlewares/README.md)
- 部屋の中の処理: [`collab/`](../collab/README.md)
- 要求のスキーマと上限値: [`packages/shared`](../../../../packages/shared/README.md)

## 注意

- 文書、フォルダ、タグの読み取りの回数の制限は、`cf-connecting-ip` を持つ要求だけを数えます。Web の SSR は Service Binding で呼び、この値を渡さない前提です
- テストは `apps/api/tests/` にあります
