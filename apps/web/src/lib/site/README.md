# lib/site

公開先を `workers.dev` から独自ドメインへ移した場合の処理です。共有済みのリンクの転送と、ブラウザに保存した情報を移す画面 (`/migrate`) の操作を置きます。

## ファイル

| ファイル                | 内容                                                           |
| :---------------------- | :------------------------------------------------------------- |
| `canonical-redirect.ts` | `workers.dev` への要求を正規のオリジンへ転送するかの判定と応答 |
| `clientRedirect.ts`     | 静的なページ向けの、ブラウザでの転送先の判定                   |
| `migration-page.ts`     | `/migrate` の画面の、移行元と移行先の操作                      |

## 関係図

矢印は import の向きです。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Server["src/middleware.ts・<br>lib/shell"]
  Layout["layouts の BaseLayout"]
  Page["pages の migrate"]
  Canonical["canonical-redirect.ts"]
  Client["clientRedirect.ts"]
  Migration["migration-page.ts"]
  Storage["lib/storage/migration.ts"]

  Server --> Canonical
  Layout --> Client
  Page --> Migration
  Client --> Canonical
  Migration --> Canonical
  Migration --> Storage

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class Canonical,Client,Migration own
  class Server,Layout,Page,Storage ext
```

## 担当する範囲

- 正規のオリジン (`FRONTEND_ORIGIN`) への転送の規則
- 移行の画面の操作

## 担当しない範囲

- 移す情報の収集、符号化、取り込み: `lib/storage`
- API 側のオリジンの扱い: `apps/api`

## 注意

- サーバー (ミドルウェアと `lib/shell`) とブラウザは、同じ `resolveCanonicalRedirect` で判定します
- `/migrate` は転送しません。転送すると、移行元のオリジンに保存した情報を読めなくなります
- 移行先は、フラグメントをアドレスバーから消した後、利用者がボタンを押すまで取り込みません。他のサイトのリンクで、知らないトークンを足されないためです
- 移行先で保存に失敗した場合は、受け取った情報とボタンを残します。フラグメントは消した後のため、残さないと、やり直す手段が無くなります
- テストは `__tests__/` にあります
