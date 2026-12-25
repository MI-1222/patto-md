# routes/documents

文書の API (`/api/documents`) です。操作ごとのルーターを置き、`index.ts` が 1 つのサブルーターにまとめます。

## ファイル

| ファイル               | 内容                                                               |
| :--------------------- | :----------------------------------------------------------------- |
| `index.ts`             | 各ルーターの合成                                                   |
| `create.ts`            | 登録 (`POST /`)                                                    |
| `list.ts`              | 一覧と絞り込み (`GET /`)                                           |
| `detail.ts`            | 本文とメタデータの取得 (`GET /:id`)                                |
| `update.ts`            | 更新 (`PUT /:id`)                                                  |
| `delete.ts`            | 論理削除 (`DELETE /:id`)                                           |
| `renew.ts`             | 延長 (有効期限の付け直し。`POST /:id/renew`)                       |
| `organize.ts`          | フォルダの移動とタグの付け替え (`PATCH /:id/organize`)             |
| `revisions.ts`         | 版の履歴の閲覧 (`GET /:id/revisions`、`GET /:id/revisions/:rev`)   |
| `revision-settings.ts` | 履歴の保存の有効と無効 (`PATCH /:id/revisions`)                    |
| `verify-passcode.ts`   | パスコードの照合と閲覧トークンの発行 (`POST /:id/verify-passcode`) |
| `ownership.ts`         | ログイン中の利用者が所有者かの照会 (`GET /:id/ownership`)          |
| `claim.ts`             | 編集用トークンを使った所有権の取得 (`POST /:id/claim`)             |
| `report.ts`            | 通報の受け付け (`POST /:id/report`)                                |
| `shared.ts`            | ルーター間で共有する保存容量の確認                                 |

## 関係図

矢印は import の向きで、主なものだけを示します。操作の近いファイルは 1 つの要素にまとめています。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart TD
  app["src/index.ts"]
  index["index.ts"]
  write["create.ts・update.ts<br>delete.ts・renew.ts"]
  manage["organize.ts・claim.ts<br>revision-settings.ts"]
  read["list.ts・detail.ts<br>revisions.ts・ownership.ts"]
  visitor["verify-passcode.ts<br>report.ts"]
  shared["shared.ts"]
  middlewares["middlewares/"]
  documents["lib/documents"]
  storage["lib/storage"]
  room["collab/"]

  app --> index
  index --> write
  index --> manage
  index --> read
  index --> visitor
  write --> shared
  write --> middlewares
  manage --> middlewares
  read --> middlewares
  visitor --> middlewares
  write --> documents
  manage --> documents
  read --> documents
  visitor --> documents
  write --> storage
  read --> storage
  write --> room
  manage --> room

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class index,write,manage,read,visitor,shared own
  class app,middlewares,documents,storage,room ext
```

## 担当する範囲

- 文書の登録から削除までの REST の操作
- 操作ごとの認可、条件付きの書き込み、失敗したときの後始末

## 担当しない範囲

- 署名付き URL の発行と添付の配信: [`routes/`](../README.md) の `upload.ts` と `assets.ts`
- 同時編集の接続と添付の登録: [`routes/`](../README.md) の `collab.ts`
- MCP からの文書の操作: [`lib/mcp/tools`](../../lib/mcp/tools/README.md)
- 凍結と解除: [`scripts`](../../../scripts/README.md)

## 注意

- Hono は登録順にルートを評価します。`/:id` と競合する固定のパスを足す場合は、`/:id` を持つルーターより前に登録します
- 本文の R2 キーを変える処理を足すときは、同時編集の貸出を確かめます
- 認可の後に、別の要求が文書を変える場合があります。`delete.ts`、`organize.ts`、`update.ts` などは、書き込みの条件で認可の根拠を確かめ直しています
- テストは `apps/api/tests/` にあります
