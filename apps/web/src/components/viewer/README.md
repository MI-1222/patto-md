# components/viewer

文書の閲覧ページ (`/p/:id`) の部品です。操作バー、パスコードの解除、通報と、静的な HTML の中で閲覧画面を組み立てる `DocumentViewer` を持ちます。

## ファイル

| ファイル                  | 内容                                                                    |
| :------------------------ | :---------------------------------------------------------------------- |
| `DocumentViewer.tsx`      | ブラウザだけで閲覧画面を組み立てる island。取得、解除の画面、本文の描画 |
| `DocumentActionBar.tsx`   | コピー、保存、印刷と、権限に応じた編集、整理、延長、削除などの操作      |
| `PasscodeUnlockCard.tsx`  | 保護された文書のパスコードの解除                                        |
| `FolderUnlockCard.tsx`    | 保護されたフォルダにある文書の、フォルダのパスコードの解除              |
| `LoginRequiredDialog.tsx` | アカウントへの保存にログインが必要なことを伝えるダイアログ              |
| `ReportModal.tsx`         | 規約違反の通報のボタンとモーダル                                        |
| `useActionFeedback.ts`    | 操作の結果の通知                                                        |
| `useDocumentDownload.ts`  | zip と Markdown のダウンロード                                          |
| `index.ts`                | `DocumentActionBar`、2 つの解除の部品、`ReportModal` の再エクスポート   |

## 関係図

実線の矢印は import の向き、ラベル付きの点線は遅延読み込みや通信などの関係です。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  SsrPage["pages/p/[id]/index.astro"]:::ext
  ShellPage["pages/viewer-shell.astro"]:::ext
  Index["index.ts"]:::own
  Viewer["DocumentViewer"]:::own
  Bar["DocumentActionBar"]:::own
  Unlock["PasscodeUnlockCard"]:::own
  Folder["FolderUnlockCard"]:::own
  Report["ReportModal"]:::own
  Revisions["revisions/"]:::ext
  Actions["documentActions/"]:::ext
  Folders["folders/"]:::ext
  Turnstile["turnstile/"]:::ext
  Api["API（apps/api）"]:::ext

  SsrPage --> Index
  SsrPage --> Revisions
  Index --> Bar
  Index --> Unlock
  Index --> Folder
  Index --> Report
  ShellPage --> Viewer
  Viewer --> Bar
  Viewer --> Unlock
  Viewer --> Folder
  Viewer --> Report
  Viewer --> Revisions
  Bar --> Folders
  Bar -. "遅延読み込み" .-> Actions
  Folder --> Folders
  Report --> Turnstile
  Viewer -. "HTTP" .-> Api
  Bar -. "HTTP" .-> Api
  Unlock -. "HTTP" .-> Api
  Report -. "HTTP" .-> Api

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
```

## 担当する範囲

- 閲覧者向けの操作 (コピー、Raw 表示、zip と `.md` の保存、印刷)
- トークン、ログイン中のアカウント、フォルダの管理権限に応じた操作の出し分け
- パスコードの解除と通報の画面
- 静的な HTML を使う場合の、閲覧画面全体の組み立て

## 担当しない範囲

- サーバーでの取得と描画、OGP は `pages/p/[id]/index.astro` と `lib/`
- 本文のブラウザでの描画と、描画後の動作は `lib/viewer/`
- 整理、延長、削除のモーダルは `components/documentActions/`
- 変更履歴は `components/revisions/`
- 本文の編集と同時編集は `components/editor/` と `components/collab/`

## 注意

- 閲覧画面の構成は、`DocumentViewer.tsx` と `pages/p/[id]/index.astro` の 2 か所にあります。見出し、操作バー、本文、通報の並びを変える場合は、両方を直します。Worker の環境変数 `VIEWER_SHELL` が `1` のときは静的な HTML (`DocumentViewer`) で応答し、扱えない場合は `index.astro` が描画します
- 本文の要素の ID `document-body` は、`DocumentViewTabs` に渡して本文の表示の切り替えに使います
- 操作バーは `backdrop-filter` を持つため、整理、延長、削除のモーダルは `createPortal` で `document.body` へ描画します
- 操作の出し分けは画面の表示の判定です。権限と操作の対応は `DocumentActionBar` の doc コメントの図にあります
- テストは `__tests__/` にあります
