# lib/download

文書を `.md` か、画像を同梱した zip としてブラウザに保存する処理を置くディレクトリです。zip はブラウザで組み立てます。

## ファイル

| ファイル         | 内容                                                         |
| :--------------- | :----------------------------------------------------------- |
| `archivePlan.ts` | 本文の画像の参照の書き換えと、同梱する画像とファイル名の決定 |
| `archive.ts`     | 画像の取得と、1 件の文書の `.md` か zip の作成               |
| `bulkArchive.ts` | 複数の文書を 1 つの zip にまとめる処理                       |
| `saveBlob.ts`    | `Blob` のブラウザのダウンロードとしての保存                  |

## 関係図

矢印は import の向きで、点線の矢印は通信です。このディレクトリのファイルを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  bulk["bulkArchive.ts"]
  archive["archive.ts"]
  plan["archivePlan.ts"]
  save["saveBlob.ts"]
  fflate["fflate<br>（動的 import）"]
  shared["packages/shared"]
  api["apps/api"]

  bulk --> archive
  bulk --> plan
  bulk --> fflate
  archive --> plan
  archive --> fflate
  plan --> shared
  archive -. "GET /api/assets" .-> api

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class bulk,archive,plan,save own
  class fflate,shared,api ext
```

`saveBlob.ts` は、ほかのファイルとの import がありません。

## 担当する範囲

- zip の中のパスとファイル名の決定 (展開して、再びドロップで公開できる形)
- 画像の取得 (同時に 4 件、1 件につき 30 秒まで。`DEFAULT_ASSET_FETCH_CONCURRENCY`、`ASSET_FETCH_TIMEOUT_MS`) と、失敗した場合の扱い

## 担当しない範囲

- 本文の取得は呼び出し側が行います。一覧は [`lib/documents`](../documents/README.md)、閲覧ページは [`components/viewer`](../../components/viewer/README.md) です

## 注意

- 画像は Web の中継を通さず、API のオリジンへ `credentials: 'include'` で要求します。保護のフォルダの閲覧の Cookie が、API のホストにだけ付くためです
- `fflate` は zip を作る関数の中で動的に読み込みます
- テストは `__tests__/` にあります
