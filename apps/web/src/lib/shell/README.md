# lib/shell

閲覧ページ (`/p/<id>`) とフォルダのページ (`/f/<slug>`) を、Astro の SSR を通さず、ビルド済みの静的な HTML に文書やフォルダごとのメタタグを差し込んで返す Worker の処理です。Workers の CPU 時間を抑えるための経路で、本文と画面はブラウザで描画します。扱えない場合は SSR に処理を渡します。

## ファイル

| ファイル                | 内容                                                        |
| :---------------------- | :---------------------------------------------------------- |
| `viewerShellHandler.ts` | 閲覧ページの要求への応答                                    |
| `folderShellHandler.ts` | フォルダのページの要求への応答 (404 と別名からの転送を含む) |
| `shellCommon.ts`        | 2 つの処理が共有する判定、API への接続、応答の組み立て      |
| `shellTemplate.ts`      | 静的な HTML に入れる目印の文字列の定義と、値の差し込み      |

## 関係図

実線の矢印は import の向き、点線の矢印はラベルに示した import 以外の関係です。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Entry["src/worker.ts"]
  Pages["pages の viewer-shell・<br>folder-shell"]
  Viewer["viewerShellHandler.ts"]
  Folder["folderShellHandler.ts"]
  Common["shellCommon.ts"]
  Template["shellTemplate.ts"]
  Libs["lib/api・lib/ogp・<br>lib/folders・lib/site"]
  Api["API の Worker"]
  Assets["静的な資産<br>（ASSETS）"]

  Entry --> Viewer
  Entry --> Folder
  Pages --> Template
  Viewer --> Common
  Viewer --> Template
  Folder --> Common
  Folder --> Template
  Viewer --> Libs
  Folder --> Libs
  Common --> Libs
  Viewer -.->|"Service Binding か fetch"| Api
  Folder -.->|"Service Binding か fetch"| Api
  Common -.->|"静的な HTML の取得"| Assets

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class Viewer,Folder,Common,Template own
  class Entry,Pages,Libs,Api,Assets ext
```

## 担当する範囲

- 環境変数 `VIEWER_SHELL` が `1` のときの、2 つのページの GET の要求への応答

## 担当しない範囲

- 静的な HTML の元になるページ: `pages` の `viewer-shell.astro` と `folder-shell.astro`
- 本文と一覧の表示: `components/viewer`、`components/folders`
- 閲覧ページの OGP の値の決定: `lib/ogp`
- SSR の経路: `pages/p/`、`pages/f/`

## 注意

- `apps/web/wrangler.jsonc` の `VIEWER_SHELL` は `1` で、この経路は有効です。空にすると、2 つのページは SSR で応答します。Worker を通すパスは同じファイルの `run_worker_first` で指定しています
- `shellTemplate.ts` は、`layouts/` が出力する `robots` と `article:*` のメタタグを、属性の順を含めた正規表現で探します。出力の形を変えると、タグの削除が効かなくなります
- Astro のミドルウェアを通らないため、`workers.dev` からの転送はここでも行います
- 受けた要求の認証情報は API へ中継しません
- テストは `__tests__/` にあります。ビルドした HTML と Worker を通すテストは、`apps/web/tests/built-worker.test.mjs` にあります
