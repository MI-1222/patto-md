# components/folders/manage

所有者向けのフォルダの管理画面です。作成と移動のモーダルと、設定の画面 (名前、URL と別名、公開範囲、投稿の受け付け、タグ、削除) を持ちます。

## ファイル

| ファイル                  | 内容                                                             |
| :------------------------ | :--------------------------------------------------------------- |
| `FolderSettingsPanel.tsx` | 設定の画面。変えた項目だけを保存する                             |
| `FolderCreateModal.tsx`   | フォルダを作るモーダル。親の選択肢を自分のフォルダの一覧から作る |
| `FolderMoveModal.tsx`     | 別の親の下へ移すモーダル。公開範囲が緩む場合などは確認を求める   |
| `AliasManager.tsx`        | 別名の一覧と、追加と削除 (その場で反映)                          |
| `FolderTagManager.tsx`    | フォルダと子孫の文書で使うタグの使用状況と削除                   |
| `DeleteFolderSection.tsx` | フォルダの削除の節と確認                                         |
| `FolderFieldError.tsx`    | 項目や操作のエラーの表示                                         |
| `useFolderOwnership.ts`   | ログイン中のユーザーがフォルダの所有者かを調べる hook            |

## 関係図

矢印は import の向きです。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Page["FolderPageContainer"]:::ext
  Others["documents/、dropzone/"]:::ext
  Create["FolderCreateModal"]:::own
  Move["FolderMoveModal"]:::own
  Settings["FolderSettingsPanel"]:::own
  Ownership["useFolderOwnership"]:::own
  Alias["AliasManager"]:::own
  Tags["FolderTagManager"]:::own
  Delete["DeleteFolderSection"]:::own
  Error["FolderFieldError"]:::own
  Owned["folders/useOwnedFolders"]:::ext
  Modal["ui/ModalShell"]:::ext
  Lib["lib/api/folderAdmin"]:::ext

  Page --> Create
  Page --> Move
  Page --> Settings
  Page --> Ownership
  Others --> Create
  Settings --> Alias
  Settings --> Tags
  Settings --> Delete
  Settings --> Error
  Alias --> Error
  Delete --> Error
  Create --> Owned
  Move --> Owned
  Create --> Modal
  Move --> Modal
  Create --> Lib
  Move --> Lib
  Settings --> Lib
  Alias --> Lib
  Tags --> Lib

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
```

## 担当する範囲

- フォルダの作成、移動、設定の変更、別名、タグの削除、フォルダの削除の画面
- 送信前の入力の検査結果と、API のエラーの表示

## 担当しない範囲

- 入力の検証や、移動の影響の計算などのロジックは `lib/folders/`
- API の呼び出しの実装は `lib/api/`
- 中身の閲覧、絞り込み、検索は `components/folders/list/` と `components/folders/tree/`

## 注意

- `FolderSettingsPanel` は入力中の値を内部に持つため、呼び出し側は `key` に slug を渡し、フォルダが切り替わるときに作り直します
- `FolderCreateModal` と `FolderMoveModal` は、成功した後も送信中の状態を保つため、呼び出し側が閉じます
- `useFolderOwnership` の結果は、管理の操作を画面に出すかの判定に使います。管理用トークンの保持者は所有者として扱いません
- テストは `__tests__/` にあります
