# scripts

D1 の文書の状態を手で書き換えるスクリプトです。通報を確かめた後の凍結と解除、ローカルでの期限切れの確認に使います。実行するコマンドは [`apps/api`](../README.md) にあります。

## ファイル

| ファイル                | 内容                                                    |
| :---------------------- | :------------------------------------------------------ |
| `expire-document.ts`    | ローカルの文書の有効期限を過去の日時にする              |
| `suspend-document.ts`   | 文書の状態を凍結 (`suspended`) にする                   |
| `unsuspend-document.ts` | 凍結の解除に使う。文書の状態を公開 (`published`) にする |

## 関係図

ラベルのある矢印は実行時の呼び出しです。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  expire["expire-document.ts"]
  suspend["suspend-document.ts"]
  unsuspend["unsuspend-document.ts"]
  d1["D1（documents）"]

  expire -->|"wrangler d1 execute --local"| d1
  suspend -->|"wrangler d1 execute"| d1
  unsuspend -->|"wrangler d1 execute"| d1

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class expire,suspend,unsuspend own
  class d1 ext
```

## 担当する範囲

- API に用意していない運用の操作 (凍結と解除)
- 開発時の状態の再現 (期限切れ)

## 担当しない範囲

- 利用者が行う削除や再公開: [`routes/documents`](../src/routes/documents/README.md)
- 通報の受け付け: [`routes/documents`](../src/routes/documents/README.md) の `report.ts`
- スキーマの変更: `apps/api/migrations/`

## 注意

- `pnpm --filter` を通して実行します。実行したディレクトリの `wrangler.jsonc` を使うためです
- 実行する前に、対象の ID と、本番 (`:remote`) かどうかを確かめます。完了の表示に続く行で、書き換えた結果を確認します
