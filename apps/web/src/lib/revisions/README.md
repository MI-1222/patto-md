# lib/revisions

2 つの版の本文の差分を、行単位と行内の単語単位で求めます。変更履歴の画面と、更新の競合の画面で使い、計算は Web Worker で行います。

## ファイル

| ファイル                | 内容                                                                 |
| :---------------------- | :------------------------------------------------------------------- |
| `diff.ts`               | 行と単語の差分の計算と、打ち切りの上限                               |
| `diffClient.ts`         | Web Worker での計算の起動と取り消し、Web Worker を使えない場合の代替 |
| `diffWorker.ts`         | 差分を計算する Web Worker の入口                                     |
| `diffWorkerMessages.ts` | メインスレッドと Web Worker の間のメッセージの型                     |
| `diffFold.ts`           | 変更の無い行の折りたたみ                                             |
| `visibilityObserver.ts` | 要素が画面の近くに入ったことの 1 回だけの通知                        |

## 関係図

実線の矢印は import の向き、点線の矢印はラベルに示した import 以外の関係です。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Revisions["components/revisions"]
  Editor["components/editor"]
  Client["diffClient.ts"]
  Worker["diffWorker.ts"]
  Diff["diff.ts"]
  Fold["diffFold.ts"]
  Visible["visibilityObserver.ts"]
  Lib["diff"]

  Revisions --> Client
  Revisions --> Diff
  Revisions --> Fold
  Revisions --> Visible
  Editor --> Client
  Client --> Diff
  Worker --> Diff
  Fold --> Diff
  Diff --> Lib
  Client -.->|"Worker の起動と postMessage"| Worker

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class Client,Worker,Diff,Fold,Visible own
  class Revisions,Editor,Lib ext
```

## 担当する範囲

- 差分の計算と、表示に必要な行の並び

## 担当しない範囲

- 差分と履歴の画面: `components/revisions`、`components/editor`
- 版の保存と取得: `apps/api`、`lib/api`
- 3 方向の統合: `lib/merge`

## 注意

- 行単位の計算の上限は、メインスレッドが `DEFAULT_MAX_EDIT_LENGTH` (6000) と `DEFAULT_TIMEOUT_MS` (3000)、Web Worker が `WORKER_MAX_EDIT_LENGTH` (20_000) と `WORKER_TIMEOUT_MS` (6000) です。上限で打ち切ると `DiffTooLargeError` になります
- Web Worker を使えずメインスレッドで計算する場合は、指定が大きくてもメインスレッドの上限に抑えます
- テストは `__tests__/` にあります
