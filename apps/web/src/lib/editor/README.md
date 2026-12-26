# lib/editor

編集画面 (`components/editor`) の、画面の部品に依存しない処理です。保存と認可の状態遷移、画像を足すときのファイル名と記法の組み立て、本文の入力欄の位置の操作を置きます。

## ファイル

| ファイル                    | 内容                                                    |
| :-------------------------- | :------------------------------------------------------ |
| `saveState.ts`              | 保存の状態遷移 (進捗、失敗、見つからない画像への同意)   |
| `editAuthorizationState.ts` | 編集の認可の状態遷移 (トークン、所有者の照会、手動入力) |
| `uniqueFileNames.ts`        | 足す画像の名前が重ならないようにする改名                |
| `imageMarkdown.ts`          | 本文に挿入する画像の記法の組み立て                      |
| `textareaPosition.ts`       | 最初の衝突の印の検索と、入力欄の指定の位置の表示        |

## 関係図

矢印は import の向きです。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  EditorUi["components/editor"]
  CollabUi["components/collab"]
  Save["saveState.ts"]
  Auth["editAuthorizationState.ts"]
  Names["uniqueFileNames.ts"]
  Image["imageMarkdown.ts"]
  Position["textareaPosition.ts"]
  Markdown["lib/markdown"]
  Shared["@patto-md/shared/markdown"]

  EditorUi --> Save
  EditorUi --> Auth
  EditorUi --> Names
  EditorUi --> Image
  EditorUi --> Position
  CollabUi --> Image
  Image --> Markdown
  Names --> Shared

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class Save,Auth,Names,Image,Position own
  class EditorUi,CollabUi,Markdown,Shared ext
```

## 担当する範囲

- 保存と認可の状態遷移 (`useReducer` で使う純粋な関数)
- 追加する画像の名前と、Markdown の記法

## 担当しない範囲

- 画面とエディタ: `components/editor`
- 更新の競合の統合: `lib/merge`
- 保存の通信とアップロード: `lib/api`、`lib/storage`
- Markdown の解析と描画: `lib/markdown`

## 注意

- `uniqueFileNames.ts` の名前の比較は、保存時の照合 (`reconcileAssets`) のファイル名の一致と同じ規則にする前提です
- `imageMarkdown.ts` の `%`、`#`、`?` のエンコードは、照合が参照を読む規則に合わせています
- テストは `__tests__/` にあります
