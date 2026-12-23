# components/mermaid

Mermaid のコードを図にする React コンポーネントです。公開の画面のプレビュー (`dropzone/files/MarkdownPreview.tsx`) が使います。

## ファイル

| ファイル           | 内容                                                   |
| :----------------- | :----------------------------------------------------- |
| `MermaidBlock.tsx` | 図の描画、構文エラーの表示、コードの表示とコピー、拡大 |
| `index.ts`         | `MermaidBlock` の再エクスポート                        |

## 担当する範囲

- React の要素として描くプレビュー内の、図 1 つ分の表示と操作

## 担当しない範囲

- SVG の生成と拡大モーダル: [`lib/mermaid/`](../../lib/mermaid/README.md)
- HTML に変換した本文の中の図 (閲覧ページ、編集画面や同時編集のプレビュー): `lib/mermaid/` を直接使います

## 注意

- テストは `__tests__/` にあります
