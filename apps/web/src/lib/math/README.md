# lib/math

サーバーが LaTeX の原文のまま出力した数式を、ブラウザで Temml により MathML にします。数式があるページだけで Temml とその CSS を読み込みます。

## ファイル

| ファイル       | 内容                                                               |
| :------------- | :----------------------------------------------------------------- |
| `index.ts`     | 再エクスポートの入口                                               |
| `renderer.ts`  | 数式の描画、別行立ての数式の縮小、印刷時の調整、TeX でのコピー     |
| `engine.ts`    | Temml と CSS をまとめて読み込む動的 import の対象                  |
| `constants.ts` | 数式の要素のクラス名と属性名 (Markdown の描画と共有)               |
| `temml.css`    | 数式の表示の CSS (Temml の `Temml-Local.css` が元、MIT ライセンス) |

## 関係図

矢印は import の向きです。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Users["lib/viewer・lib/ui・<br>components/revisions"]
  Markdown["lib/markdown"]
  Index["index.ts"]
  Renderer["renderer.ts"]
  Engine["engine.ts"]
  Css["temml.css"]
  Constants["constants.ts"]
  Temml["temml"]
  Print["lib/ui/printEvents.ts"]

  Users --> Index
  Users --> Renderer
  Markdown --> Constants
  Index --> Renderer
  Index --> Constants
  Renderer --> Constants
  Renderer --> Engine
  Renderer --> Print
  Engine --> Css
  Engine --> Temml

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class Index,Renderer,Engine,Css,Constants own
  class Users,Markdown,Temml,Print ext
```

## 担当する範囲

- ブラウザでの数式の描画
- 表示幅に合わせた調整と、コピー

## 担当しない範囲

- 数式の区切りの解析と原文の出力: `lib/markdown`

## 注意

- `engine.ts` は `renderer.ts` から動的にだけ import します。静的に import すると、数式の無いページでも Temml を読み込みます
- `constants.ts` を分けているのは、ブラウザ側のスクリプトに `unified` などの描画の依存を持ち込まないためです
- Temml を更新するときは、`temml.css` と同じ版の `Temml-Local.css` との差を確かめます
- コピーは、描画した要素の `data-math-tex` 属性 (`MATH_TEX_ATTRIBUTE`) の TeX を使います
- テストは `__tests__/` にあります
