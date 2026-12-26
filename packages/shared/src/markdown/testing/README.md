# markdown/testing

画像の参照の抽出と置換のテストで使う部品です。製品のコードからは読み込みません。

事例表は、抽出と置換を行う経路 (Web、CLI、MCP) が、同じ書き方を同じ結果で扱うことを確かめるために使います。

## ファイル

| ファイル                | 内容                                                                                                             |
| :---------------------- | :--------------------------------------------------------------------------------------------------------------- |
| `imageNotationCases.ts` | 本文、抽出されるべきパス、置換後の本文の組 (`IMAGE_NOTATION_CASES`) と、置換先の表 (`IMAGE_NOTATION_ASSET_URLS`) |
| `measureCpuMs.ts`       | 走査と置換の所要時間の上限を確かめるための、CPU 時間の計測 (`measureCpuMs`)                                      |

## 担当する範囲

- 経路をまたぐ事例。`@patto-md/shared/markdown/testing` として、`apps/api` と `packages/cli` のテストも読み込みます

## 担当しない範囲

- 個々の関数のテストは [`markdown/`](../README.md) の `__tests__/`

## 注意

- 事例の `paths` は、重複を除いて辞書順に並べます
- 新しいパスを置換する事例を足すときは、`IMAGE_NOTATION_ASSET_URLS` にも追加します
- 読み込むテストは、`markdown/__tests__/` の `replace.test.ts` と `scan.test.ts`、`apps/api/tests/mcp-utils.test.ts`、`packages/cli/tests/markdown.test.ts` です
