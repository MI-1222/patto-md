# components/svg

画面で使う SVG のアイコンとロゴです。React 用 (`.tsx`) と Astro 用 (`.astro`) があります。

## ファイル

| ファイル              | 内容                                                            |
| :-------------------- | :-------------------------------------------------------------- |
| `ActionIcons.tsx`     | 操作や状態を表すアイコン (コピー、削除、鍵、フォルダ、履歴など) |
| `FileIcons.tsx`       | ファイル、画像、閉じる、成功、警告、スピナーのアイコン          |
| `BrandLogo.tsx`       | patto-md のロゴ                                                 |
| `CloudUploadIcon.tsx` | クラウドアップロードのアイコン                                  |
| `UploadIcon.tsx`      | アップロードのアイコン                                          |
| `PublishIcon.tsx`     | 公開のアイコン                                                  |
| `GitHubIcon.astro`    | GitHub のマーク                                                 |
| `OpenInNew.astro`     | 別タブで開くことを示すアイコン                                  |
| `index.ts`            | `.tsx` のアイコンとロゴの再エクスポート                         |

## 関係図

矢印は import の向きです。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Components["各コンポーネント"]:::ext
  Header["common/Header.astro"]:::ext
  Index["index.ts"]:::own
  React["React 用のアイコン<br>（.tsx の 5 ファイル）"]:::own
  Logo["BrandLogo.tsx"]:::own
  Astro["GitHubIcon.astro、OpenInNew.astro"]:::own

  Components --> Index
  Components --> React
  Index --> React
  Index --> Logo
  Header --> Logo
  Header --> Astro

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
```

## 担当する範囲

- アイコンの形と、大きさや装飾の扱いを決める属性

## 担当しない範囲

- アイコンを使うボタンや文言は、使う側のコンポーネント

## 注意

- `GitHubIcon.astro` は GitHub の公式のマークです。変形や独自の配色はしません
- `index.ts` は `.astro` のアイコンを再エクスポートしません
