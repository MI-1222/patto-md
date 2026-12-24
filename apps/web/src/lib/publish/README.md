# lib/publish

公開の画面の入力を扱うロジックを置くディレクトリです。受け取ったファイルの走査と分類、投稿先のフォルダとタグの解釈を担当します。

## ファイル

| ファイル             | 内容                                                             |
| :------------------- | :--------------------------------------------------------------- |
| `scanFiles.ts`       | ドロップやファイル選択のファイルの走査と、本文と添付への分類     |
| `destination.ts`     | 投稿先のフォルダの選択肢、タグの入力の解釈、整理の要求の組み立て |
| `bulkOrganize.ts`    | 複数の文書の整理での、文書 1 件分の要求の組み立て                |
| `tagSuggest.ts`      | 入力中の語に合うタグの候補の絞り込み                             |
| `publishedMarker.ts` | 公開した直後であることを閲覧ページへ伝える印                     |
| `types.ts`           | 公開する Markdown と添付ファイルの型                             |

## 関係図

矢印は import の向きです。このディレクトリのファイルを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  bulk["bulkOrganize.ts"]
  dest["destination.ts"]
  scan["scanFiles.ts"]
  types["types.ts"]
  suggest["tagSuggest.ts"]
  storage["lib/storage"]
  shared["packages/shared"]

  bulk --> dest
  scan --> types
  scan --> storage
  scan --> shared
  dest --> shared
  bulk --> shared
  suggest --> shared

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class bulk,dest,scan,types,suggest own
  class storage,shared ext
```

## 担当する範囲

- ファイルの走査、隠しファイルと本文の候補の判定
- 投稿先とタグの入力の解釈 (公開の画面のほか、整理の画面でも使用)

## 担当しない範囲

- 公開の実行は [`lib/api/pipeline`](../api/pipeline/README.md)、画像の照合は [`lib/markdown`](../markdown/README.md) が担当します
- 画面は [`components/dropzone`](../../components/dropzone/README.md) と [`components/destination`](../../components/destination/README.md) にあります

## 注意

- 本文の候補は拡張子 `.md`、`.markdown` か MIME タイプ `text/markdown` で判定し、`.txt` は本文にしません
- テストは `__tests__/` にあります
