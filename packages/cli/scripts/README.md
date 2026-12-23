# scripts

CLI のビルドで使うスクリプトを置きます。

## ファイル

| ファイル                  | 内容                                                                                                    |
| :------------------------ | :------------------------------------------------------------------------------------------------------ |
| `third-party-licenses.ts` | 同梱した第三者のパッケージのライセンスを `dist/THIRD_PARTY_LICENSES.md` へ書き出す esbuild のプラグイン |

## 担当する範囲

- 配布物に同梱する第三者のライセンスの一覧の生成

## 担当しない範囲

- ビルドの設定と、patto-md 自身の `LICENSE` の写しは `packages/cli/tsup.config.ts`
- CLI の実行時の処理は [`src/`](../src/README.md)

## 注意

- esbuild の `metafile` が無効だと、ビルドが失敗します (`tsup.config.ts` で有効にしています)
- パッケージにライセンスのファイルが無い場合は、`package.json` の `license` だけを載せます
- テストは `packages/cli/tests/third-party-licenses.test.ts` です
