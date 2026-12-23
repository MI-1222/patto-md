# models

D1 のテーブルの行を表す型と、同時編集の通信で API とクライアントが共有する型です。実行時のコードはありません。

## ファイル

| ファイル      | 内容                                                             |
| :------------ | :--------------------------------------------------------------- |
| `index.ts`    | 型の再エクスポート                                               |
| `document.ts` | 文書、添付、履歴の版、通報の行の型と、公開状態や公開範囲などの型 |
| `folder.ts`   | フォルダ、別名、文書のタグの行の型                               |
| `pat.ts`      | パーソナルアクセストークンの行の型                               |
| `collab.ts`   | 同時編集のチケットの応答と、状態の通知の型                       |

## 関係図

矢印は import の向きです (どれも型のみ)。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Hierarchy["utils の folder-hierarchy.ts"]
  Folder["folder.ts"]
  Document["document.ts"]
  Constants["constants"]

  Hierarchy --> Folder
  Folder --> Document
  Folder --> Constants
  Document --> Constants

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class Folder,Document own
  class Hierarchy,Constants ext
```

## 担当する範囲

- D1 の行を表す型 (プロパティ名は列名と同じ snake_case)
- 同時編集の通信の型

## 担当しない範囲

- テーブルの定義は `apps/api/migrations/`
- API の応答の形は [`schemas/`](../schemas/README.md)

## 注意

- 型はマイグレーションから自動では作られません。列を変えるときは、この型と `apps/api/src/types.ts` の型を確かめます
- このディレクトリのテストはありません
