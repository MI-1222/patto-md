# lib/mcp/tools

Remote MCP のツールです。ツールごとにファイルを分け、`routes/mcp.ts` が要求のたびに登録します。

## ファイル

| ファイル               | 内容                                                                                    |
| :--------------------- | :-------------------------------------------------------------------------------------- |
| `publish-document.ts`  | `publish_document`: Markdown と添付画像の新規公開 (`documents:write`)                   |
| `update-document.ts`   | `update_document`: 本文、タイトル、公開の設定、フォルダ、タグの更新 (`documents:write`) |
| `delete-document.ts`   | `delete_document`: 文書の論理削除 (`documents:delete`)                                  |
| `get-document.ts`      | `get_document`: 本文、メタデータ、添付の一覧の取得 (`documents:read`)                   |
| `list-documents.ts`    | `list_documents`: 自分が管理する文書の一覧 (`documents:read`)                           |
| `list-folders.ts`      | `list_folders`: 自分のフォルダの一覧 (`documents:read`)                                 |
| `list-tags.ts`         | `list_tags`: 自分が管理する文書のタグと件数 (`documents:read`)                          |
| `manage-folder.ts`     | `manage_folder`: フォルダの作成と、名前と説明の変更 (`documents:write`)                 |
| `remove-folder-tag.ts` | `remove_folder_tag`: フォルダと下の階層の文書からタグを外す (`documents:write`)         |
| `whoami.ts`            | `whoami`: 認証した利用者とスコープの確認 (スコープの指定なし)                           |
| `context.ts`           | 登録の関数が受け取る、要求ごとの文脈の型 (`McpToolContext`)                             |

## 関係図

矢印は import の向きで、主なものだけを示します。操作の近いファイルは 1 つの要素にまとめています。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart TD
  route["routes/mcp.ts"]
  write["publish-document.ts<br>update-document.ts<br>delete-document.ts"]
  read["get-document.ts<br>list-documents.ts<br>list-tags.ts"]
  folder["list-folders.ts<br>manage-folder.ts<br>remove-folder-tag.ts"]
  who["whoami.ts"]
  helpers["lib/mcp"]
  documents["lib/documents"]
  storage["lib/storage"]
  folders["lib/folders"]
  room["collab/"]

  route --> write
  route --> read
  route --> folder
  route --> who
  write --> helpers
  read --> helpers
  folder --> helpers
  who --> helpers
  write --> documents
  read --> documents
  write --> storage
  read --> storage
  write --> folders
  read --> folders
  folder --> folders
  write --> room

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class write,read,folder,who own
  class route,helpers,documents,storage,folders,room ext
```

## 担当する範囲

- ツールの名前、説明、入力の受け取り、応答の文面
- ツールごとの権限、回数の制限、所有者の確認

## 担当しない範囲

- ツールが共有する確認と文面: [`lib/mcp`](../README.md)
- エンドポイントの認証 (PAT とアクセストークン): [`routes/`](../../../routes/README.md) の `mcp.ts`
- 入力のスキーマ: [`packages/shared`](../../../../../../packages/shared/README.md)

## 注意

- ツールは、文書の API (`routes/documents`) のミドルウェアを通りません。操作に必要な確認は各ツールの中で行うため、ツールを足すときや REST の判定を変えるときは、スコープ、回数の制限、保護フォルダ、保存容量、同時編集の貸出のうち必要なものを確かめます
- ツールを足すときは、`routes/mcp.ts` に登録します
- ツールを足すときは、アノテーションを指定します。参照だけなら `readOnlyHint: true`、書き込みなら `destructiveHint` で削除や上書きの有無を示します (省略すると、破壊的な操作とみなされます)。全ツールの指定は `apps/api/tests/mcp-protocol.test.ts` で固定しています
- `get_document` は自分の文書に限りません。他の利用者の文書も、公開範囲と保護の条件を満たせば取得できます
- テストは `apps/api/tests/` の `mcp-*.test.ts` にあります
