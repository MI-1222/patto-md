# lib/folders

フォルダのページと、フォルダの作成、移動、設定の画面で使う、描画を含まないロジックを置くディレクトリです。`folderNotice.ts` だけは `sessionStorage` を読み書きします。通信は呼び出し側が行います。

## ファイル

| ファイル                | 内容                                                            |
| :---------------------- | :-------------------------------------------------------------- |
| `folderView.ts`         | 公開範囲の表示名、フォルダの URL とクエリの組み立て             |
| `folderTree.ts`         | 階層ツリーの状態、表示する行の組み立て、キー操作の判定          |
| `folderManage.ts`       | 親の選択肢と、移動の見込み (公開範囲の変化) の組み立て          |
| `folderForm.ts`         | 作成フォームの入力の検査                                        |
| `folderSettingsForm.ts` | 設定の入力値と、更新の要求の組み立て                            |
| `ownedFolders.ts`       | 自分のフォルダのツリーの行の組み立て                            |
| `folderNotice.ts`       | 保存と削除の完了を、次に開くページへ伝える印 (`sessionStorage`) |

## 関係図

矢印は import の向きです。このディレクトリのファイルを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  manage["folderManage.ts"]
  settings["folderSettingsForm.ts"]
  view["folderView.ts"]
  form["folderForm.ts"]
  tree["folderTree.ts"]
  owned["ownedFolders.ts"]
  notice["folderNotice.ts"]
  shared["packages/shared"]

  manage --> view
  view --> tree
  settings --> form
  manage --> shared
  settings --> shared
  view --> shared
  form --> shared
  tree --> shared
  owned --> shared

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class manage,settings,view,form,tree,owned,notice own
  class shared ext
```

## 担当する範囲

- フォルダの表示と入力の、通信と描画を含まない処理

## 担当しない範囲

- 画面は [`components/folders`](../../components/folders/README.md) にあります
- フォルダの管理の API の呼び出しは `lib/api/folderAdmin.ts` にあります
- 配置と公開範囲の規則は `packages/shared` の関数を使い、API と共有します

## 注意

- `folderView.ts` は、SSR のページと Worker の処理 (`lib/shell`) からも使います
- テストは `__tests__/` にあります
