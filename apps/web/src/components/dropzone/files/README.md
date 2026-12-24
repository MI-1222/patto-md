# components/dropzone/files

受け付けたファイルを本文と添付に分け、本文が参照する画像と照合して、一覧、プレビュー、公開の欄を表示します。

## ファイル

| ファイル                    | 内容                                                     |
| :-------------------------- | :------------------------------------------------------- |
| `DropZone.tsx`              | ドロップとファイル選択の受付欄                           |
| `useFileDrop.ts`            | ドロップや選択の処理と、本文・本文の候補・添付への分類   |
| `useMarkdownReconcile.ts`   | 本文の解析、画像の照合、プレビュー用 URL の管理          |
| `SelectedFileList.tsx`      | 受け付けた内容の表示。ファイル構成とプレビューの切り替え |
| `FileListNotices.tsx`       | ファイルの問題や不足している画像の知らせ                 |
| `MarkdownFilesSection.tsx`  | 本文の Markdown の表示と選び直し                         |
| `AssetList.tsx`             | 添付の一覧と照合の結果                                   |
| `MarkdownPreview.tsx`       | 公開前の本文のプレビュー                                 |
| `MissingAssetsModal.tsx`    | 不足している画像の追加と、同名ファイルの選択             |
| `PublishForm.tsx`           | 選んだ後の 2 列と 1 列の配置、ボット検証、公開の操作     |
| `PublishSettingsFields.tsx` | 公開範囲、パスコード、有効期限の入力欄                   |

## 関係図

矢印は import の向きです。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Container["DropZoneContainer"] --> Drop["DropZone"]
  Container --> Hooks["useFileDrop・<br>useMarkdownReconcile"]
  Container --> List["SelectedFileList"]
  Container --> Missing["MissingAssetsModal"]
  List --> Parts["FileListNotices・<br>MarkdownFilesSection・<br>AssetList"]
  List --> Preview["MarkdownPreview"]
  List --> Form["PublishForm"]
  Form --> Settings["PublishSettingsFields"]
  Preview --> Mermaid["mermaid"]
  Form --> Turnstile["turnstile"]
  Form --> Warning["notices の<br>AnonymousUploadWarning"]
  Missing --> Shell["ui の ModalShell"]
  Hooks --> Lib["lib の publish・markdown・<br>api/pipeline"]
  Hooks --> Shared["packages/shared の markdown"]

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class Drop,Hooks,List,Missing,Parts,Preview,Form,Settings own
  class Container,Mermaid,Turnstile,Warning,Shell,Lib,Shared ext
```

## 担当する範囲

- ファイルの受付と分類
- 照合の実行と、その結果の表示
- 公開の設定の入力と、公開できない理由の表示

## 担当しない範囲

- Markdown の解析: `packages/shared` の `markdown`
- 参照と添付の突合: [`lib/markdown/`](../../../lib/markdown/README.md)
- フォルダの走査とファイルの検査: [`lib/publish/`](../../../lib/publish/README.md)
- 公開の実行: [`dropzone/`](../README.md) の `useDocumentPublish`

## 注意

- `useMarkdownReconcile` に渡す候補の選択の `Map` は、状態として保持したものを渡します。描画のたびに作り直すと、照合を繰り返します
- サイズの上限は、定数とは別に画面の文言にも書かれています (`DropZone.tsx`、`FileListNotices.tsx`)。`MAX_SINGLE_FILE_SIZE`、`MAX_TOTAL_FILE_SIZE` (`packages/shared`)、`MAX_RAW_IMAGE_FILE_SIZE` (`lib/storage/compressPolicy.ts`) を変えるときは、文言も直します
- テストは `__tests__/` にあります
