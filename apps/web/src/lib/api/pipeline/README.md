# lib/api/pipeline

文書の公開と更新の手順をまとめるディレクトリです。ブラウザで画像を最適化し、API で署名を発行して R2 へ直接送り、最後に API へ登録します。

## ファイル

| ファイル          | 内容                                                                                   |
| :---------------- | :------------------------------------------------------------------------------------- |
| `publish.ts`      | 公開のパイプライン (`executePublishPipeline`)。手順のシーケンス図は doc コメントを参照 |
| `update.ts`       | 更新のパイプライン (`executeUpdatePipeline`)。検査の順序の図は doc コメントを参照      |
| `steps.ts`        | 公開と更新が共有する、画像の最適化、署名と送信、添付の組み立て、登録の再試行           |
| `publishFiles.ts` | アップロードするファイル、除外するファイル、公開を止める問題の判定                     |
| `assetUrls.ts`    | 本文の画像の参照の `/api/assets/<キー>` への置換と、置換後のサイズの計算               |
| `ogpImage.ts`     | OGP 画像の準備と送信、保護を理由にした拒否の判定                                       |
| `fileMimeType.ts` | ファイルの MIME タイプの解決                                                           |

## 関係図

矢印は import の向きです。このディレクトリのファイルを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  publish["publish.ts"]
  update["update.ts"]
  steps["steps.ts"]
  files["publishFiles.ts"]
  ogp["ogpImage.ts"]
  urls["assetUrls.ts"]
  mime["fileMimeType.ts"]
  client["../client.ts"]
  storage["lib/storage"]
  markdown["lib/markdown"]
  ogpLib["lib/ogp"]

  publish --> steps
  publish --> files
  publish --> ogp
  publish --> urls
  publish --> mime
  publish --> client
  publish --> markdown
  update --> steps
  update --> ogp
  update --> urls
  update --> client
  update --> markdown
  update --> storage
  steps --> urls
  steps --> mime
  steps --> ogp
  steps --> client
  steps --> storage
  files --> storage
  ogp --> client
  ogp --> ogpLib

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class publish,update,steps,files,ogp,urls,mime own
  class client,storage,markdown,ogpLib ext
```

## 担当する範囲

- 公開と更新の手順、中止の条件、進捗の通知
- 送信の前のサイズの検査。合計の上限は `MAX_TOTAL_FILE_SIZE` (30 MiB) で、公開では本文と画像の合計、更新では添付の合計を調べます。更新では、追加する原本の合計も `MAX_RAW_TOTAL_FILE_SIZE` (100 MiB) で調べます

## 担当しない範囲

- 個々の API の呼び出しは `lib/api/client.ts` にあります
- 画像の圧縮は [`lib/storage`](../../storage/README.md)、照合は [`lib/markdown`](../../markdown/README.md) が担当します
- サーバー側の検査と登録は `apps/api` が担当します

## 注意

- `signAndUpload` は、署名の応答の `files` が要求と同じ順 (画像、最後に本文) であることを前提にしています
- 保護を理由に OGP 画像を断られたかは、状態 400 とメッセージ (`OGP_IMAGE_PROTECTED_MESSAGE`) の一致で判定します。API が返す文言だけを変えると、画像なしの再試行が効かなくなります
- `assessPublishFiles` は、画面の表示と公開の実行が同じ判定を使うための関数です
- テストは `__tests__/` にあります。公開の一連の流れは `components/dropzone/__tests__/` でも検査しています
