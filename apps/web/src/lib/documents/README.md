# lib/documents

文書の一覧の画面と、文書の操作で使うロジックを置くディレクトリです。一覧の状態と URL、タグの絞り込み、一括の実行、有効期限の表示を扱います。

## ファイル

| ファイル               | 内容                                                              |
| :--------------------- | :---------------------------------------------------------------- |
| `listUrl.ts`           | 一覧の状態と URL のクエリの相互変換、旧 `/my` の転送先            |
| `listState.ts`         | 一覧の表示の対象と、取得した結果の状態                            |
| `headerNav.ts`         | 一覧の URL に合わせた、ヘッダーの現在のページの印                 |
| `tagFilter.ts`         | タグの絞り込み (チップと式) の状態、URL との変換、式の検査        |
| `tagFilterDraft.ts`    | 適用する前の、絞り込みの入力の状態                                |
| `tagCandidateCache.ts` | タグの候補と件数の、範囲ごとのキャッシュ                          |
| `tagFold.ts`           | 一覧の行に出すタグの件数の畳み込み                                |
| `bulk.ts`              | 複数の対象への同じ処理の実行。回数の上限 (429) では待ってやり直す |
| `bulkDownload.ts`      | 複数の文書の取得と zip 化、結果の案内文                           |
| `fetchMarkdown.ts`     | 保存したトークンとセッションを使う、本文と添付の取得              |
| `expiry.ts`            | 有効期限の残り時間と猶予の表示                                    |
| `gracePeriod.ts`       | 期限切れの後の扱いと、削除の時期の説明文                          |
| `renewPreset.ts`       | 再公開の期間の初期値と、期限が縮むかの判定                        |

## 関係図

矢印は import の向きの主なものです。このディレクトリのファイルを青の太い枠、ほかの場所を灰色の点線の枠で表します。ほかのファイルとの関係が少ないもの (`expiry.ts` など) は省いています。

```mermaid
flowchart LR
  headerNav["headerNav.ts"]
  listState["listState.ts"]
  listUrl["listUrl.ts"]
  draft["tagFilterDraft.ts"]
  tagFilter["tagFilter.ts"]
  bulkDownload["bulkDownload.ts"]
  bulk["bulk.ts"]
  fetchMd["fetchMarkdown.ts"]
  download["lib/download"]
  api["lib/api"]
  storage["lib/storage"]
  shared["packages/shared"]

  headerNav --> listUrl
  listState --> listUrl
  listUrl --> tagFilter
  draft --> tagFilter
  tagFilter --> shared
  bulkDownload --> bulk
  bulkDownload --> fetchMd
  bulkDownload --> download
  bulk --> api
  fetchMd --> api
  fetchMd --> storage

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class headerNav,listState,listUrl,draft,tagFilter,bulkDownload,bulk,fetchMd own
  class download,api,storage,shared ext
```

## 担当する範囲

- 一覧の状態、URL、絞り込み、一括の操作の制御
- 有効期限と猶予の表示の文言

## 担当しない範囲

- 一覧の画面は [`components/documents`](../../components/documents/README.md)、タグの絞り込みの画面は [`components/tags`](../../components/tags/README.md) にあります
- API の呼び出しは [`lib/api`](../api/README.md)、zip の組み立ては [`lib/download`](../download/README.md) が担当します
- 公開のときのタグと投稿先の入力は [`lib/publish`](../publish/README.md) が担当します

## 注意

- `history.pushState` はイベントを送らないため、一覧の URL を書き換える側は `DOCUMENT_LIST_URL_CHANGED_EVENT` を `window` へ送ります。ヘッダーの現在のページの印はこのイベントで追従します
- `tagCandidateCache.ts` はブラウザ専用です。ログイン中のユーザーやタグが変わったときは `clearTagCandidates` を呼びます
- テストは `__tests__/` にあります
