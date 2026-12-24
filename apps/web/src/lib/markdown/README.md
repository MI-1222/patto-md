# lib/markdown

Markdown をサニタイズ済みの HTML にする処理と、公開や更新の前に本文の画像参照と添付ファイルを突き合わせる処理です。HTML への変換は、閲覧ページのサーバー (Workers) での描画、編集画面のプレビュー、大きい文書の Web Worker での描画で共通です。

## ファイル

| ファイル                   | 内容                                                                      |
| :------------------------- | :------------------------------------------------------------------------ |
| `index.ts`                 | 再エクスポートの入口 (`@patto-md/shared/markdown` の画像参照の解析を含む) |
| `renderer.ts`              | `unified` による Markdown から HTML への変換 (`renderMarkdown`)           |
| `sanitizeSchema.ts`        | サニタイズで残す要素と属性の定義                                          |
| `pandocMath.ts`            | `$...$`、`$$...$$` を Pandoc と同じ規則で読む remark プラグイン           |
| `rehypeLineNumbers.ts`     | 行番号の属性と行リンクのアンカーの付与                                    |
| `rehypeMermaid.ts`         | Mermaid のコードをコードハイライトの対象から退避して戻す処理              |
| `rehypeTitleHeading.ts`    | 文書のタイトルと重なる先頭の見出しへの印付け                              |
| `rehypeImageBlock.ts`      | 画像 1 枚だけの段落への印付け                                             |
| `hastUtils.ts`             | `rehype` プラグイン共通の補助関数                                         |
| `description.ts`           | OGP と文書の概要に使う要約テキストの抽出                                  |
| `reconcile.ts`             | 本文の画像参照と添付ファイルの突き合わせ                                  |
| `renderPlacement.ts`       | サーバーで描画するか、ブラウザに回すかの判定                              |
| `browserRenderClient.ts`   | Web Worker での描画の起動、打ち切り、取り消し                             |
| `browserRenderWorker.ts`   | 描画を行う Web Worker の入口                                              |
| `browserRenderMessages.ts` | メインスレッドと Web Worker の間のメッセージの型                          |

## 関係図

実線の矢印は import の向き、点線の矢印はラベルに示した import 以外の関係です。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。プラグインとスキーマの要素は、`sanitizeSchema.ts`、`pandocMath.ts`、`rehype*.ts` をまとめたものです。

```mermaid
flowchart LR
  Page["pages/p/[id]"]
  Preview["lib/ui"]
  Viewer["lib/viewer"]
  Pipeline["lib/api/pipeline"]
  Index["index.ts"]
  Placement["renderPlacement.ts"]
  Client["browserRenderClient.ts"]
  Worker["browserRenderWorker.ts"]
  Renderer["renderer.ts"]
  Plugins["プラグインとスキーマ"]
  Reconcile["reconcile.ts"]
  Description["description.ts"]
  Math["lib/math の定数"]
  Shared["@patto-md/shared/markdown"]

  Page --> Index
  Page --> Placement
  Preview --> Index
  Viewer --> Client
  Pipeline --> Reconcile
  Pipeline --> Description
  Index --> Renderer
  Index --> Reconcile
  Index --> Description
  Index --> Shared
  Reconcile --> Shared
  Renderer --> Plugins
  Renderer --> Math
  Worker --> Renderer
  Client -.->|"Worker の起動と postMessage"| Worker

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class Index,Placement,Client,Worker,Renderer,Plugins,Reconcile,Description own
  class Page,Preview,Viewer,Pipeline,Math,Shared ext
```

## 担当する範囲

- Markdown から HTML への変換とサニタイズ
- 行番号、数式の原文、Mermaid のコードの出力
- 画像参照と添付の突き合わせ、要約の抽出、描画する場所の判定

## 担当しない範囲

- 画像参照の抽出と置換: `packages/shared`
- Mermaid の図と数式の描画: `lib/mermaid`、`lib/math`
- 描画後の本文の操作 (行リンクなど): `lib/viewer`
- アップロード: `lib/api/pipeline`

## 注意

- `renderer.ts` は Workers、ブラウザのメインスレッド、Web Worker で動くため、DOM に依存させません
- 出力する要素や属性を増やすときは、`sanitizeSchema.ts` の許可も確かめます。許可の無いものはサニタイズで消えます
- `renderer.ts` のプラグインの順序には意味があります。タイトルの見出しの判定は行アンカーの付与より前、数式の原文化と Mermaid の退避はコードハイライトより前です
- `description.ts` は描画を使わない経路からも import するため、`renderer.ts` に依存させません
- サーバーで描画する本文の上限は `DEFAULT_RENDER_PLACEMENT_LIMITS` (`maxBytes` は 8 * 1024、`maxNestingDepth` は 32) です
- テストは `__tests__/` にあります
