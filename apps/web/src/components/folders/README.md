# components/folders

フォルダのページ (`/f/:slug`) の画面を組み立てる React のコンポーネントです。取得、パスコードの解除、階層のツリー、中身の一覧、所有者向けの管理をまとめます。

## ファイル

| ファイル                  | 内容                                                                                       |
| :------------------------ | :----------------------------------------------------------------------------------------- |
| `FolderPageContainer.tsx` | フォルダのページの本体。取得の状態に応じた表示と、ツリー、一覧、設定、モーダルの組み合わせ |
| `FolderPageShell.tsx`     | 静的な HTML 用の入口。URL から slug、タグ、表示を読み、本体へ渡す                          |
| `FolderPasscodeForm.tsx`  | 保護されたフォルダのパスコードの入力欄。照合と閲覧トークンの保存                           |
| `FolderNotFound.tsx`      | フォルダが見つからない場合の文と、トップページへのリンク                                   |
| `useOwnedFolders.ts`      | 自分のフォルダの一覧を取得する hook。ほかの画面からも使う                                  |
| `index.ts`                | `FolderPageContainer` と `FolderPageShell` の再エクスポート                                |

## ディレクトリ

| ディレクトリ                  | 内容                                             |
| :---------------------------- | :----------------------------------------------- |
| [`list/`](list/README.md)     | 見出し、ツールバー、中身の一覧、文書と設定のタブ |
| [`manage/`](manage/README.md) | 作成、移動、設定、別名、タグ、削除               |
| [`tree/`](tree/README.md)     | フォルダと文書の階層ツリー                       |

## 関係図

実線の矢印は import の向き、ラベル付きの点線は通信です。各要素は、このディレクトリを青の太い枠、下のディレクトリを緑、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Pages["pages<br>（f/[slug].astro、folder-shell.astro）"]:::ext
  Index["index.ts"]:::own
  Shell["FolderPageShell"]:::own
  Container["FolderPageContainer"]:::own
  Passcode["FolderPasscodeForm"]:::own
  NotFound["FolderNotFound"]:::own
  Owned["useOwnedFolders"]:::own
  List["list/"]:::sub
  Manage["manage/"]:::sub
  Tree["tree/"]:::sub
  Viewer["viewer/"]:::ext
  Users["documents/、destination/"]:::ext
  Actions["documentActions/"]:::ext
  Api["API（apps/api）"]:::ext

  Pages --> Index
  Index --> Shell
  Index --> Container
  Shell --> Container
  Shell --> NotFound
  Container --> NotFound
  Container --> Passcode
  Container --> List
  Container --> Manage
  Container --> Tree
  List --> Tree
  List --> Actions
  Manage --> Owned
  Viewer --> Passcode
  Viewer --> Owned
  Users --> Owned
  Container -. "HTTP" .-> Api
  Passcode -. "HTTP（照合）" .-> Api
  Owned -. "HTTP" .-> Api

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef sub fill:#e6efe3,stroke:#6a8a5f,stroke-width:1px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
```

## 担当する範囲

- フォルダの取得の状態 (確認中、解除待ち、見つからない、失敗) ごとの表示
- 別名の URL で開いたときの、アドレスの正規の slug への置き換え
- URL の `tag` と `view` と、画面の状態の同期 (戻る、進むを含む)
- 設定に未保存の変更がある場合の、離れる前の確認 (ブラウザの「戻る」を含む)
- 保存と削除の後に開き直したページでの、完了の表示

## 担当しない範囲

- サーバー側の取得、別名の 301 転送、メタタグは `pages/f/[slug].astro` と `lib/shell/`
- ツリーの状態の計算、フォームの検証などのロジックは `lib/folders/`
- API との通信の実装は `lib/api/`
- 文書一覧の画面にあるフォルダのツリーは `components/documents/`

## 注意

- 画面の入口は 2 つあります。`f/[slug].astro` は取得した結果を `initialDetail` で渡し、`folder-shell.astro` は `FolderPageShell` をブラウザだけで描画します。後者の静的な HTML は、Worker の環境変数 `VIEWER_SHELL` が `1` のときに使われます
- タイトルの検索語は URL に載せません
- テストは `__tests__/` にあります
