# 開発

patto-mdの 構成, データの持ち方, 開発環境, 検証, デプロイ をまとめる。

## 構成

Web, API の2つの Cloudflare Workers で動く。同時編集は、APIのWorkerに置いた Durable Object が、文書ごとの部屋として受け持つ。ブラウザとCLIは、ファイルの実体をR2へ直接アップロードする。APIは 署名の発行, メタデータの登録, 権限の判定, 配信 を受け持つ。APIがR2に書き込むのは、MCPの公開と更新, 有効期限の延長, 履歴の版の退避, 同時編集の保存 のときである。

```mermaid
flowchart LR
  Browser["ブラウザ"]
  CLI["CLI（packages/cli）"]
  Agent["AIエージェント（MCP クライアント）"]
  Web["patto-md-web（Astro on Workers）"]
  API["patto-md-api（Hono on Workers）"]
  D1[("D1（メタデータ）")]
  R2[("R2（本文・画像）")]
  Room["CollabRoom（Durable Objects）"]
  OAuth["GitHub / Discord（OAuth）"]
  Turnstile["Turnstile"]

  Browser -->|ページの取得| Web
  Web -->|Service Binding| API
  Browser -->|署名・登録・更新| API
  CLI -->|PAT| API
  Agent -->|Streamable HTTP（PAT か OAuth）| API
  Browser -->|署名付きURLでアップロード| R2
  CLI -->|署名付きURLでアップロード| R2
  API --> D1
  API --> R2
  API --> OAuth
  API --> Turnstile
  Browser -->|同時編集のWebSocket| API
  API -->|接続の転送| Room
  Room --> D1
  Room --> R2
```

| パッケージ        | 内容                                                                                                                         | テスト      |
| :---------------- | :--------------------------------------------------------------------------------------------------------------------------- | :---------- |
| `apps/api`        | HonoのAPI。D1のマイグレーション(`migrations/`), ログイン(OAuth), PAT, MCPの認可サーバー, Remote MCP, 同時編集(`src/collab/`) | `node:test` |
| `apps/web`        | Astro(`@astrojs/cloudflare`)のサーバー描画とReactのIsland, Tailwind CSS v4                                                   | Vitest      |
| `packages/cli`    | CLI(`patto-md`)。tsupで依存ごと1つのファイルにまとめる                                                                       | Vitest      |
| `packages/shared` | zodのスキーマ, 定数, モデル, ユーティリティ。Markdownの解析(`@patto-md/shared/markdown`)も含む                               | Vitest      |

依存の向きは`packages/shared`から`apps/api`, `apps/web`, `packages/cli` への一方向で、アプリどうしは参照しない。

### ディレクトリのREADME

`apps/`と`packages/`のソースのあるディレクトリには、`README.md`を置く。役割, ファイルの一覧, 関係図, 担当する範囲 を書く。

- ファイルの追加, 削除, 改名や、役割の変更をしたときは、同じコミットで`README.md`と関係図を直す
- `apps/web/src/pages/`と`apps/web/public/`には置かない。中のMarkdownがそのまま公開されるため。`pages/`の説明は`apps/web/src/README.md`に書く
- ファイルの一覧, 下のディレクトリへのリンク, 相対リンクの指す先 は、`pnpm run test`の`scripts/readme.test.mjs`が検査する。説明文と関係図の内容は検査しない

### 画面の設計書

画面を直すときは、次の2つを先に読む。画面を変えたら、同じコミットで直す。

