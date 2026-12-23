# packages/shared

`@patto-md/shared` は、API、Web、CLI が共有する zod のスキーマ、定数、型、ユーティリティ、Markdown の画像の参照の解析と置換をまとめたパッケージです。ビルドの手順は無く、`package.json` の `exports` が TypeScript のソースを直接指し、利用する側がそれぞれ取り込みます。

## コマンド

```sh
pnpm --filter @patto-md/shared typecheck   # tsc --noEmit
pnpm --filter @patto-md/shared test        # vitest run
```

## ディレクトリ

| ディレクトリ            | 内容               |
| :---------------------- | :----------------- |
| [`src/`](src/README.md) | パッケージのソース |

## 関係図

矢印は import の向きです。各要素は、下のディレクトリを緑、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Api["apps/api"]
  Web["apps/web"]
  Cli["packages/cli"]
  subgraph Src["src"]
    Index["index.ts<br>（パッケージの入口）"]
    Markdown["markdown<br>（別の入口）"]
  end

  Api --> Index
  Web --> Index
  Cli --> Index
  Api -->|scan、replace、path| Markdown
  Web --> Markdown
  Cli --> Markdown

  classDef sub fill:#e6efe3,stroke:#6a8a5f,stroke-width:1px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class Index,Markdown sub
  class Api,Web,Cli ext
```

## 担当する範囲

- 経路 (REST API、MCP、Web、CLI) をまたいで同じである必要がある入力の形、上限値、文言、計算
- D1 の行と、通信でやり取りする型
- 画像の参照の解析と置換

主な入口は次のとおりです。すべての入口は `package.json` の `exports` にあります。

- `@patto-md/shared`: 定数、型、スキーマ、ユーティリティ。`zod` の `z` も再エクスポート
- `@patto-md/shared/markdown`: 画像の参照の解析と置換 (remark に依存)
- `@patto-md/shared/markdown/scan`、`/replace`、`/path`: remark を読み込まずに使う部分
- `@patto-md/shared/markdown/testing`: 画像の書き方の事例表 (テスト専用)

## 担当しない範囲

- D1、R2 の読み書き、認可、レート制限の実行は `apps/api`
- 画面、ブラウザでの描画と画像の変換は `apps/web`
- ローカルのファイルの読み込みと設定は [`packages/cli`](../cli/README.md)

## 注意

- `.` の入口は `markdown/` を再エクスポートしません。remark への依存を分けるためです
- 相対 import は拡張子 `.ts` まで書きます。API のテストが Node.js の型の除去 (`--experimental-strip-types`) でソースを直接読むためで、`enum` のように型を消すだけでは動かない構文は使えません (`erasableSyntaxOnly`)
- 入口を増やすときは `package.json` の `exports` に追加します
- テストは、各ソースのディレクトリの `__tests__/` に置きます
