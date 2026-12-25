# components

Web アプリの画面を組み立てるコンポーネントと、画面の状態を扱うフックを、機能ごとのディレクトリに分けて置きます。ヘッダーやフッターなど一部は Astro のコンポーネントで、操作のある画面は主に React の island です。ページ (`pages/`) とレイアウト (`layouts/`) がここから読み込みます。

## ディレクトリ

| ディレクトリ                                    | 内容                                                 |
| :---------------------------------------------- | :--------------------------------------------------- |
| [`collab/`](collab/README.md)                   | 同時編集の画面                                       |
| [`common/`](common/README.md)                   | 全ページ共通のヘッダーとフッター                     |
| [`destination/`](destination/README.md)         | 投稿先 (フォルダとタグ) の入力欄と状態               |
| [`documentActions/`](documentActions/README.md) | 文書の整理、延長、削除のモーダルと、行の操作メニュー |
| [`documents/`](documents/README.md)             | 文書一覧の画面と、一括の操作                         |
| [`dropzone/`](dropzone/README.md)               | ファイルを受け付けて公開する画面                     |
| [`editor/`](editor/README.md)                   | 文書の編集画面                                       |
| [`folders/`](folders/README.md)                 | フォルダのページ                                     |
| [`mcpClients/`](mcpClients/README.md)           | MCP の OAuth クライアントの発行と管理                |
| [`mcpConsent/`](mcpConsent/README.md)           | MCP の OAuth の同意の画面                            |
| [`mermaid/`](mermaid/README.md)                 | Mermaid の図を描画する React コンポーネント          |
| [`my/`](my/README.md)                           | 設定 (アカウント、接続の管理、表示名、ログアウト)    |
| [`revisions/`](revisions/README.md)             | 変更履歴の一覧、差分、保存の設定                     |
| [`svg/`](svg/README.md)                         | アイコンとロゴ                                       |
| [`tags/`](tags/README.md)                       | タグの絞り込み、入力候補、削除の確認                 |
| [`tokens/`](tokens/README.md)                   | API トークンの発行と管理、クライアントの設定手順     |
| [`turnstile/`](turnstile/README.md)             | Cloudflare Turnstile のウィジェットとトークンの管理  |
| [`ui/`](ui/README.md)                           | モーダル、タブ、パスコード入力などの共通部品         |
| [`viewer/`](viewer/README.md)                   | 閲覧ページの操作バー、保護の解除、通報               |

## 関係図

矢印は主な import の向きです。各要素は、下のディレクトリを緑、ほかの場所を灰色の点線の枠で表します。多くの場所から使う `svg/`、`ui/`、`turnstile/`、`mermaid/` などは省いています。

```mermaid
flowchart LR
  Pages["pages・layouts"] --> common["common"]
  Pages --> dropzone["dropzone"]
  Pages --> documents["documents"]
  Pages --> editor["editor"]
  Pages --> collab["collab"]
  Pages --> viewer["viewer"]
  Pages --> folders["folders"]
  Pages --> my["my"]
  Pages --> mcpConsent["mcpConsent"]

  dropzone --> destination["destination"]
  documents --> documentActions["documentActions"]
  documents --> folders
  viewer --> documentActions
  viewer --> revisions["revisions"]
  editor --> revisions
  folders --> destination
  folders --> tags["tags"]
  documentActions --> destination
  destination --> folders
  destination --> tags
  my --> tokens["tokens"]
  my --> mcpClients["mcpClients"]

  classDef sub fill:#e6efe3,stroke:#6a8a5f,stroke-width:1px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class common,dropzone,documents,editor,collab,viewer,folders,my,mcpConsent,destination,documentActions,revisions,tags,tokens,mcpClients sub
  class Pages ext
```

## 担当する範囲

- 画面の表示、利用者の操作の受け付け、画面の状態
- 複数の画面で使う UI 部品

## 担当しない範囲

- ルーティングとサーバーでのデータ取得: `pages/`
- ページの骨格とメタタグ: [`layouts/`](../layouts/README.md)
- API の通信、ブラウザの保存領域、Markdown の変換、公開と更新のパイプライン: [`lib/`](../lib/README.md)
- API とブラウザで共有する型、スキーマ、定数: `packages/shared`

## 注意

- テストは、各ディレクトリの `__tests__/` にあります
