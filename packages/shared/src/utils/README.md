# utils

ファイルや DB を読み書きしない共有の処理です。トークンの生成と照合、R2 のキー、有効期限の判定、タグとフォルダの正規化と階層の計算を担います。API (Workers)、ブラウザ、Node.js で使えるように、Web 標準の API (`crypto`、`Headers`、`TextEncoder` など) を使っています。

## ファイル

| ファイル              | 内容                                                                     |
| :-------------------- | :----------------------------------------------------------------------- |
| `index.ts`            | 再エクスポート                                                           |
| `token.ts`            | 編集用・本文更新用のトークンの生成、SHA-256 のハッシュ化、定数時間の比較 |
| `pat.ts`              | パーソナルアクセストークンの生成、照合、有効期限の計算、伏せ字の表示     |
| `mcp-oauth.ts`        | MCP の OAuth クライアントに登録できるリダイレクト URI の判定             |
| `passcode.ts`         | パスコードの文字数の判定                                                 |
| `mime.ts`             | 許可する MIME タイプの判定と、拡張子との変換                             |
| `asset.ts`            | R2 のキーの生成と検証、添付の配信の応答ヘッダー                          |
| `expiration.ts`       | 有効期限の状態の判定 (期限内、猶予、猶予の経過) と境界の日時の計算       |
| `folder.ts`           | フォルダの slug とタグの正規化、検証、ランダムな slug の生成             |
| `folder-hierarchy.ts` | フォルダの階層の経路、深さ、継承する公開範囲とパスコードの境界の計算     |
| `tag-filter.ts`       | タグの絞り込みの式の構文解析                                             |

## 関係図

矢印は import の向きの主なものです。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Schemas["schemas"]
  Pat["pat.ts"]
  Token["token.ts"]
  Asset["asset.ts"]
  Mime["mime.ts"]
  TagFilter["tag-filter.ts"]
  Folder["folder.ts"]
  McpOAuth["mcp-oauth.ts"]
  Hierarchy["folder-hierarchy.ts"]
  Models["models"]
  Constants["constants"]

  Schemas --> Mime
  Schemas --> TagFilter
  Schemas --> Folder
  Schemas --> McpOAuth
  McpOAuth --> Constants
  Pat --> Token
  Asset --> Mime
  TagFilter --> Folder
  Hierarchy -->|型のみ| Models
  Pat --> Constants
  Asset --> Constants
  Folder --> Constants
  Hierarchy --> Constants

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class Pat,Token,Asset,Mime,TagFilter,Folder,Hierarchy,McpOAuth own
  class Schemas,Models,Constants ext
```

## 担当する範囲

- 経路をまたいで同じ結果になる必要がある純粋な処理

## 担当しない範囲

- D1 の行の書き換えと SQL は `apps/api` (`folder-hierarchy.ts` は値の計算だけ)
- zod の検証は [`schemas/`](../schemas/README.md)

## 注意

- `asset.ts` の `generateR2Key`、`sanitizeFileName`、有効期限の接頭辞は、R2 のキーの長さを決めます。クライアントは仮のキー (`generatePlaceholderR2Key`) で置換した本文の大きさを申告し、署名は大きさを含みます。長さが変わる変更をすると、API と版の違う Web や CLI では、本文のアップロードが失敗します
- `folder-hierarchy.ts` と同じ規則が、API の SQL (`prepareSubtreeRecompute`) にもあります。片方を変えるときは両方を直します
- `mime.ts` の `resolveFileMimeType` は、指定された型を許可リストで検査せずに返します
- テストは `__tests__/` に置きます
