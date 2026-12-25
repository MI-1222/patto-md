# lib/api

ブラウザと SSR から API を呼ぶクライアントを置くディレクトリです。API の失敗は `ApiError` とその派生クラスで表します。公開と更新の手順は `pipeline/` にあります。

## ファイル

| ファイル                   | 内容                                                                               |
| :------------------------- | :--------------------------------------------------------------------------------- |
| `index.ts`                 | `client`、`documentPage`、`userProfile`、公開と更新のパイプラインの再エクスポート  |
| `client.ts`                | 署名の発行と R2 への送信、文書、フォルダ、タグ、認証、通報、API トークンの呼び出し |
| `baseUrl.ts`               | API のベース URL と `fetch` 関数 (Service Binding 優先) の解決                     |
| `errors.ts`                | `ApiError` などのエラー型と、エラーの種類の判定                                    |
| `request.ts`               | Cookie 付きで JSON の要求を送り、失敗を `ApiError` にする共通処理                  |
| `documentRequest.ts`       | `/api/documents/:id` 以下への要求の送信                                            |
| `documentAdmin.ts`         | 文書の整理、延長、削除                                                             |
| `folderAdmin.ts`           | フォルダの作成、更新、移動、削除、別名、タグの削除                                 |
| `revisions.ts`             | リビジョン履歴の一覧、本文、保存の設定                                             |
| `mcpOAuthClients.ts`       | MCP の OAuth クライアントの一覧、発行、削除                                        |
| `mcpOAuthConsent.ts`       | MCP の OAuth の同意の画面の内容の取得と、許可と拒否の送信                          |
| `userProfile.ts`           | 同時編集で見せる表示名の取得と保存                                                 |
| `sharedSessionRequests.ts` | ログインと所有者の照会のうち、進行中の同じ要求の共有                               |
| `documentPage.ts`          | 取得に失敗したページが返すステータス (404 か 500) の決定                           |
| `oauthLogin.ts`            | OAuth のログインを始める URL の組み立てと、失敗の文言                              |

## ディレクトリ

| ディレクトリ                      | 内容                     |
| :-------------------------------- | :----------------------- |
| [`pipeline/`](pipeline/README.md) | 公開と更新のパイプライン |

## 関係図

矢印は import の向きで、点線の矢印は通信です。このディレクトリのファイルを青の太い枠、下のディレクトリを緑、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  index["index.ts"]
  documentAdmin["documentAdmin.ts"]
  revisions["revisions.ts"]
  folderAdmin["folderAdmin.ts"]
  userProfile["userProfile.ts"]
  mcpOAuth["mcpOAuthClients.ts<br>mcpOAuthConsent.ts"]
  sharedReq["sharedSessionRequests.ts"]
  documentPage["documentPage.ts"]
  documentRequest["documentRequest.ts"]
  client["client.ts"]
  request["request.ts"]
  baseUrl["baseUrl.ts"]
  errors["errors.ts"]
  pipeline["pipeline/"]
  api["apps/api"]
  r2["R2"]

  index --> client
  index --> documentPage
  index --> userProfile
  index --> pipeline
  pipeline --> client
  documentAdmin --> client
  documentAdmin --> documentRequest
  revisions --> client
  revisions --> documentRequest
  folderAdmin --> client
  folderAdmin --> request
  userProfile --> client
  userProfile --> request
  mcpOAuth --> client
  mcpOAuth --> request
  sharedReq --> client
  sharedReq --> baseUrl
  documentPage --> client
  documentRequest --> request
  client --> baseUrl
  client --> errors
  request --> errors
  client -. "HTTP" .-> api
  request -. "HTTP" .-> api
  client -. "署名付き URL へ PUT" .-> r2

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef sub fill:#e6efe3,stroke:#6a8a5f,stroke-width:1px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class index,documentAdmin,revisions,folderAdmin,userProfile,mcpOAuth,sharedReq,documentPage,documentRequest,client,request,baseUrl,errors own
  class pipeline sub
  class api,r2 ext
```

## 担当する範囲

- API の URL、認証情報の付け方、応答とエラーの扱い
- R2 の署名付き URL への送信 (`uploadToR2`)

## 担当しない範囲

- 要求と応答の型と zod スキーマは `packages/shared` に置きます
- 画面の状態と文言の表示は `components/`、一括の実行の制御は [`lib/documents`](../documents/README.md) が担当します
- ブラウザに保存するトークンは [`lib/storage`](../storage/README.md) が担当します

## 注意

- ブラウザでの API の接続先は、`window.__PATTO_API_URL__`、`PUBLIC_API_URL`、`http://localhost:8787` の順で決まります。`window.__PATTO_API_URL__` は `layouts/BaseLayout.astro` と `lib/shell/shellTemplate.ts` が設定します
- `sharedSessionRequests.ts` はブラウザ専用です。進行中の要求をモジュールで共有するため、サーバー側で使うと利用者の間で結果が混ざります
- `uploadToR2` は、署名に含まれるヘッダー (`Content-Type` と `If-None-Match: *`) だけを付けます
- テストは `__tests__/` にあります (添付の中継 `pages/api/assets` のテストも含みます)
