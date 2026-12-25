# lib/mcp

Remote MCP のツールが共有する処理です。権限と容量の確認、応答と一覧の文面、添付画像の保存、AI に向けた運用の指示文を置きます。ツールの本体は `tools/` にあります。

## ファイル

| ファイル          | 内容                                                                                    |
| :---------------- | :-------------------------------------------------------------------------------------- |
| `mcp.ts`          | 添付画像の Base64 のデコードと R2 への保存、本文の画像パスの置換と警告、公開 URL の解決 |
| `tool-checks.ts`  | フォルダへの投稿、保護フォルダ、保存容量、置換後の本文の大きさの確認                    |
| `tool-result.ts`  | ツールの応答の組み立てと、PAT のスコープの確認                                          |
| `mcp-format.ts`   | 文書とフォルダの一覧の文面                                                              |
| `mcp-guidance.ts` | サーバーの指示とツールの説明に入れる、AI 向けの運用の指示文                             |

## ディレクトリ

| ディレクトリ                | 内容         |
| :-------------------------- | :----------- |
| [`tools/`](tools/README.md) | MCP のツール |

## 関係図

矢印は import の向きで、主なものだけを示します。各要素は、このディレクトリを青の太い枠、下のディレクトリを緑、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart TD
  route["routes/mcp.ts"]
  tools["tools/"]
  mcp["mcp.ts"]
  checks["tool-checks.ts"]
  result["tool-result.ts"]
  format["mcp-format.ts"]
  guidance["mcp-guidance.ts"]
  markdown["packages/shared/markdown"]
  lib["lib/folders・lib/policy<br>lib/storage"]
  documents["lib/documents"]
  http["lib/http"]

  route --> tools
  route --> guidance
  tools --> mcp
  tools --> checks
  tools --> result
  tools --> format
  tools --> guidance
  mcp --> markdown
  mcp --> http
  checks --> lib
  format --> documents

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef sub fill:#e6efe3,stroke:#6a8a5f,stroke-width:1px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class mcp,checks,result,format,guidance own
  class tools sub
  class route,markdown,lib,documents,http ext
```

## 担当する範囲

- 複数のツールが使う確認と文面
- MCP で受け取る添付画像の処理

## 担当しない範囲

- HTTP のエンドポイント、PAT とアクセストークンの認証、要求全体の回数の制限: [`routes/`](../../routes/README.md) の `mcp.ts`
- 権限、容量、フォルダの判定そのもの: [`lib/folders`](../folders/README.md)、[`lib/policy`](../policy/README.md)、[`lib/storage`](../storage/README.md)
- ツールの入力のスキーマ: [`packages/shared`](../../../../../packages/shared/README.md)

## 注意

- 利用者が入力した文字列を一覧に入れるときは `toSingleLine` を通します。改行で偽の項目行を作られないようにするためです
- `mcp-guidance.ts` には、フォルダの階層の上限と同時編集の貸出の期間が数字で書かれています。`MAX_FOLDER_DEPTH` や `COLLAB_LEASE_MS` を変える場合は、文面も直します
- `processAndUploadMcpImages` は、メモリを解放するために、渡した配列の `base64Data` を空にします
- テストは `apps/api/tests/` の `mcp-*.test.ts` にあります
