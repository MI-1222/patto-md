# constants

上限値、期限、選択肢のリスト、ヘッダー名や Cookie 名などの定数を、分野ごとのファイルにまとめています。API、Web、CLI が同じ値を参照します。

## ファイル

| ファイル        | 内容                                                                                              |
| :-------------- | :------------------------------------------------------------------------------------------------ |
| `index.ts`      | 定数の再エクスポート                                                                              |
| `abuse.ts`      | 通報の理由の選択肢と表示名、詳細の最大文字数                                                      |
| `auth.ts`       | パスコードの文字数、閲覧トークンと OAuth セッションの有効期限、Cookie 名、OAuth の提供元          |
| `collab.ts`     | 同時編集のメッセージの種別、Close Code、接続や部屋の上限、エラーの文言                            |
| `document.ts`   | タイトル、Slug、概要の制約、公開状態と公開範囲の選択肢、履歴の最大件数                            |
| `expiration.ts` | 有効期限のプリセット、猶予の日数、R2 のキーの接頭辞とライフサイクルの日数                         |
| `folder.ts`     | フォルダの slug の形式と予約語、別名、件数、階層の深さの上限                                      |
| `mcp.ts`        | MCP の本文の大きさ、画像の件数、一覧の件数の上限                                                  |
| `mcp-oauth.ts`  | MCP の OAuth 認可の接頭辞、有効期限、クライアントの上限、許可するリダイレクト先                   |
| `mime.ts`       | アップロードを許可する MIME タイプ                                                                |
| `profile.ts`    | 表示名の最大文字数                                                                                |
| `rate-limit.ts` | API ごとのレート制限の回数とウィンドウ (`_LIMIT` と `_WINDOW_SECONDS` の対)                       |
| `tag.ts`        | タグの長さと件数、絞り込みの式の制約                                                              |
| `tokens.ts`     | 編集用・本文更新用のトークンと PAT の接頭辞と形式、スコープ、有効期限                             |
| `turnstile.ts`  | Turnstile のヘッダー名、試験用のキー、検証の URL                                                  |
| `upload.ts`     | ファイルと添付の大きさと件数、署名付き URL の有効期限と条件付き書き込みのヘッダー、OGP 画像の制約 |

## 関係図

矢印は import の向きです。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Schemas["schemas"]
  Utils["utils"]
  Models["models"]
  Turnstile["apps/api の Turnstile の処理"]
  Index["index.ts"]
  Folder["folder.ts"]
  Document["document.ts"]
  Each["分野ごとの定数"]
  TurnstileConst["turnstile.ts"]

  Index --> Each
  Folder --> Document
  Schemas --> Each
  Utils --> Each
  Models -->|型のみ| Each
  Turnstile --> TurnstileConst

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class Index,Folder,Document,Each,TurnstileConst own
  class Schemas,Utils,Models,Turnstile ext
```

## 担当する範囲

- 複数の経路やパッケージで同じである必要がある値
- 値の根拠の説明 (各定数の doc コメント)

## 担当しない範囲

- 値を使った検査は [`schemas/`](../schemas/README.md)、計算は [`utils/`](../utils/README.md)
- 運用者がデプロイごとに変える設定は、API の環境変数 (`apps/api/wrangler.jsonc` の `vars` など)
- API だけが使う上限は `apps/api` の側。例えば、利用者ごとの文書数と容量は `apps/api/src/lib/storage/storage-quota.ts` にあります

## 注意

定数の外にも同じ値を持つ場所があり、片方だけを変えるとずれます。

- `MAX_TAGS_PER_FOLDER` (200) は、D1 のマイグレーション (`apps/api/migrations/0008_folders_tags_aliases.sql`) の制約とトリガーにも同じ値があります
- `R2_LIFECYCLE_DELETE_DAYS_MAP` を変えても、R2 は変わりません。ライフサイクルルールはバケットの設定に手作業で適用します
- ファイルの大きさの上限は `BYTES_PER_MIB` (1024 × 1024) の倍数です。コメントや文言の「MB」は MiB の意味です

テストは `__tests__/` に置きます。
