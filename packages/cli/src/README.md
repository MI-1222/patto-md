# src

CLI のソースです。`index.ts` が `cac` でコマンドとオプションを定義し、`commands/` の処理を呼びます。

## ファイル

| ファイル   | 内容                                                                                                 |
| :--------- | :--------------------------------------------------------------------------------------------------- |
| `index.ts` | コマンド (`login`、`logout`、`whoami`、`publish`、ファイル名だけの省略形) の定義と、実行の入口 `run` |
| `types.ts` | コマンドのオプション、設定ファイル、読み込んだ画像の型                                               |

## ディレクトリ

| ディレクトリ                      | 内容                                       |
| :-------------------------------- | :----------------------------------------- |
| [`commands/`](commands/README.md) | コマンドごとの処理                         |
| [`lib/`](lib/README.md)           | 通信、認証、設定、ファイルの解決などの部品 |

## 関係図

矢印は import の向きです。各要素は、このディレクトリを青の太い枠、下のディレクトリを緑、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Index["index.ts"]
  Types["types.ts"]
  Commands["commands"]
  Lib["lib"]
  Shared["packages/shared"]
  Package["package.json"]

  Index --> Commands
  Index -->|raw-options.ts| Lib
  Index --> Types
  Index -->|版の番号| Package
  Commands --> Lib
  Commands -->|型のみ| Types
  Lib -->|型のみ| Types
  Commands --> Shared
  Lib --> Shared
  Types -->|型のみ| Shared

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef sub fill:#e6efe3,stroke:#6a8a5f,stroke-width:1px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class Index,Types own
  class Commands,Lib sub
  class Shared,Package ext
```

## 担当する範囲

- コマンドラインの定義 (コマンド、オプションの名前と説明) と、実行の振り分け

## 担当しない範囲

- 各コマンドの処理は [`commands/`](commands/README.md)、部品は [`lib/`](lib/README.md)
- プロセスの起点は `packages/cli/bin/patto-md.js`

## 注意

- 引数の解析器 (cac) は、数値として読める値を数値に変えます。`run` が解析前の引数から文字列に戻すのは、`--folder` (`-f`) と `--tag` です。文字列を受けるオプションを増やすときや扱いを変えるときは、値の型を確かめます
- 版の番号は、ビルド時に `package.json` から取り込みます
- テストは `packages/cli/tests/` に置きます
