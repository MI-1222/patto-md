# commands

CLI のコマンドごとの処理です。手順の組み立てと利用者への表示を担い、通信やファイルの検査は `lib/` の部品を呼びます。

## ファイル

| ファイル     | 内容                                                              |
| :----------- | :---------------------------------------------------------------- |
| `publish.ts` | 文書の公開。画像の解決、署名の取得、R2 への送信、登録、URL の表示 |
| `login.ts`   | PAT を API で照合してから、接続先とともに保存                     |
| `logout.ts`  | 保存した PAT の消去 (接続先は残す)                                |
| `whoami.ts`  | 設定ファイルの場所、接続先、アカウント、権限の表示                |

## 関係図

矢印は import の向きです。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Index["src の index.ts"]
  Publish["publish.ts"]
  Login["login.ts"]
  Logout["logout.ts"]
  Whoami["whoami.ts"]
  Api["lib の api-client.ts"]
  Auth["lib の auth.ts"]
  Config["lib の config.ts"]
  Files["lib の markdown.ts、destination.ts、<br>errors.ts、clipboard.ts"]

  Index --> Publish
  Index --> Login
  Index --> Logout
  Index --> Whoami
  Publish --> Api
  Publish --> Auth
  Publish --> Files
  Login --> Api
  Login --> Config
  Logout --> Config
  Whoami --> Api
  Whoami --> Auth
  Whoami --> Config

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class Publish,Login,Logout,Whoami own
  class Index,Api,Auth,Config,Files ext
```

公開の処理の順序と通信先の図は、`publish.ts` の `runPublish` の doc コメントにあります。

## 担当する範囲

- コマンドの手順の組み立て、利用者への表示、終了コードの設定

## 担当しない範囲

- HTTP の通信、ファイルの検査、設定の読み書きは [`lib/`](../lib/README.md)
- コマンドとオプションの定義は [`src/`](../README.md) の `index.ts`

## 注意

- `publish` は、失敗した場合も、送信を終えたオブジェクトを削除しません
- `publish` は、投稿先のフォルダの存在を、ファイルを送る前に確かめます。順序を変えると、存在しないフォルダへ向けた本文が送られます
- テストは `packages/cli/tests/` に置きます
