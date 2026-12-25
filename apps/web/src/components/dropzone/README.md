# components/dropzone

トップページの公開画面です。ファイルを受け付け、画像を照合し、公開の設定を受けて公開するまでをまとめます。

## ファイル

| ファイル                   | 内容                                                         |
| :------------------------- | :----------------------------------------------------------- |
| `DropZoneContainer.tsx`    | 画面全体の組み立て。受付、照合、投稿先、公開をつなぐ         |
| `useDocumentPublish.ts`    | 公開の実行と進捗。成功後のトークンの保存と閲覧ページへの移動 |
| `useSiteConfig.ts`         | 運用者のサイト設定の取得                                     |
| `destinationOpenReason.ts` | 投稿先の欄を開いて見せる理由の組み立て                       |

## ディレクトリ

| ディレクトリ                    | 内容                                             |
| :------------------------------ | :----------------------------------------------- |
| [`files/`](files/README.md)     | ファイルの受付、照合、一覧、プレビュー、公開の欄 |
| [`notices/`](notices/README.md) | ログインと公開先の制限の案内、注意書き           |

## 関係図

矢印は import の向きです。各要素は、このディレクトリを青の太い枠、下のディレクトリを緑、ほかの場所を灰色の点線の枠で表します。「HTTP・R2 への直接アップロード」の線は通信です。

```mermaid
flowchart LR
  Page["pages の index"] --> Container["DropZoneContainer"]
  Container --> Publish["useDocumentPublish"]
  Container --> Config["useSiteConfig"]
  Container --> Files["files"]
  Container --> Notices["notices"]
  Container --> Destination["destination"]
  Container -. 遅延読み込み .-> Folder["folders/manage の<br>FolderCreateModal"]
  Publish --> Pipeline["lib の api/pipeline"]
  Publish --> Storage["lib の storage"]
  Config --> Client["lib の api"]
  Pipeline -. HTTP・R2 への直接アップロード .-> API["API と R2"]

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef sub fill:#e6efe3,stroke:#6a8a5f,stroke-width:1px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class Container,Publish,Config own
  class Files,Notices sub
  class Page,Destination,Folder,Pipeline,Storage,Client,API ext
```

## 担当する範囲

- 公開の画面の状態と、各部品の接続
- ログインとサイト設定による表示の出し分け
- 公開の進捗と、成功後の後処理

## 担当しない範囲

- 画像の圧縮、署名、アップロード、確定の手順: [`lib/api/pipeline/`](../../lib/api/pipeline/README.md)
- 投稿先の入力欄: [`destination/`](../destination/README.md)
- 公開の拒否そのもの: `apps/api`。画面の出し分けは案内のためです

## 注意

- 公開に成功した後、編集用トークンは `localStorage` に保存し、移動先の URL には含めません。アドレスの共有でトークンが渡らないようにするためです
- テストは `__tests__/` にあります。公開パイプラインと照合を通したテストもここにあります
