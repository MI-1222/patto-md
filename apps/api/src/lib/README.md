# lib

API Worker のルート、ミドルウェア、Durable Object (`collab/`)、MCP ツールから呼ぶ共通処理を置くディレクトリです。認証、文書、フォルダ、HTTP、ストレージなどの領域ごとにディレクトリを分けています。

## ファイル

| ファイル       | 内容                                                           |
| :------------- | :------------------------------------------------------------- |
| `d1-errors.ts` | D1 のエラーが、slug や別名の重複か、外部キー制約の違反かの判定 |

## ディレクトリ

| ディレクトリ                        | 内容                                                    |
| :---------------------------------- | :------------------------------------------------------ |
| [`auth/`](auth/README.md)           | セッション、PAT、パスコード、閲覧トークン、所有者の判定 |
| [`documents/`](documents/README.md) | 文書の登録、閲覧の認可、一覧の条件、履歴、延長          |
| [`folders/`](folders/README.md)     | フォルダの認可と、D1 の読み書き                         |
| [`http/`](http/README.md)           | CORS、キャッシュ、レートリミット、Turnstile、エラー応答 |
| [`mcp/`](mcp/README.md)             | MCP のツールと、ツールが共有する処理                    |
| [`oauth/`](oauth/README.md)         | GitHub と Discord の OAuth2                             |
| [`policy/`](policy/README.md)       | 匿名の利用、無期限の公開、編集できるフォルダの判定      |
| [`storage/`](storage/README.md)     | R2 の操作と、利用者ごとの保存容量の集計                 |

## 関係図

矢印は import の向きです。各要素は、このディレクトリを青の太い枠、下のディレクトリを緑、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart TD
  Routes["routes/"]:::ext
  Middlewares["middlewares/"]:::ext
  Collab["collab/"]:::ext

  McpTools["mcp/tools/"]:::sub
  Mcp["mcp/"]:::sub
  Documents["documents/"]:::sub
  Folders["folders/"]:::sub
  Auth["auth/"]:::sub
  Policy["policy/"]:::sub
  Storage["storage/"]:::sub
  Http["http/"]:::sub
  Oauth["oauth/"]:::sub
  D1Errors["d1-errors.ts"]:::own

  Routes --> McpTools
  Routes --> Documents
  Routes --> Folders
  Routes --> Oauth
  Middlewares --> Auth
  Middlewares --> Http
  Middlewares --> Policy
  Collab --> Documents
  McpTools --> Mcp
  McpTools --> Documents
  McpTools --> Folders
  Mcp --> Policy
  Mcp --> Storage
  Documents --> Auth
  Documents --> Folders
  Documents --> Storage
  Documents --> Collab
  Folders --> Auth
  Folders --> Http
  Folders --> D1Errors

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef sub fill:#e6efe3,stroke:#6a8a5f,stroke-width:1px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
```

## 担当する範囲

- 複数の入口 (REST API、MCP、同時編集) で同じ結果にする判定と手順
- D1 と R2 への読み書きのうち、ルートの外に取り出したもの

## 担当しない範囲

- パスの定義と応答の組み立ては [`routes/`](../routes/README.md) が担当します (認可の関数の一部は、返す `Response` まで作ります)
- Hono のミドルウェアは [`middlewares/`](../middlewares/README.md) にあります
- 同時編集の部屋は [`collab/`](../collab/README.md) にあります
- Web や CLI と共有するスキーマ、定数、計算は [`packages/shared`](../../../../packages/shared/README.md) にあります

## 注意

- D1 のエラーは種類を表すコードを持たないため、`d1-errors.ts` はメッセージの断片で判定します。制約やトリガーの名前、文言を変える場合は、判定も合わせて直します
- テストは `apps/api/tests/` にあります
