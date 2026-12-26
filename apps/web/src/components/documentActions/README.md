# components/documentActions

公開済みの文書に対する整理 (フォルダとタグの付け替え)、延長、削除のモーダルと、操作をまとめるメニューです。文書一覧と閲覧ページ、フォルダのページから使います。

## ファイル

| ファイル                    | 内容                                                   |
| :-------------------------- | :----------------------------------------------------- |
| `DocumentActionModal.tsx`   | 見出し、本文、確定とキャンセルを持つモーダルの共通の枠 |
| `DocumentOrganizeModal.tsx` | 所属先のフォルダとタグの付け替え                       |
| `DocumentRenewModal.tsx`    | 有効期限を選び直す延長                                 |
| `DocumentDeleteModal.tsx`   | 削除の確認と実行                                       |
| `SubmitFailure.tsx`         | 送信の失敗の理由。出したときにフォーカスを移す         |
| `RowActionMenu.tsx`         | キーボードで操作できる、操作をまとめるメニュー         |
| `visibilityDisplay.ts`      | 公開範囲の表示名とアイコン                             |
| `DocumentMeta.tsx`          | 行の 2 段目の期限、公開範囲、タグ                      |

## 関係図

矢印は import の向きです。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。「HTTP」の線は通信です。

```mermaid
flowchart LR
  Users["documents・viewer"] --> Organize["DocumentOrganizeModal"]
  Users --> Renew["DocumentRenewModal"]
  Users --> Delete["DocumentDeleteModal"]
  Row["documents の DocumentRow"] --> Menu["RowActionMenu"]
  Bar["viewer の DocumentActionBar"] --> Menu
  Row --> Meta["DocumentMeta"]
  Folder["folders の FolderContentsList"] --> Meta
  Meta --> Visibility["visibilityDisplay"]
  Bar --> Visibility
  Others["documents の bulk・revisions"] --> Frame["DocumentActionModal"]
  Renew --> Frame
  Delete --> Frame
  Frame --> Shell["ui の ModalShell"]
  Organize --> Shell
  Organize --> Destination["destination"]
  Organize --> Lib["lib の api/documentAdmin"]
  Renew --> Lib
  Delete --> Lib
  Lib -. HTTP .-> API["API（apps/api）"]

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class Organize,Renew,Delete,Menu,Frame,Meta,Visibility own
  class Users,Row,Folder,Bar,Others,Shell,Destination,Lib,API ext
```

## 担当する範囲

- 1 件の文書への整理、延長、削除の入力、確認、送信
- 操作のメニューの開閉、キーボード操作、画面にはみ出さない位置の調整

## 担当しない範囲

- 複数の文書への一括の操作: [`documents/bulk/`](../documents/bulk/README.md)
- API の呼び出し: [`lib/api/`](../../lib/api/README.md)
- 操作を出すかどうかの権限の判断と、成功後の一覧の取り直し: 呼び出し側

## 注意

- 送信に成功した後、整理、延長、削除のモーダルは送信中の状態を保ちます。二重の送信を防ぐためで、呼び出し側が閉じるか画面を読み込み直す必要があります
- タグは全体を置き換えて保存します。`DocumentOrganizeModal` には今のタグをすべて渡し、文書を替えるときは部品を作り直します
- `token` に `null` を渡すと、ログイン中のセッションで認可します
- 背景をぼかした要素の中から開く場合は、`createPortal` で `document.body` へ描画します。祖先の中に閉じ込められるためです
- テストは `__tests__/` と、呼び出し側の `documents/`、`viewer/` の `__tests__/` にあります
