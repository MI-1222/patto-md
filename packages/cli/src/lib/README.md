# lib

コマンドが使う部品です。API と R2 との通信、PAT と接続先の解決、設定ファイル、ローカルの画像の解決と検査を担います。

## ファイル

| ファイル         | 内容                                                                                    |
| :--------------- | :-------------------------------------------------------------------------------------- |
| `api-client.ts`  | 接続先の解決、API の呼び出し、署名付き URL への送信、エラー (`CliApiError`)             |
| `auth.ts`        | PAT の解決 (`--token`、環境変数、設定ファイルの順)                                      |
| `config.ts`      | 設定ファイルの場所の解決と読み書き                                                      |
| `markdown.ts`    | タイトルの抽出、画像の参照の解決と読み込み、読み込んでよい場所の検査、本文の URL の置換 |
| `destination.ts` | `--folder` と `--tag` の値の解釈と検証                                                  |
| `raw-options.ts` | 数値に変換された引数を、書かれたとおりの文字列に戻す処理                                |
| `clipboard.ts`   | OS のコマンドによるクリップボードへのコピー                                             |
| `errors.ts`      | 利用者の入力や環境が原因の失敗 (`CliUserError`)                                         |

## 関係図

矢印は import の向きで、それ以外の関係は線にラベルを付けています。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  ApiClient["api-client.ts"]
  Auth["auth.ts"]
  Config["config.ts"]
  Markdown["markdown.ts"]
  Destination["destination.ts"]
  Clipboard["clipboard.ts"]
  Shared["packages/shared"]
  Api["patto-md の API"]
  R2["R2"]
  File["config.json"]
  Os["pbcopy、clip、xclip、wl-copy"]

  ApiClient --> Config
  Auth --> Config
  ApiClient --> Shared
  Markdown --> Shared
  Destination --> Shared
  ApiClient -->|HTTP| Api
  ApiClient -->|署名付き URL へ PUT| R2
  Config -->|読み書き| File
  Clipboard -->|子プロセス| Os

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class ApiClient,Auth,Config,Markdown,Destination,Clipboard own
  class Shared,Api,R2,File,Os ext
```

## 担当する範囲

- ファイル、環境変数、子プロセスなど、ローカルの環境に依存する処理
- API と R2 との通信

## 担当しない範囲

- 手順と表示は [`commands/`](../commands/README.md)
- 画像の記法の解析と置換の本体は `packages/shared/src/markdown/`

## 注意

- 接続先の API に既定値はありません。PAT を意図しない宛先へ送らないためです
- 画像は `fs.realpath` で解決した実体のパスで検査します。UNC パスとデバイスのパスは、開くだけで認証情報が送られうるため、解決の前に許可の範囲を確かめます。この順序を変えないでください (`markdown.ts`)
- 参照のパスの解決には、shared の `normalizeRelativePath` を使いません。`..` と先頭の `/` の扱いがファイルシステムと違うためです
- 署名付き URL への PUT には、署名に含めたヘッダー (`Content-Type` と `If-None-Match`) を付けます。認証のヘッダーは付けません
- テストは `packages/cli/tests/` に置きます
