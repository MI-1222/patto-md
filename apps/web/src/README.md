# src

Web のソースコードです。`pages/` が URL ごとの画面、`components/` が画面の部品、`lib/` が画面から使うロジックを持ちます。Worker の入口とミドルウェアもここに置きます。

## ファイル

| ファイル        | 内容                                                                                                 |
| :-------------- | :--------------------------------------------------------------------------------------------------- |
| `worker.ts`     | Worker の入口。閲覧ページとフォルダのページを静的な HTML で返す経路を先に処理し、残りを Astro へ渡す |
| `middleware.ts` | `workers.dev` で受けた SSR の要求を、正規のオリジン (`FRONTEND_ORIGIN`) へ転送                       |

## ディレクトリ

| ディレクトリ                          | 内容                                               |
| :------------------------------------ | :------------------------------------------------- |
| [`components/`](components/README.md) | React の island と Astro の部品                    |
| [`layouts/`](layouts/README.md)       | 全ページ共通のレイアウト                           |
| [`lib/`](lib/README.md)               | API の呼び出し、描画、ブラウザの保存などのロジック |
| [`test-utils/`](test-utils/README.md) | 複数のテストで使う補助                             |

`pages/` と `styles/` は、ここで説明します。

### pages/ の画面と URL

| URL                              | ファイル                                   | 配信                  | 画面                                                                                                                                       |
| :------------------------------- | :----------------------------------------- | :-------------------- | :----------------------------------------------------------------------------------------------------------------------------------------- |
| `/`                              | `index.astro`                              | 静的                  | 公開の画面 (ドラッグ&ドロップ)                                                                                                             |
| `/documents`                     | `documents/index.astro`                    | 静的                  | 公開文書の一覧と自分の文書の一覧 (`?mine=1`)                                                                                               |
| `/my?tab=tokens`                 | `my/index.astro`                           | 静的                  | 設定 (アカウント、API トークン、OAuth クライアント、表示名、ログアウト)。`tab=tokens` が無い URL は、ブラウザで `/documents?mine=1` へ転送 |
| `/oauth/authorize`               | `oauth/authorize.astro`                    | 静的                  | MCP の OAuth の同意の画面                                                                                                                  |
| `/terms`                         | `terms.astro`                              | 静的                  | 利用規約                                                                                                                                   |
| `/privacy`                       | `privacy.astro`                            | 静的                  | 情報の取り扱い                                                                                                                             |
| `/migrate`                       | `migrate.astro`                            | 静的                  | ブラウザに保存した情報を、正規のオリジンへ移す画面                                                                                         |
| `/p/:id`                         | `p/[id]/index.astro`                       | SSR または静的な HTML | 文書の閲覧                                                                                                                                 |
| `/p/:id/edit`                    | `p/[id]/edit.astro`                        | SSR                   | 文書の編集                                                                                                                                 |
| `/p/:id/collab`                  | `p/[id]/collab.astro`                      | SSR                   | 同時編集                                                                                                                                   |
| `/f/:slug`                       | `f/[slug].astro`                           | SSR または静的な HTML | フォルダのページ。別名の URL は正規の slug へ 301 で転送                                                                                   |
| `/api/assets/*`                  | `api/assets/[...path].ts`                  | SSR                   | 添付の配信を API へ中継 (認証情報は転送しない)                                                                                             |
| `/viewer-shell`、`/folder-shell` | `viewer-shell.astro`、`folder-shell.astro` | 静的                  | Worker がメタタグを差し込んで返す HTML                                                                                                     |
| 404、500                         | `404.astro`、`500.astro`                   | 静的                  | エラーの画面                                                                                                                               |

環境変数 `VIEWER_SHELL` が `1` の場合の GET の要求では、`/p/:id` と `/f/:slug` を、Worker が静的な HTML にメタタグを差し込んで返します。この経路で扱えない場合は、SSR のページが応答します。

### styles/

`global.css` の 1 ファイルです。Tailwind CSS v4 と typography プラグインの読み込み、ダーク配色の指定、行番号リンクとハイライト、表、Mermaid の図、数式、印刷の表示を定義し、`layouts/BaseLayout.astro` が読み込みます。ページの地の色、文字色、書体は、`layouts/BaseLayout.astro` の `<html>` のクラスで指定します。

## 関係図

矢印は import の向きで、点線の矢印は import ではない関係です。このディレクトリのファイルを青の太い枠、下のディレクトリを緑、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart TD
  worker["worker.ts"]
  mw["middleware.ts"]
  pages["pages/"]
  layouts["layouts/"]
  components["components/"]
  lib["lib/"]
  stylesDir["styles/"]
  astro["@astrojs/cloudflare の<br>既定の入口"]
  api["apps/api の Worker"]
  shared["packages/shared"]

  worker --> lib
  worker --> astro
  mw --> lib
  pages --> layouts
  pages --> components
  pages --> lib
  layouts --> components
  layouts --> lib
  layouts --> stylesDir
  components --> lib
  lib --> shared
  lib -. "HTTP" .-> api
  lib -. "静的な HTML を取得（ASSETS）" .-> pages

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef sub fill:#e6efe3,stroke:#6a8a5f,stroke-width:1px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class worker,mw own
  class pages,layouts,components,lib,stylesDir sub
  class astro,api,shared ext
```

## 担当する範囲

- URL と画面の対応、SSR でのデータの取得と応答ヘッダーの設定
- Worker の入口での経路の振り分けと、正規のオリジンへの転送

## 担当しない範囲

- 画面の部品は `components/`、ロジックは `lib/` に置き、`pages/` は取得と組み立てに留めます
- データの保存と認可は [`apps/api`](../../api/README.md) が担当します

## 注意

- `pages/` に置いたファイルは URL になります。README やメモを置きません
- `workers.dev` からの転送は、SSR は `middleware.ts`、静的な HTML を返す Worker の経路は `lib/shell`、静的なページはブラウザ (`layouts/BaseLayout.astro` のスクリプト) の 3 か所で行います。条件は `lib/site/canonical-redirect.ts` が持ちます
- 文書とフォルダのページは、取得に失敗すると本文の無い `Response` を返し、Astro に `404.astro` か `500.astro` を描画させます
- `worker.ts`、`middleware.ts`、資産の配信の設定のテストは `__tests__/`、`pages/` のテストは各ディレクトリの `__tests__/`、`global.css` のテストは `styles/__tests__/` にあります
