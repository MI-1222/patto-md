# schemas

REST API の要求と応答、MCP のツールの入力の zod スキーマと、そこから導く型です。上限値は `constants/` から読み、検証で拒否するときの文言もここで定義します。

## ファイル

| ファイル                  | 内容                                                                               |
| :------------------------ | :--------------------------------------------------------------------------------- |
| `index.ts`                | スキーマの再エクスポート (`document-fields.ts` と `query-input.ts` は除く)         |
| `upload.ts`               | アップロードの署名の要求と応答                                                     |
| `document.ts`             | 文書の登録、閲覧、一覧、更新、整理、延長、削除、パスコード照合、所有権、添付の登録 |
| `revision.ts`             | 履歴の一覧、詳細、保存の設定                                                       |
| `folder.ts`               | フォルダと別名の作成、更新、移動、削除、一覧、解決、パスコード照合                 |
| `document-list-filter.ts` | 文書一覧の絞り込み (`GET /api/documents` と MCP で共有)                            |
| `tag.ts`                  | タグ、タグの一覧、絞り込みの式                                                     |
| `tag-count.ts`            | タグの件数の一覧 (`GET /api/tags` と MCP)                                          |
| `mcp.ts`                  | MCP のツールの入力                                                                 |
| `mcp-oauth.ts`            | MCP の OAuth クライアントの発行、一覧、削除と、同意の API                          |
| `auth.ts`                 | ログイン中の利用者の確認とログアウトの応答                                         |
| `pat.ts`                  | パーソナルアクセストークンの発行、一覧、失効                                       |
| `profile.ts`              | 表示名の正規化と更新                                                               |
| `abuse.ts`                | 通報の要求と応答                                                                   |
| `site-config.ts`          | 運用者の設定の公開 (`GET /api/config`) と、制限で拒否するときの文言                |
| `document-fields.ts`      | 文書のタイトルと Slug の項目を組み立てる部品 (内部用)                              |
| `query-input.ts`          | クエリ文字列の空文字を未指定にする前処理 (内部用)                                  |

## 関係図

矢印は import の向きの主なものです。ほかのスキーマを読み込まず、読み込まれることも無いファイル (`auth.ts` など) は省略しています。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Mcp["mcp.ts"]
  TagCount["tag-count.ts"]
  ListFilter["document-list-filter.ts"]
  Folder["folder.ts"]
  Document["document.ts"]
  Upload["upload.ts"]
  Tag["tag.ts"]
  Fields["document-fields.ts"]
  Query["query-input.ts"]
  Base["utils、constants"]

  Mcp --> ListFilter
  McpOAuth["mcp-oauth.ts"]
  Pat["pat.ts"]
  McpOAuth --> Pat
  McpOAuth --> Base
  Mcp --> Folder
  Mcp --> Document
  TagCount --> ListFilter
  TagCount --> Query
  ListFilter --> Folder
  ListFilter --> Tag
  ListFilter --> Query
  Folder --> Document
  Folder --> Tag
  Document --> Tag
  Document --> Fields
  Upload --> Fields
  Document --> Base
  Tag --> Base

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class Mcp,McpOAuth,Pat,TagCount,ListFilter,Folder,Document,Upload,Tag,Fields,Query own
  class Base ext
```

## 担当する範囲

- 経路をまたぐ入力の検証と正規化 (前後の空白の除去、タグの正規化、絞り込みの式の構文木への変換)
- 応答の形の定義

## 担当しない範囲

- 認可、所有者の確認、容量の確認など、D1 や利用者の状態が要る検査は `apps/api`
- 上限値の定義は [`constants/`](../constants/README.md)

## 注意

- MCP の添付は、REST の `documentAttachmentCommitSchema` を通りません。添付の上限を変えるときは、`mcp.ts` と `apps/api` の MCP の処理も確かめます
- 応答のスキーマを変えると、Web と CLI の読み取りに影響します。API と Web は同時に切り替わるとは限らず、CLI は利用者の手元に古い版が残ります
- テストは `__tests__/` に置きます
