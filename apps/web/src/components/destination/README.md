# components/destination

文書の投稿先 (フォルダとタグ) を選ぶ入力欄と、その状態を管理するフックです。公開の画面、文書の整理、一括の整理で共通に使います。

## ファイル

| ファイル                       | 内容                                                                               |
| :----------------------------- | :--------------------------------------------------------------------------------- |
| `PublishDestinationFields.tsx` | フォルダの選択、ほかのフォルダの指定、タグの入力欄                                 |
| `usePublishDestination.ts`     | 自分のフォルダの取得、URL の `?folder=` の解決、指定したフォルダの確認、タグの検査 |
| `FolderSubmissionNotice.tsx`   | 投稿を受け付けているフォルダの案内。フォルダのページでも使う                       |

## 関係図

矢印は import の向きです。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Users["dropzone・documentActions・<br>documents の bulk"] --> Fields["PublishDestinationFields"]
  Users --> Hook["usePublishDestination"]
  FolderPage["folders"] --> Notice["FolderSubmissionNotice"]
  Fields --> Notice
  Fields --> Tags["tags の入力候補"]
  Fields -. 型のみ .-> Hook
  Hook --> Owned["folders の useOwnedFolders"]
  Hook --> Lib["lib の publish・api"]

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class Fields,Hook,Notice own
  class Users,FolderPage,Tags,Owned,Lib ext
```

## 担当する範囲

- 投稿先の選択と入力の状態、入力欄の表示
- 指定されたフォルダを投稿先にできるかの、画面側の確認

## 担当しない範囲

- タグの入力の解釈と、選択肢の組み立て: [`lib/publish/`](../../lib/publish/README.md)
- 登録の要求の送信: 呼び出し側
- 投稿の可否の最終的な判定: `apps/api`
- フォルダの作成のモーダル: [`folders/manage/`](../folders/manage/README.md)

## 注意

- `usePublishDestination` は、既定で URL の `?folder=` を最初の選択に使います。公開の画面以外では `readQuery: false` を指定します
- `initialFolderId` と `initialTagsText` は最初の 1 回だけ使います。対象の文書を替えるときは、呼び出し側の部品を作り直します
- 入力欄の `id` は固定のため、`PublishDestinationFields` は 1 画面に同時に 1 つだけ出します
- テストは `__tests__/` にあります
