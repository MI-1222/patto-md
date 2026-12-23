# src

`@patto-md/shared` のソースです。`index.ts` が `constants/`、`models/`、`schemas/`、`utils/` を再エクスポートし、`markdown/` は別の入口にしています。

## ファイル

| ファイル   | 内容                                                                                                                      |
| :--------- | :------------------------------------------------------------------------------------------------------------------------ |
| `index.ts` | パッケージの入口。4 つのディレクトリと zod の `z` の再エクスポート、API のヘルスチェックの応答に使う `SHARED_MODULE_NAME` |

## ディレクトリ

| ディレクトリ                        | 内容                                               |
| :---------------------------------- | :------------------------------------------------- |
| [`constants/`](constants/README.md) | 上限値、期限、選択肢、通信の契約の定数             |
| [`markdown/`](markdown/README.md)   | Markdown の画像の参照の解析と置換                  |
| [`models/`](models/README.md)       | D1 の行と、同時編集の通信の型                      |
| [`schemas/`](schemas/README.md)     | REST API と MCP の入出力の zod スキーマ            |
| [`utils/`](utils/README.md)         | トークン、有効期限、タグ、フォルダなどの純粋な処理 |

## 関係図

矢印は import の向きです。各要素は、このディレクトリを青の太い枠、下のディレクトリを緑で表します。

```mermaid
flowchart TD
  Index["index.ts"]
  Schemas["schemas"]
  Utils["utils"]
  Models["models"]
  Constants["constants"]
  Markdown["markdown<br>（index.ts からは読み込まない）"]

  Index --> Schemas
  Index --> Utils
  Index --> Models
  Index --> Constants
  Schemas --> Utils
  Schemas --> Constants
  Utils -->|型のみ| Models
  Utils --> Constants
  Models -->|型のみ| Constants

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef sub fill:#e6efe3,stroke:#6a8a5f,stroke-width:1px,color:#1b2430
  class Index own
  class Schemas,Utils,Models,Constants,Markdown sub
```

## 担当する範囲

- パッケージの入口と、共有するコードの依存の向き。`constants/` が最も内側で、`schemas/` は `utils/` と `constants/`、`utils/` は `models/` と `constants/` を読み込みます
- `markdown/` はほかの 4 つに依存せず、単独で完結します

## 担当しない範囲

- D1、R2、ファイルシステム、DOM など、特定の実行環境に依存する処理は各アプリ

## 注意

- テストは各下のディレクトリの `__tests__/` に置きます
