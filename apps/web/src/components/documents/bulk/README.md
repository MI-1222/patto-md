# components/documents/bulk

文書一覧で選んだ複数の文書を、まとめて整理、再公開、削除します。失敗した文書だけをやり直せます。

## ファイル

| ファイル                | 内容                                           |
| :---------------------- | :--------------------------------------------- |
| `BulkActionBar.tsx`     | 一覧の上の、選択の件数と一括の操作のボタン     |
| `BulkOrganizeModal.tsx` | フォルダの移動と、タグの追加・削除             |
| `BulkRenewModal.tsx`    | 同じ期間での再公開                             |
| `BulkDeleteModal.tsx`   | 削除の確認と実行                               |
| `BulkRunStatus.tsx`     | 進捗、失敗した文書、回数の上限による待ちの表示 |
| `useBulkRun.ts`         | 一括の実行、成否の記録、やり直し、中止         |

## 関係図

矢印は import の向きです。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Container["DocumentListContainer"] --> Bar["BulkActionBar"]
  Container --> Modals["BulkOrganizeModal・<br>BulkRenewModal・<br>BulkDeleteModal"]
  Modals --> Status["BulkRunStatus"]
  Modals --> Hook["useBulkRun"]
  Status -. 型のみ .-> Hook
  Hook --> Runner["lib の documents/bulk"]
  Modals --> Actions["documentActions"]
  Modals --> Destination["destination・tags"]
  Modals --> Lib["lib の api・storage"]

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class Bar,Modals,Status,Hook own
  class Container,Runner,Actions,Destination,Lib ext
```

## 担当する範囲

- 一括の操作の入力、確認、進捗と失敗の表示

## 担当しない範囲

- 文書の選択の状態と、zip のダウンロード: [`documents/`](../README.md)
- 同時実行と、429 の待ちとやり直し: [`lib/documents/`](../../../lib/documents/README.md)
- 一括の整理で文書ごとに送る内容の計算: [`lib/publish/`](../../../lib/publish/README.md)

## 注意

- 一括の操作は、1 件分の API を文書ごとに呼びます。同時に動かす数は `lib/documents/bulk.ts` の `DEFAULT_BULK_CONCURRENCY` (3) です
- 成功した文書は、やり直しの対象から外します。削除や再公開を二重に行わないためです
- 再公開と削除には回数の上限があります (`RATE_LIMIT_DOCUMENT_RENEW_LIMIT` と `RATE_LIMIT_DOCUMENT_DELETE_LIMIT`)。429 で断られた場合は、待ってから続けます
- テストは `__tests__/` と `documents/__tests__/` にあります
