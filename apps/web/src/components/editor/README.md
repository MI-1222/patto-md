# components/editor

公開済みの文書を編集する画面です。権限の確認、タイトルと本文の編集、画像の追加、プレビュー、保存を扱います。編集中にほかの更新があった場合は、統合の方法を選ばせます。

## ファイル

| ファイル                    | 内容                                     |
| :-------------------------- | :--------------------------------------- |
| `DocumentEditContainer.tsx` | 画面全体の組み立てと保存の流れ           |
| `useEditAuthorization.ts`   | 編集の権限の判定と、保護文書の本文の取得 |
| `useUpdateConflict.ts`      | 更新の競合時の、最新の本文の取得と統合   |
| `ManualTokenGate.tsx`       | 権限が無いときのトークンの手動入力       |
| `UpdateConflictPanel.tsx`   | 差分の表示と、統合の方法の選択           |
| `AttachmentList.tsx`        | 添付の一覧と、本文への挿入・削除         |
| `DiscardConfirmModal.tsx`   | 編集を失う操作の前の確認                 |
| `index.ts`                  | `DocumentEditContainer` の再エクスポート |

## 関係図

矢印は import の向きです。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。「HTTP・R2 への直接アップロード」の線は通信です。

```mermaid
flowchart LR
  Page["pages の edit"] --> Container["DocumentEditContainer"]
  Container --> Auth["useEditAuthorization"]
  Container --> Conflict["useUpdateConflict"]
  Container --> Gate["ManualTokenGate"]
  Container --> Panel["UpdateConflictPanel"]
  Container --> Attach["AttachmentList"]
  Container --> Discard["DiscardConfirmModal"]
  Discard --> UI["ui の ModalShell"]
  Panel --> Diff["revisions の RevisionDiffView"]
  Container --> Turnstile["turnstile"]
  Container --> Pipeline["lib の api/pipeline"]
  Auth --> Lib["lib の editor・session・<br>storage・api"]
  Gate --> Lib
  Conflict --> Merge["lib の merge・revisions"]
  Pipeline -. HTTP・R2 への直接アップロード .-> API["API と R2"]

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class Container,Auth,Conflict,Gate,Panel,Attach,Discard own
  class Page,Diff,Turnstile,UI,Pipeline,Lib,Merge,API ext
```

## 担当する範囲

- 1 人で文書を編集して保存する画面
- 権限が無い場合の入力と、更新の競合の解消

## 担当しない範囲

- 更新のアップロードと確定の手順: [`lib/api/pipeline/`](../../lib/api/pipeline/README.md)
- 本文と添付の統合: [`lib/merge/`](../../lib/merge/README.md)
- 同時編集: [`collab/`](../collab/README.md)

## 注意

- 保護された文書は、本文と添付が伏せられた状態で渡されます。再取得が済むまで編集画面を出さないことで、空の内容の保存を防いでいます
- 競合時の最新の本文は、キャッシュを使わずに取得します。古い更新日時を受け取ると、統合した後の保存も断られます
- テストは `__tests__/` にあります
