# tests/helpers

API のテストが共有する部品です。D1 と R2 の代用品、テストの準備、認証の装い方を置きます。テストそのものは `apps/api/tests/` にあります。

## ファイル

| ファイル                  | 内容                                                       |
| :------------------------ | :--------------------------------------------------------- |
| `sqlite-d1.ts`            | `node:sqlite` に全マイグレーションを適用した D1 の代用品   |
| `memory-r2.ts`            | メモリ上の R2 の代用品。呼び出しの記録と失敗の注入ができる |
| `racing-db.ts`            | 認可の後や書き込みの直前の割り込みを再現する D1 のラッパー |
| `collab-room-recorder.ts` | 部屋への通知を記録する `COLLAB_ROOM` の代わり              |
| `document-rows.ts`        | 文書の行の挿入                                             |
| `folder-rows.ts`          | 最上位のフォルダの行の挿入                                 |
| `session.ts`              | ログイン中の利用者のセッション Cookie                      |
| `clock.ts`                | テストの間の時刻の固定 (回数の制限の枠をまたがないため)    |
| `request.ts`              | 要求ごとに異なるクライアント IP (回数の制限を避けるため)   |
| `document-list-filter.ts` | 文書の一覧の絞り込みのテストの環境                         |
| `folders-api.ts`          | フォルダの API のテストの環境                              |
| `mcp-curation-api.ts`     | SQLite を使う MCP のテストの環境と、応答の読み取り         |
| `mcp-mocks.ts`            | MCP のテストの D1 と R2 のモック、定数、アプリの組み立て   |
| `pat-mocks.ts`            | PAT のテストの利用者と、D1 と R2 のモック                  |

## 関係図

ラベルの無い矢印は import の向き、ラベルのある矢印はファイルの読み込みです。ほかの部品を読み込まない `pat-mocks.ts` と `clock.ts` は省いています。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart TD
  list["document-list-filter.ts"]
  foldersapi["folders-api.ts"]
  curation["mcp-curation-api.ts"]
  mocks["mcp-mocks.ts"]
  sqlite["sqlite-d1.ts"]
  r2["memory-r2.ts"]
  racing["racing-db.ts"]
  rows["document-rows.ts<br>folder-rows.ts"]
  session["session.ts"]
  request["request.ts"]
  recorder["collab-room-recorder.ts"]
  routes["src/routes"]
  migrations["migrations/"]

  list --> sqlite
  list --> rows
  list --> session
  list --> routes
  foldersapi --> sqlite
  foldersapi --> request
  foldersapi --> recorder
  foldersapi --> routes
  curation --> sqlite
  curation --> r2
  curation --> racing
  curation --> rows
  curation --> routes
  mocks --> routes
  sqlite -->|"SQL を読み込む"| migrations

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class list,foldersapi,curation,mocks,sqlite,r2,racing,rows,session,request,recorder own
  class routes,migrations ext
```

## 担当する範囲

- テストで共有する代用品と準備

## 担当しない範囲

- テストの本体: `apps/api/tests/` の `*.test.ts`
- ほかのパッケージのテストの部品: 各パッケージの中

## 注意

- D1 の代用品には 2 系統あります。`sqlite-d1.ts` は実際のマイグレーションと SQL を実行し、`mcp-mocks.ts` と `pat-mocks.ts` は SQL を模したモックです。SQL の挙動まで確かめられるのは `sqlite-d1.ts` です
- `sqlite-d1.ts` が持つ D1 の操作は、`prepare`、`bind`、`first`、`all`、`run`、`batch` だけです
- 代用品自体のテストは `apps/api/tests/` の `sqlite-d1-helper.test.ts`、`memory-r2-helper.test.ts`、`racing-db-helper.test.ts` にあります
