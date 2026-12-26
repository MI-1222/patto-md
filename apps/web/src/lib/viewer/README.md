# lib/viewer

閲覧ページの本文 (`<article>`) に対する、ブラウザ側の処理です。行番号と見出しのリンク、目次、大きい文書のブラウザでの描画、印刷を扱います。SSR の閲覧ページと `DocumentViewer` の両方が使います。

## ファイル

| ファイル                    | 内容                                               |
| :-------------------------- | :------------------------------------------------- |
| `renderedArticle.ts`        | 描画済みの本文への、行リンク、Mermaid、数式の適用  |
| `tableOverflow.ts`          | 横にはみ出した表の、続きがある側の目印             |
| `browserRenderedArticle.ts` | サーバーで描画しなかった本文の描画と差し替え       |
| `lineNumbers.ts`            | 行と見出しのリンクのコピー、ハイライト、スクロール |
| `lineHash.ts`               | `#L15`、`#L15-L30` の形式の解析と組み立て          |
| `lineLinkToast.ts`          | リンクのコピーを知らせるトースト                   |
| `printDocument.ts`          | 文書のタイトルを保存の既定のファイル名にした印刷   |
| `articleClass.ts`           | 本文に付ける Tailwind CSS のクラス                 |
| `outline.ts`                | 描画済みの見出しからの目次の作成                   |
| `documentUrls.ts`           | コピー用の、共有用と管理用の URL                   |
| `unlockAttempt.ts`          | 解錠して読み直した直後であることの印               |
| `viewerLayout.ts`           | 閲覧画面の配置のクラスと、本文を包む要素の `id`    |

## 関係図

矢印は import の向きです。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Users["pages/p/[id]・<br>components/viewer"]
  Rendered["renderedArticle.ts"]
  Browser["browserRenderedArticle.ts"]
  Lines["lineNumbers.ts"]
  Hash["lineHash.ts"]
  Toast["lineLinkToast.ts"]
  Overflow["tableOverflow.ts"]
  Print["printDocument.ts"]
  Class["articleClass.ts"]
  Layout["viewerLayout.ts"]
  Outline["outline.ts"]
  Unlock["unlockAttempt.ts"]
  Draw["lib/math・lib/mermaid"]
  Client["lib/markdown/<br>browserRenderClient.ts"]
  Ui["lib/ui"]

  Users --> Rendered
  Users --> Browser
  Users --> Class
  Users --> Layout
  Users --> Print
  Users --> Outline
  Users --> Unlock
  Rendered --> Lines
  Rendered --> Toast
  Rendered --> Overflow
  Rendered --> Draw
  Browser --> Client
  Lines --> Hash
  Lines --> Ui
  Toast --> Ui

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class Rendered,Browser,Lines,Hash,Toast,Overflow,Print,Class,Layout,Outline,Unlock own
  class Users,Draw,Client,Ui ext
```

## 担当する範囲

- 本文の描画後の操作と、ブラウザで描画した内容への差し替え

## 担当しない範囲

- Markdown から HTML への変換と、行番号の属性の付与: `lib/markdown`
- 閲覧画面の React の部品: `components/viewer`
- 図と数式の描画: `lib/mermaid`、`lib/math`

## 注意

- `lineNumbers.ts` は、`lib/markdown` の `rehypeLineNumbers.ts` が出力する属性 (`data-line`、`data-line-start`、`data-line-end`、`data-heading-id`) とクラス (`line-anchor`、`line-number`、`heading-anchor`) に依存します
- ブラウザでの描画に使う `data-*` 属性は、閲覧ページと `DocumentViewer` の両方が `browserRenderedArticle.ts` の定数で付けます
- `initRenderedArticle` の Mermaid と数式の描画は、`article` ではなく `document` 全体が対象です
- テストは `__tests__/` にあります
