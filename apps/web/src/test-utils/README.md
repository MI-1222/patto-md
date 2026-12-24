# test-utils

Web の複数のテストで使う補助を置くディレクトリです。製品のコードからは import しません。

## ファイル

| ファイル               | 内容                                                                |
| :--------------------- | :------------------------------------------------------------------ |
| `fetch.ts`             | JSON の `Response` の組み立てと、`fetch` のモックへの差し替え       |
| `documentActionBar.ts` | `DocumentActionBar` のテストの ID、トークン、表示中の文言、メニュー |
| `documentViewTabs.tsx` | `DocumentViewTabs` のテストの、設定の状態を持つ親の代わり           |
| `documentEdit.ts`      | `DocumentEditContainer` のテストの文書データと `fetch` のモック     |
| `folderPage.ts`        | `FolderPageContainer` のテストのフォルダと一覧の応答                |
| `fakeRoom.ts`          | 同時編集の接続テスト用の、疑似の部屋と `WebSocket`                  |
| `imageFixtures.ts`     | 最小構成の画像のバイト列と、再エンコードできる環境の模擬            |
| `fontSize.ts`          | 要素に効く文字サイズのクラスの取り出し                              |

## 関係図

矢印は import の向きです。このディレクトリのファイルを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  tests["各ディレクトリの<br>__tests__"]
  fetch["fetch.ts"]
  bar["documentActionBar.ts"]
  edit["documentEdit.ts"]
  folder["folderPage.ts"]
  room["fakeRoom.ts"]
  image["imageFixtures.ts"]
  font["fontSize.ts"]
  collab["lib/collab"]
  shared["packages/shared"]

  tests --> fetch
  tests --> bar
  tests --> edit
  tests --> folder
  tests --> room
  tests --> image
  tests --> font
  edit --> shared
  folder --> shared
  room --> shared
  room --> collab

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class fetch,bar,edit,folder,room,image,font own
  class tests,collab,shared ext
```

## 担当する範囲

- 複数のテストファイルで使うデータ、モック、疑似の相手側

## 担当しない範囲

- テスト本体は、対象の隣の `__tests__/` に置きます

## 注意

- `installFetchMock` は `vi.stubGlobal` で差し替えます。元への復元は、`vitest.config.ts` の `unstubGlobals` に任せています
- `__tests__/` には、`fetch.ts` のテストがあります
