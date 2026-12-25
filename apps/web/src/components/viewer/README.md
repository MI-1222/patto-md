# components/viewer

文書の閲覧ページ (`/p/:id`) の部品です。見出し、目次、操作バー、パスコードの解除、通報と、静的な HTML の中で閲覧画面を組み立てる `DocumentViewer` を持ちます。

## ファイル

| ファイル                  | 内容                                                                    |
| :------------------------ | :---------------------------------------------------------------------- |
| `DocumentViewer.tsx`      | ブラウザだけで閲覧画面を組み立てる island。取得、解除の画面、本文の描画 |
| `DocumentHeading.tsx`     | 所属フォルダへの入口、目次のボタン、題名                                |
| `PublishedNotice.tsx`     | 公開した直後の 1 回だけ出す案内。共有用と管理用の URL のコピー          |
| `DocumentControls.tsx`    | 操作バーとタブをまとめた island と、文書の応答からの `props` の作成     |
| `PinnedTitleBar.tsx`      | 題名が画面の外へ出た後に、ヘッダーの下へ題名を固定するバー              |
| `DocumentOutline.tsx`     | 幅 1280px 以上で本文の右に出る目次                                      |
| `OutlineMenu.tsx`         | 幅 1280px 未満の、目次を開くボタンと一覧                                |
| `OutlineList.tsx`         | 目次の項目の一覧                                                        |
| `useDocumentOutline.ts`   | 本文の変化に合わせた目次の取り直し                                      |
| `SkipBodyLink.tsx`        | 本文を飛ばして後ろの欄へ移る、キーボード向けのリンク                    |
| `DocumentActionBar.tsx`   | URL のコピー、「ダウンロード」、権限に応じた「編集」と「⋯」の操作       |
| `PasscodeUnlockCard.tsx`  | 保護された文書のパスコードの解除                                        |
| `FolderUnlockCard.tsx`    | 保護されたフォルダにある文書の、フォルダのパスコードの解除              |
| `LoginRequiredDialog.tsx` | アカウントへの保存にログインが必要なことを伝えるダイアログ              |
| `ReportModal.tsx`         | 規約違反の通報のボタンとモーダル                                        |
| `useActionFeedback.ts`    | 操作の結果の通知                                                        |
| `useDocumentDownload.ts`  | zip と Markdown のダウンロード                                          |
| `index.ts`                | Astro の閲覧ページが使う部品の再エクスポート                            |

## 関係図

実線の矢印は import の向き、ラベル付きの点線は遅延読み込みや通信などの関係です。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  SsrPage["pages/p/[id]/index.astro"]:::ext
  ShellPage["pages/viewer-shell.astro"]:::ext
  Index["index.ts"]:::own
  Viewer["DocumentViewer"]:::own
  Layout["lib/viewer/viewerLayout"]:::ext
  Heading["DocumentHeading"]:::own
  Controls["DocumentControls"]:::own
  Pinned["PinnedTitleBar"]:::own
  Skip["SkipBodyLink"]:::own
  Bar["DocumentActionBar"]:::own
  Unlock["PasscodeUnlockCard"]:::own
  Folder["FolderUnlockCard"]:::own
  Report["ReportModal"]:::own
  Outline["DocumentOutline"]:::own
  OutlineMenu["OutlineMenu"]:::own
  Published["PublishedNotice"]:::own
  Revisions["revisions/"]:::ext
  Actions["documentActions/"]:::ext
  Folders["folders/"]:::ext
  Turnstile["turnstile/"]:::ext
  Api["API（apps/api）"]:::ext

  SsrPage --> Index
  SsrPage --> Layout
  Index --> Heading
  Index --> Controls
  Index --> Unlock
  Index --> Folder
  Index --> Report
  Index --> Published
  Index --> Outline
  Viewer --> Outline
  Heading --> OutlineMenu
  Pinned --> OutlineMenu
  Outline -. "本文の DOM を読む" .-> Layout
  Viewer --> Published
  ShellPage --> Viewer
  Viewer --> Layout
  Viewer --> Heading
  Viewer --> Controls
  Viewer --> Unlock
  Viewer --> Folder
  Viewer --> Report
  Controls --> Bar
  Controls --> Pinned
  Controls --> Skip
  Controls --> Revisions
  Controls --> Layout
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

- 閲覧画面の並びは、`DocumentViewer.tsx` と `pages/p/[id]/index.astro` の 2 か所にあります。配置のクラスは `lib/viewer/viewerLayout.ts`、見出しと操作は `DocumentHeading` と `DocumentControls` を共有します。配置を React の部品の slot にすると、Astro の文字列置換で本文が書き換わり、スクリプトの混入を招くため、配置は部品にしません。Worker の環境変数 `VIEWER_SHELL` が `1` のときは静的な HTML (`DocumentViewer`) で応答し、扱えない場合は `index.astro` が描画します
- 本文の要素の ID は `DOCUMENT_BODY_CONTAINER_ID` です。`DocumentViewTabs` に渡して本文の表示の切り替えに使います
- 操作バーは重なりの順 (`z-10`) を持つため、整理、延長、削除のモーダルは `createPortal` で `document.body` へ描画します
- 操作の出し分けは画面の表示の判定です。権限と操作の対応は `DocumentActionBar` の doc コメントの図にあります
- テストは `__tests__/` にあります
