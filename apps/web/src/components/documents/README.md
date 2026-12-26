# components/documents

文書一覧の画面 (`/documents`) です。公開文書の一覧と自分の文書の一覧 (切り替えはヘッダー)、絞り込み、ページ送り、各文書の操作、一括の操作をまとめます。

## ファイル

| ファイル                     | 内容                                                             |
| :--------------------------- | :--------------------------------------------------------------- |
| `DocumentListContainer.tsx`  | 画面全体の組み立てと、開いているモーダルの管理                   |
| `DocumentList.tsx`           | 一覧の外枠と、読み込み中の表示                                   |
| `DocumentRow.tsx`            | 一覧の 1 行と、行の操作メニュー                                  |
| `DocumentListEmptyState.tsx` | 表示する文書が無いときの案内                                     |
| `DocumentListPagination.tsx` | ページ送り                                                       |
| `FolderScopeBar.tsx`         | フォルダで絞り込んでいるときの表示と解除                         |
| `OwnedFolderTree.tsx`        | 自分のフォルダのツリー                                           |
| `UnclaimedBanner.tsx`        | このブラウザの記録にあり、アカウントに未保存と判定した文書の案内 |
| `SignedOutNotice.tsx`        | 未ログインの自分の文書に添える、端末の注意とログインの案内       |
| `SignInButtons.tsx`          | 案内に置く GitHub と Discord のログインのボタン                  |
| `classes.ts`                 | 一覧の小さいボタンのクラス                                       |
| `useDocumentList.ts`         | 一覧の取得と、対象・ページ・絞り込みの URL との同期              |
| `useDocumentSelection.ts`    | 一括の操作のための選択                                           |
| `useRowDocumentActions.ts`   | 行の URL コピー、Markdown のコピーとダウンロード                 |
| `useBulkDownload.ts`         | 選択した文書の zip ダウンロード                                  |
| `useBatchClaim.ts`           | 未保存の文書をアカウントへまとめて保存                           |
| `index.ts`                   | 一覧のコンポーネントの再エクスポート                             |

## ディレクトリ

| ディレクトリ              | 内容                               |
| :------------------------ | :--------------------------------- |
| [`bulk/`](bulk/README.md) | 選んだ文書の一括の整理、延長、削除 |

## 関係図

矢印は import の向きです。各要素は、このディレクトリを青の太い枠、下のディレクトリを緑、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Page["pages の documents"] --> Container["DocumentListContainer"]
  Container --> View["DocumentList・DocumentRow・<br>空の案内・ページ送り"]
  Container --> Side["OwnedFolderTree・<br>FolderScopeBar・<br>UnclaimedBanner"]
  Container --> Hooks["useDocumentList・<br>useDocumentSelection・<br>useBulkDownload・useBatchClaim"]
  Container --> Bulk["bulk"]
  Container --> Actions["documentActions"]
  Container --> Parts["tags・folders"]
  Container --> Feedback["viewer の useActionFeedback"]
  View --> RowHook["useRowDocumentActions"]
  View --> Actions
  Hooks --> Lib["lib の api・documents・storage"]
  RowHook --> Lib

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef sub fill:#e6efe3,stroke:#6a8a5f,stroke-width:1px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class Container,View,Side,Hooks,RowHook own
  class Bulk sub
  class Page,Actions,Parts,Lib,Feedback ext
```

## 担当する範囲

- 一覧の表示、絞り込み、ページ送り、選択
- URL のクエリと画面の状態の同期
- 行ごとの操作と、一覧からのモーダルの呼び出し

## 担当しない範囲

- 1 件の整理、延長、削除のモーダル: [`documentActions/`](../documentActions/README.md)
- タグの絞り込みの部品: [`tags/`](../tags/README.md)
- URL のクエリの解釈や一覧の状態の計算: [`lib/documents/`](../../lib/documents/README.md)

## 注意

- 読み込み中の表示 (`DocumentListSkeleton`) は `DocumentRow` の 2 段の形に合わせます。行の形を変えるときは両方を直します
- 行の全面は閲覧ページへのリンクです。行の中に操作を足すときは、リンクより前面に置きます (`relative z-10`)
- 一括の操作のバーは `flex flex-col` の枠の中で一覧の直前に置き、選択中の操作だけを画面の下端に固定します
- 一覧を取り直す操作の後のフォーカスは、`DocumentListContainer` の `focusAfterLoadRef` に移動先を入れて予約します
- テストは `__tests__/` にあります
