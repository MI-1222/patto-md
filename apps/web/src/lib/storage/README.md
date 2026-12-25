# lib/storage

ブラウザに保存する情報 (トークン、公開した文書の ID、通報の記録、目次の開閉) と、アップロード前の画像の処理を置くディレクトリです。R2 などのサーバー側のストレージは扱いません。

## ファイル

| ファイル                | 内容                                                                  |
| :---------------------- | :-------------------------------------------------------------------- |
| `index.ts`              | 保存の操作と画像の圧縮の再エクスポート                                |
| `tokens.ts`             | トークンの保存と取得の入口                                            |
| `documentTokens.ts`     | 編集用と更新用のトークンの `localStorage` への保存と、権限の判定      |
| `passcodeViewTokens.ts` | パスコードの照合後の閲覧トークンの、Cookie と `localStorage` への保存 |
| `myDocuments.ts`        | このブラウザで公開した文書の ID の一覧                                |
| `reports.ts`            | 通報した文書の ID の一覧                                              |
| `outlinePreference.ts`  | 閲覧ページの横の目次を閉じたかの保存                                  |
| `migration.ts`          | 保存した情報を、別のオリジンへ URL のフラグメントで移す処理           |
| `compress.ts`           | 画像の縮小と WebP への変換                                            |
| `compressPolicy.ts`     | 圧縮の定数、見積り、スキップの判定、寸法とファイル名の決定            |
| `imageMetadata.ts`      | JPEG、PNG、WebP のメタデータの除去と、アニメーションの判定            |

## 関係図

矢印は import (再エクスポートを含む) の向きで、点線の矢印は読み書きです。このディレクトリのファイルを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  index["index.ts"]
  migration["migration.ts"]
  tokens["tokens.ts"]
  doc["documentTokens.ts"]
  view["passcodeViewTokens.ts"]
  my["myDocuments.ts"]
  reports["reports.ts"]
  outline["outlinePreference.ts"]
  compress["compress.ts"]
  policy["compressPolicy.ts"]
  meta["imageMetadata.ts"]
  local["localStorage"]
  cookie["document.cookie"]

  index --> tokens
  index --> my
  index --> reports
  index --> compress
  index --> policy
  tokens --> doc
  tokens --> view
  view --> doc
  doc --> my
  migration --> tokens
  migration --> my
  compress --> policy
  compress --> meta
  doc -.-> local
  outline -.-> local
  my -.-> local
  reports -.-> local
  view -.-> cookie

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class index,migration,tokens,doc,view,my,reports,compress,policy,meta own
  class local,cookie ext
```

## 担当する範囲

- ブラウザの保存領域の形式、件数の上限、読み書き
- アップロード前の画像の縮小 (長辺 1920 px、品質 0.8。`DEFAULT_MAX_DIMENSION`、`DEFAULT_QUALITY`) と、メタデータの除去。SVG と GIF は、どちらの対象にもせず原本のまま扱います

## 担当しない範囲

- R2 への送信は [`lib/api`](../api/README.md) の `uploadToR2` が担当します
- 移行の画面の操作は [`lib/site`](../site/README.md) にあります
- 公開するファイルと合計のサイズの上限の定数は `packages/shared` に置きます

## 注意

- `localStorage` のキー名や保存の形式を変えると、匿名で公開した文書の編集用のトークンを読めなくなります
- トークンの記録が件数の上限 (100 件、`MAX_STORED_COUNT`) で古い順に消されるのは、閲覧トークンだけの記録です。編集用か更新用のトークンを持つ記録は、この上限では消しません
- 閲覧トークンの Cookie 名は `PASSCODE_AUTH_COOKIE_PREFIX` から作り、API が確かめる名前と一致させます
- テストは `__tests__/` にあります
