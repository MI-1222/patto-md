# packages/cli

手元の Markdown 文書と参照する画像を公開する CLI (`patto-md`) です。tsup が依存 (`@patto-md/shared` を含む) をまとめ、GitHub Release に添付する tgz として配ります (npm のレジストリには公開していません)。この README は CLI を開発する人向けで、インストールと使い方は [CLI と Remote MCP](https://github.com/MI-1222/patto-md/blob/main/docs/cli-and-mcp.md) にあります。

## コマンド

```sh
pnpm --filter @patto-md/cli build       # tsup で dist/ を作成
pnpm --filter @patto-md/cli dev         # tsup --watch
pnpm --filter @patto-md/cli typecheck   # tsc --noEmit
pnpm --filter @patto-md/cli test        # vitest run
node packages/cli/bin/patto-md.js --help   # ビルドした CLI をリポジトリのルートから実行
```

対象は Node.js 20 以降です (`engines`)。

## ファイル

| ファイル           | 内容                                                                                               |
| :----------------- | :------------------------------------------------------------------------------------------------- |
| `tsup.config.ts`   | ビルドの設定 (Node.js 20 向けの ESM、全依存の同梱、`LICENSE` の写し)                               |
| `vitest.config.ts` | テストの設定                                                                                       |
| `bin/patto-md.js`  | コマンドの起点。`dist/index.js` の `run` を呼び、捕捉されなかった例外を表示して終了コード 1 にする |
| `package.json`     | 版、`bin`、配布に含めるファイル (`dist`、`bin`)、スクリプト                                        |
| `tsconfig.json`    | 型チェックの設定                                                                                   |

## ディレクトリ

| ディレクトリ                    | 内容                   |
| :------------------------------ | :--------------------- |
| [`src/`](src/README.md)         | CLI のソース           |
| [`scripts/`](scripts/README.md) | ビルドで使うスクリプト |

## 関係図

矢印は import の向きで、それ以外の関係は線にラベルを付けています。各要素は、このディレクトリを青の太い枠、下のディレクトリを緑、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Bin["bin/patto-md.js"]
  Tsup["tsup.config.ts"]
  Src["src"]
  Scripts["scripts"]
  Shared["packages/shared"]
  Api["patto-md の API"]
  R2["R2"]

  Bin -->|ビルドした dist を読み込む| Src
  Tsup --> Scripts
  Tsup -.->|ビルドの入口| Src
  Src --> Shared
  Src -->|HTTP（PAT）| Api
  Src -->|署名付き URL へ PUT| R2

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef sub fill:#e6efe3,stroke:#6a8a5f,stroke-width:1px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class Bin,Tsup own
  class Src,Scripts sub
  class Shared,Api,R2 ext
```

## 担当する範囲

- 引数の解析、PAT と接続先の設定、ローカルのファイルの読み込みと検査、公開の実行

## 担当しない範囲

- 文書の更新、削除、期限の延長は CLI に無く、Web で行います (更新と削除は MCP でも可能)
- 画像の参照の解析と置換、上限値、入力の規則は [`packages/shared`](../shared/README.md)
- 認可と保存は `apps/api`

## 注意

- 依存はすべて `devDependencies` に置きます。`tsup.config.ts` の `noExternal` で同梱するため、tgz は依存を取得せずにインストールできます
- リリースは `v<版>` のタグの push (`.github/workflows/release-cli.yml`) で行います。タグと `package.json` の `version` が一致しないと失敗します
- 利用者の手元には古い版が残ります。API の要求と応答の形を変えるときは、古い CLI への影響を確かめます
- テストは `tests/` に置きます