- [画面の設計書](https://github.com/MI-1222/patto-md/blob/main/apps/web/docs/design/README.md) (`apps/web/docs/design/`): 画面ごとの優先度、視線の流れ、操作
- [`DESIGN.md`](https://github.com/MI-1222/patto-md/blob/main/apps/web/DESIGN.md) (`apps/web/DESIGN.md`): 全画面に共通する見た目と文言の規則

## データの持ち方

### D1

| テーブル                    | 内容                                                                                                         |
| :-------------------------- | :----------------------------------------------------------------------------------------------------------- |
| `documents`                 | 文書のメタデータ。公開範囲, 有効期限, トークンとパスコードのハッシュ, 所有者, 所属フォルダ, OGP用の画像      |
| `attachments`               | 文書の添付                                                                                                   |
| `document_tags`             | 文書のタグ                                                                                                   |
| `document_revisions`        | 履歴の版。更新で置き換えられた版の タイトル, 本文のキー, 実行した人 を持つ。履歴を保存する文書だけに行が入る |
| `folders`                   | フォルダ。親子の関係, 経路, 深さ, 実効の公開範囲                                                             |
| `folder_aliases`            | フォルダの別名                                                                                               |
| `user_api_tokens`           | PATのハッシュ, 末尾の4文字, 権限                                                                             |
| `oauth_clients`             | MCPのOAuthクライアント。Client Secret のハッシュ, リダイレクトURI                                            |
| `oauth_authorization_codes` | 認可コードのハッシュ, 権限, PKCE の値                                                                        |
| `oauth_grants`              | 利用者の許可。権限, リフレッシュトークンのハッシュ                                                           |
| `user_profiles`             | 利用者の表示名。表示名を設定した利用者だけに行がある                                                         |
| `collab_usage_daily`        | 同時編集の部屋の、日ごと(UTC)の稼働時間                                                                      |
| `abuse_reports`             | 通報。通報した人のIPアドレスは、ハッシュにして保存する                                                       |

- 利用者のアカウントのテーブルは無い。文書とフォルダは、所有者をOAuthの 提供元, 利用者ID の2列で持つ。PAT, OAuthの3つのテーブル, `user_profiles` は`<提供元>:<利用者ID>`の1列で持つ
- トークンとパスコードは、ハッシュだけを保存する
- タグの種類の上限と、フォルダの別名の重複は、D1のトリガーで検査する
- 同時編集中の文書は、`documents.collab_until`に期限を持つ。期限までは、部屋の外からの本文の更新を断る
- 同時編集の途中の状態は、部屋ごとの Durable Object の SQLite に置き、D1とR2へ確定する

### R2

キーは有効期限の種類ごとのプレフィックスで始まる。

| 有効期限 | プレフィックス |
| :------- | :------------- |
| 24時間   | `exp-1d/`      |
| 7日間    | `exp-7d/`      |
| 30日間   | `exp-30d/`     |
| 無期限   | `permanent/`   |

- 本文と添付のキーは`<プレフィックス>uploads/<UUID>/<ファイル名>`である。署名付きURLには`If-None-Match: *`を含め、既存のキーへの上書きを拒否する
- 履歴の版の本文は`<プレフィックス>revisions/<文書ID>/...`に置く
- 有効期限を延長すると(`renew`)、新しいプレフィックスのキーへ実体をコピーし、本文の画像の参照を書き換えてから、古いキーを削除する。プレフィックスが変わらないときは、同じキーに書き直してライフサイクルの起点を新しくする。履歴の版の本文にある画像の参照は書き換えない
- 有期のプレフィックスの実体は、R2のライフサイクルルールで削除する(`exp-1d/`は8日, `exp-7d/`は14日, `exp-30d/`は37日。起点はアップロードの時点)
- APIがその場で削除するのは、延長で置き換えた古いキー, MCPの更新と同時編集で置き換えた本文, 上限を超えた履歴や保存をやめた履歴の本文, 文書から外れたOGP用の画像 である
- 文書の削除はD1の状態を変えるだけで、R2の実体を消さない。Webと REST API の更新は、置き換えた本文を消さない。更新で外れた添付は、どの経路でも消さない。`permanent/`の実体は、これらの場合に残り続ける

## 無料枠を前提にした設計

Cloudflareの無料枠の範囲で運用することを前提に、Workersの CPU時間と、D1の 読み取り, 書き込み を抑えている。

- 公開と更新の時点の Markdownの解析, 画像の突き合わせ, 画像の変換, OGP用の画像の生成 と、差分の計算は、ブラウザで行う
- ブラウザとCLIは、ファイルの実体をWorkersを通さずにR2へ直接アップロードする
- 閲覧ページは小さい文書だけをサーバーで描画し、大きい文書と入れ子の深い文書はブラウザで描画する
- 有効期限は閲覧の時点で判定する。期限切れの文書を探す定期処理(Cron)と、常駐のサーバーは置かない
- 一覧は総件数を数えず、1件多く読んで次のページの有無を返す。公開文書の一覧は部分インデックスで先頭だけを読む
- 保存容量の集計は、所有者, 状態, 有効期限 のインデックスで、数える文書だけを読む。削除済みの文書と、猶予の期間も過ぎた文書は読まない
- 画像の配信は、D1で 公開中の文書の添付, OGP用の画像 のキーかを確かめてから、R2を読む。登録されていないキーの要求はR2に届かない
- レート制限はWorkersの Cache API に回数を記録する(D1とKVを使わない)
- PATの最終使用日時は5分以上たったときだけ更新する
- 同時編集の部屋は WebSocket Hibernation を使い、定期のタイマーを持たない。部屋の数と1日の稼働時間に上限を置き、超えるときは通常の編集画面へ案内する

## 開発環境

### 必要なもの

- Node.js 22(22.23.4 以降)、24(24.16 以降)、または26(26.3 以降)。23と25は依存の動作条件から外れる。CIは Node.js 22 で動く
- pnpm 10(`packageManager`は`pnpm@10.33.0`)
- ローカルで公開を試すには、実際のR2のバケットとアクセスキーが要る。署名付きURLのアップロード先が実際のストレージになるため

### セットアップ

```sh
pnpm install
cp apps/api/.dev.vars.example apps/api/.dev.vars
cp apps/web/.env.example apps/web/.env
pnpm --filter @patto-md/api db:migrate:local
```

`apps/api/.dev.vars`に値を入れる。キーの意味は`.dev.vars.example`のコメントにある。

| キー                                                                                     | 用途                                                                                                                         |
| :--------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------- |
| `ENVIRONMENT`                                                                            | ローカルでは`development`にする                                                                                              |
| `CLOUDFLARE_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`    | R2の署名付きURLの発行                                                                                                        |
| `FRONTEND_ORIGIN`                                                                        | Webのオリジン。CORS, ログイン後の転送先, MCPが返す公開URL                                                                    |
| `TURNSTILE_SECRET_KEY`                                                                   | Turnstileの検証(ローカルはCloudflareの試験用のキー)                                                                          |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | OAuth                                                                                                                        |
| `AUTH_REDIRECT_BASE_URL`                                                                 | OAuthのコールバックのオリジン(任意)                                                                                          |
| `JWT_SECRET`                                                                             | ログインのセッション, 閲覧の許可, MCPのアクセストークン, 同時編集のチケット の署名。通報した人のIPアドレスのハッシュにも使う |

`apps/web/.env`には`PUBLIC_API_URL`と`PUBLIC_TURNSTILE_SITE_KEY`を書く。

### 起動

別々の端末で起動する。

```sh
pnpm dev:api   # http://localhost:8787
pnpm dev:web   # http://localhost:4321
```

`astro dev`では、閲覧ページのブラウザでの描画(Web Worker)が動かない。大きい文書と入れ子の深い文書は、原文の表示になる。

### スクリプト

| コマンド                                            | 内容                                                      |
| :-------------------------------------------------- | :-------------------------------------------------------- |
| `pnpm --filter @patto-md/api db:migrate:local`      | ローカルのD1にマイグレーションを当てる                    |
| `pnpm --filter @patto-md/api db:expire:local <ID>`  | ローカルの文書の有効期限を過去にする(期限切れの確認用)    |
| `pnpm --filter @patto-md/api db:suspend:local <ID>` | ローカルの文書を停止する(`db:unsuspend:local <ID>`で戻す) |
| `pnpm --filter @patto-md/api review:local`          | ローカルの文書の確認画面を開く                            |
| `pnpm --filter @patto-md/api review:remote`         | 本番の文書の確認画面を開く(停止と削除は本番に反映)        |

## 検証

リポジトリのルートで実行する。CIも同じ内容を`format:check`, `lint`, `typecheck`, `test`, `build`, `test:dist` の順で実行する。

```sh
pnpm run format:check   # 整形の確認 (Prettier)
pnpm run lint           # ESLint
pnpm run typecheck      # 型の検査
pnpm run test           # 単体テスト
pnpm run build          # 全パッケージのビルド
pnpm run test:dist      # ビルドしたWebのWorkerのテスト
```

APIの`build`は`wrangler deploy --dry-run`で、デプロイはしない。
`test:dist`は`apps/web/dist/`を読み込むため、`build`の後に実行する。

## APIドキュメント

ソースコードのdocコメントから、TypeDocで生成する。出力先は`api-docs/`で、Gitには含めない。

```sh
pnpm run docs
```

- 設定はルートの`typedoc.config.mjs`にある。`apps/*`と`packages/*`の`src`に加えて、READMEと`docs/`の文書も出力する
- `src/`, `scripts/`, `tests/helpers/`の下の`README.md`は、フォルダの並びに合わせた文書のページになる。ほかの場所にREADMEを増やすときは、`projectDocuments`の指定にも足す
- docコメントの` ```mermaid `のコードブロックは図として描画される(`@boneskull/typedoc-plugin-mermaid`)。mermaidは出力に同梱し、CDNから読み込まない
- 図はES moduleで読み込むため、`file://`で開くと描画されない。確認するときは、`api-docs/`をHTTPサーバーで配信する

## デプロイ

GitHub Actions のワークフローで行う。

| ワークフロー      | 契機                                                     | 内容                                                                                                  |
| :---------------- | :------------------------------------------------------- | :---------------------------------------------------------------------------------------------------- |
| `ci.yml`          | `main`と`release/**`へのPR。ほかのワークフローからも呼ぶ | 検証のコマンドを実行する                                                                              |
| `deploy.yml`      | `main`へのpush, 手動の実行                               | CIの後に、Webをビルドし、API, Web の順にデプロイする                                                  |
| `release-cli.yml` | `v*`のタグのpush                                         | CIの後にCLIをビルドし、Node.js 22と20で起動を確かめて、`patto-md-cli.tgz`を GitHub Release に添付する |
| `docs.yml`        | `main`へのpush, 手動の実行                               | TypeDocでAPIドキュメントを生成し、GitHub Pagesに公開する                                              |

- `docs.yml`で公開するには、リポジトリの Settings → Pages の Source を「GitHub Actions」にする
- `release-cli.yml`は、タグの版と`packages/cli/package.json`の`version`が一致しないと失敗する
- Releaseを新しく作るとき、`-`を含むタグはプレリリースになる。プレリリースは`releases/latest`の対象にならない

デプロイには次の値を使う。ソースコードには運用する環境のドメインを書かず、これらの値で渡す。

| 種類                        | 名前                                                                                                                                                                                       |
| :-------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub Actions の Secrets   | `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`                                                                                                                                            |
| GitHub Actions の Variables | `FRONTEND_ORIGIN`, `PUBLIC_API_URL`, `PUBLIC_TURNSTILE_SITE_KEY`                                                                                                                           |
| APIの Workers の secret     | `CLOUDFLARE_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `TURNSTILE_SECRET_KEY`, `GITHUB_CLIENT_SECRET`, `DISCORD_CLIENT_SECRET`, `JWT_SECRET`, `AUTH_REDIRECT_BASE_URL`(任意) |

- `ENVIRONMENT`, `GITHUB_CLIENT_ID`, `DISCORD_CLIENT_ID`, `R2_BUCKET_NAME` は`apps/api/wrangler.jsonc`の`vars`にある。`ENVIRONMENT`をsecretに登録しない
- 閲覧ページ(`/p/<ID>`)とフォルダのページ(`/f/<slug>`)は、サーバー描画をせずに静的なHTMLで返す(`apps/web/wrangler.jsonc`の`VIEWER_SHELL`が`1`)。空にするとサーバーで描画する
- 自分の環境で、ログインしていない利用者の公開を禁止するときは、`apps/api/wrangler.jsonc`の`vars`に`"ALLOW_ANONYMOUS_UPLOAD": "false"`を足す(ローカルは`apps/api/.dev.vars`)。未設定と空文字は許可で、`true`と`false`以外の値は、設定が不正であるとして`/api/config`と公開の要求が`500`を返す
  - 禁止すると、PATかセッションで利用者を特定できない文書の作成を拒否する。文書のトークンによる、既存の文書の更新は拒否しない
  - Webは`GET /api/config`で設定を取得し、作成画面にログインの案内を出して公開を止める。許可している場合は、悪質な文書を削除することがあるという注意書きを、作成画面と公開のボタンの近くに出す
- 自分の環境で、編集を指定のフォルダの中に限るときは、同じく`vars`に`"EDIT_PROTECTED_FOLDERS": "team,notes"`のように、フォルダのslugをカンマで区切って足す。未設定と空白だけの値は制限しない。slugの形式が不正な値と、20件を超える値は、設定が不正であるとして`/api/config`と書き込みの要求が`500`を返す
  - 指定したフォルダと、その下の階層のフォルダの中だけで、文書の作成、本文の更新、延長、整理、削除、履歴の設定、同時編集ができる。フォルダに入っていない文書と、指定の外の文書は、閲覧だけできる。MCPの`publish_document`, `update_document`, `delete_document`にも同じ制限がかかる
  - 指定の外の文書は、所有者でも削除や整理ができない。片付けるときは、いったん環境変数を外す
  - 保護フォルダは、環境変数を指定する前に作る。指定した後は、同じslugのフォルダの作成、slugの変更、別名の追加が拒否される(他の利用者が同じslugのフォルダを作り、制限をすり抜けるのを防ぐ)。slugは、現在のslugと別名のどちらでも引くため、slugを変えても保護は外れない
  - フォルダ自体の管理(作成、移動、設定、タグの削除)は制限しない。フォルダへの投稿の可否は、従来どおりフォルダの設定(投稿の受け付け、パスコード)で決まる。そのため、ログインした利用者だけに書かせるときは、`ALLOW_ANONYMOUS_UPLOAD`の禁止と、フォルダの投稿の受け付けの停止を組み合わせる
  - 署名(`POST /api/upload/sign`)は、フォルダを受け取らないため制限しない。保護フォルダの外への登録は、登録の時点で拒否される
- 自分の環境に構築するときは、`apps/api/wrangler.jsonc`の D1の`database_id`, R2のバケット名, OAuthのクライアントID と、`apps/web/wrangler.jsonc`の Turnstileのサイトキー を自分のものに変える。WebのService Bindingは、APIのWorker名`patto-md-api`を前提にしている
- D1のマイグレーションはデプロイに含まれない。マイグレーションを含む版は、デプロイの前に`pnpm --filter @patto-md/api db:migrate:remote`で本番のD1に当てる。当て忘れると、足りない列やテーブルを参照するAPIがエラーになる
- R2のライフサイクルルール(上の日数)と、ブラウザからのアップロードを許すCORSは、バケットの設定として手で入れる。CORSでは、`PUT`と、署名に含めるヘッダー(`Content-Type`, `If-None-Match`)を許可する。ライフサイクルルールが無いと、期限の切れたファイルの実体が削除されない
- `FRONTEND_ORIGIN`が空のとき、APIは、要求先が`patto-md-api.<アカウント>.workers.dev`ならWebのオリジンを`patto-md-web.<アカウント>.workers.dev`と推定する。それ以外では`http://localhost:4321`になる
- Webは`workers.dev`で受けた要求を`FRONTEND_ORIGIN`(`https`のオリジン)へ転送する。`/migrate`と静的ファイルは転送しない。`/migrate`は、`workers.dev`のブラウザに保存したトークンと作成した文書の一覧を、正規のドメインへ移す画面である
