# markdown

Markdown の画像の参照を抽出し、リンク先の原文での範囲だけを書き換えて URL を置き換えます。Web と CLI は、remark で構文木にする `parseMarkdown` を `@patto-md/shared/markdown` から読み込みます。API の MCP は、Workers の CPU 時間を抑えるために、軽い走査の `scanImageReferences` を使います。

## ファイル

| ファイル         | 内容                                                                                     |
| :--------------- | :--------------------------------------------------------------------------------------- |
| `index.ts`       | `@patto-md/shared/markdown` の入口                                                       |
| `parser.ts`      | 本文を remark で解析し、画像の参照、タイトル、画像にならない書き方を返す `parseMarkdown` |
| `traverse.ts`    | 構文木の走査 (画像の参照、参照の定義、最初の H1、画像にならない書き方の抽出)             |
| `destination.ts` | 画像のリンク先の原文での範囲を記録する remark のプラグイン                               |
| `replace.ts`     | 記録した範囲のリンク先の書き換え                                                         |
| `scan.ts`        | remark を使わずに画像の参照を探す走査 `scanImageReferences`                              |
| `path.ts`        | 参照のパスの正規化と、外部の URL、配信パス (`/api/assets/`) の判定                       |
| `types.ts`       | 解析結果の型と、画像にならない書き方の説明の文言 (`NON_IMAGE_NOTATION_LABELS`)           |

## ディレクトリ

| ディレクトリ                    | 内容                              |
| :------------------------------ | :-------------------------------- |
| [`testing/`](testing/README.md) | 画像の書き方の事例表 (テスト専用) |

## 関係図

矢印は import の向きで、それ以外の関係は線にラベルを付けています (`types.ts` への型の import は省略)。各要素は、このディレクトリを青の太い枠、下のディレクトリを緑、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  WebCli["apps/web、packages/cli"]
  Mcp["apps/api の MCP"]
  Index["index.ts"]
  Parser["parser.ts"]
  Destination["destination.ts"]
  Traverse["traverse.ts"]
  Replace["replace.ts"]
  Scan["scan.ts"]
  Path["path.ts"]
  Testing["testing<br>（事例表）"]

  WebCli --> Index
  Mcp --> Scan
  Mcp --> Replace
  Mcp --> Path
  Index --> Parser
  Index --> Replace
  Index --> Scan
  Parser --> Destination
  Parser --> Traverse
  Traverse --> Path
  Replace --> Path
  Scan --> Path
  Testing -.->|テストで結果を比較| Scan

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef sub fill:#e6efe3,stroke:#6a8a5f,stroke-width:1px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class Index,Parser,Destination,Traverse,Replace,Scan,Path own
  class Testing sub
  class WebCli,Mcp ext
```

## 担当する範囲

- インラインと参照形式の画像の抽出と、リンク先の置換
- 画像にならない書き方 (HTML の `<img>`、`![[...]]`、成り立たない `![...](...)`) の検出

## 担当しない範囲

- 画像のファイルとの突き合わせは経路ごと (`apps/web/src/lib/markdown/`、`packages/cli/src/lib/markdown.ts`、`apps/api/src/lib/mcp/mcp.ts`)
- HTML への描画は `apps/web/src/lib/markdown/`

## 注意

- `scan.ts` は `parseMarkdown` の近似です。抽出の規則を変えるときは両方を直し、`testing/` の事例表で確かめます。違いが出うる書き方は `scan.ts` の冒頭の doc コメントにあります
- `normalizeRelativePath` は `..` を最上位で止め、先頭の `/` を最上位からの相対とみなします。ファイルシステムのパスの解決には使えません
- `replaceMarkdownImageUrls` は範囲で書き換えるため、参照を抽出したときと同じ文字列を渡します
- テストは `__tests__/` に置きます
