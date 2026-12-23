# markdown/testing

画像の書き方ごとの事例表です。画像の参照の抽出と置換を行う経路 (Web、CLI、MCP) が、同じ書き方を同じ結果で扱うことをテストで確かめるために使います。製品のコードからは読み込みません。

## ファイル

| ファイル                | 内容                                                                                                             |
| :---------------------- | :--------------------------------------------------------------------------------------------------------------- |
| `imageNotationCases.ts` | 本文、抽出されるべきパス、置換後の本文の組 (`IMAGE_NOTATION_CASES`) と、置換先の表 (`IMAGE_NOTATION_ASSET_URLS`) |

## 担当する範囲

- 経路をまたぐ事例。`@patto-md/shared/markdown/testing` として、`apps/api` と `packages/cli` のテストも読み込みます

## 担当しない範囲

- 個々の関数のテストは [`markdown/`](../README.md) の `__tests__/`

## 注意

- 事例の `paths` は、重複を除いて辞書順に並べます
- 新しいパスを置換する事例を足すときは、`IMAGE_NOTATION_ASSET_URLS` にも追加します
- 読み込むテストは、`markdown/__tests__/` の `replace.test.ts` と `scan.test.ts`、`apps/api/tests/mcp-utils.test.ts`、`packages/cli/tests/markdown.test.ts` です
