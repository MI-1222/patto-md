# components/folders/list

フォルダのページで、選んだフォルダの見出しと中身を表示する部品です。中身の一覧、絞り込みと検索のツールバー、文書と設定の切り替え、一覧の取得を持ちます。

## ファイル

| ファイル                 | 内容                                                                           |
| :----------------------- | :----------------------------------------------------------------------------- |
| `FolderContentsList.tsx` | 子フォルダと文書の一覧 (2 段の行) と、読み込み中や空の表示                     |
| `FolderHeader.tsx`       | パンくず、名前と説明文、リンクのコピー、チップ、所有者向けの操作と戻り先       |
| `FolderToolbar.tsx`      | タグの絞り込み、タイトルの検索、一覧に出す範囲の切り替え                       |
| `FolderViewTabs.tsx`     | 「文書」と「設定」のタブ (所有者にだけ出す)                                    |
| `useFolderDocuments.ts`  | フォルダの文書を 1 本の一覧で取得する hook。下の階層をまとめる場合と検索に使う |

## 関係図

矢印は import の向きです。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Container["FolderPageContainer"]:::ext
  List["FolderContentsList"]:::own
  Header["FolderHeader"]:::own
  Toolbar["FolderToolbar"]:::own
  Tabs["FolderViewTabs"]:::own
  Docs["useFolderDocuments"]:::own
  Tree["folders/tree/"]:::ext
  Chips["tags/TagFilterChips"]:::ext
  Ui["ui/Tabs"]:::ext

  Container --> List
  Container --> Header
  Container --> Toolbar
  Container --> Tabs
  Container --> Docs
  List --> Meta["documentActions/DocumentMeta"]:::ext
  Docs --> Tree
  Toolbar --> Chips
  Tabs --> Ui

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
```

## 担当する範囲

- 受け取ったフォルダと文書の表示と、操作の通知
- 一覧の取得の状態管理 (1 回の取得件数は `FLAT_DOCUMENTS_PAGE_SIZE` の 20 件)

## 担当しない範囲

- 絞り込みや表示の状態の保持と、URL との同期は `FolderPageContainer.tsx` (`components/folders/`)
- フォルダごとのツリーの読み込みは `components/folders/tree/`
- タグの絞り込みのモーダルは `components/tags/`

## 注意

- `useFolderDocuments` は、取得の対象 (フォルダ、タグ、検索語、下の階層を含めるか) が変わると、変わる前の対象の応答を捨てます
- テストは `__tests__/` にあります
