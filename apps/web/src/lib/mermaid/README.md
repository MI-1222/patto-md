# lib/mermaid

本文の Mermaid のコードを、ブラウザで `pele` により SVG にします。図とコードの表示の切り替え、コピー、拡大表示の DOM も組み立てます。

## ファイル

| ファイル      | 内容                                                            |
| :------------ | :-------------------------------------------------------------- |
| `index.ts`    | 再エクスポートの入口                                            |
| `renderer.ts` | `pele` の遅延読み込み、SVG のキャッシュ、図の操作と拡大モーダル |

## 担当する範囲

- `.mermaid-block` の描画と、描画に失敗した場合の原文の表示

## 担当しない範囲

- Mermaid のコードブロックを HTML に残す処理: `lib/markdown`
- React の部品: `components/mermaid`
- 図の配色: `styles/global.css` の CSS 変数 `--pele-*`

## 注意

- `pele` は動的 import で読み込みます。静的な import を足すと、図の無いページでも読み込みます
- SVG は `innerHTML` で挿入するため、`pele` の出力が安全であることが前提です
- モーダルの要素の ID は `lib/ui` の `elementIds.ts` に定義します
- SVG のキャッシュは `MAX_SVG_CACHE_SIZE` (100 件) までです
- テストは `__tests__/` にあります
