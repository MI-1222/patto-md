# lib/ogp

共有されたリンクの展開 (OGP、Twitter Card) に使うメタデータの決定と、文書ごとの OGP 画像の生成です。メタデータはサーバー (Workers) で決め、画像はブラウザの Canvas で作ります。

## ファイル

| ファイル     | 内容                                                       |
| :----------- | :--------------------------------------------------------- |
| `index.ts`   | 再エクスポートの入口                                       |
| `extract.ts` | 文書の情報からのタイトル、説明、画像 URL、`noindex` の決定 |
| `image.ts`   | タイトルと説明を描いた PNG の生成                          |
| `types.ts`   | メタデータと、その入力の型                                 |

## 関係図

矢印は import の向きです。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Server["pages/p/[id]・<br>lib/shell"]
  Publish["lib/api/pipeline/<br>ogpImage.ts"]
  Index["index.ts"]
  Extract["extract.ts"]
  Image["image.ts"]
  Description["lib/markdown/<br>description.ts"]
  Shared["@patto-md/shared"]

  Server --> Index
  Publish --> Image
  Index --> Extract
  Index --> Image
  Extract --> Description
  Image --> Shared

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class Index,Extract,Image own
  class Server,Publish,Description,Shared ext
```

## 担当する範囲

- 文書ごとのメタタグの値の決定
- OGP 画像 (1200 x 630、`OGP_IMAGE_WIDTH` と `OGP_IMAGE_HEIGHT`) の描画

## 担当しない範囲

- メタタグの出力: `layouts/`
- 静的な HTML へのメタタグの値の差し込み: `lib/shell`
- 画像のアップロード: `lib/api/pipeline`
- 画像の配信: `apps/api`

## 注意

- パスコード保護の文書は、タイトルと説明を固定の文言にし、画像を既定の画像にします。公開 (`public`) 以外の文書は `noindex` です
- OGP 画像の生成は、失敗すると例外を投げずに `null` を返します。大きさの上限は `MAX_OGP_IMAGE_SIZE` (`packages/shared`、300 * 1024) です
- `image.ts` が描くロゴは同一オリジンに限ります。別オリジンの画像を描くと、Canvas を PNG にできなくなります
- テストは `__tests__/` にあります
