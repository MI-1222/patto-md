# lib/documents

文書の登録、閲覧の認可、一覧の条件、リビジョン履歴、再公開など、文書に関する D1 と R2 の処理を置くディレクトリです。REST API、MCP、同時編集の確定が、ここの関数を呼びます。

## ファイル

| ファイル                  | 内容                                                            |
| :------------------------ | :-------------------------------------------------------------- |
| `asset-access.ts`         | アセット (添付と OGP 画像) を配信してよいかの D1 による判定     |
| `date.ts`                 | 有効期限のプリセットから期限の日時を計算                        |
| `document-revisions.ts`   | 更新で置き換えられる本文の退避と、古いリビジョンの削除          |
| `document-scope.ts`       | 一覧とタグの集計の対象を絞る `WHERE` 句の組み立て               |
| `document-store.ts`       | 新しい文書の D1 への保存と、R2 キーの参照の確認                 |
| `document-tags.ts`        | 複数の文書のタグの一括取得                                      |
| `document-view-access.ts` | 本文を閲覧できる要求かの判定 (期限、フォルダの保護、文書の保護) |
| `grace-access.ts`         | 期限切れで猶予の期間内の文書を扱える要求かの判定                |
| `list-reader.ts`          | 一覧を読む利用者と、絞り込み先のフォルダの権限の確認            |
| `managed-documents.ts`    | MCP の一覧が使う、利用者が管理できる文書の問い合わせ            |
| `ogp-image.ts`            | OGP 画像の検査と、文書から外れた画像の削除                      |
| `renew.ts`                | 再公開 (R2 のオブジェクトの移動と D1 の参照の付け替え)          |
| `slug.ts`                 | 文書の slug の生成                                              |
| `tag-counts.ts`           | 範囲内の文書に付くタグの件数の集計                              |
| `tag-filter-sql.ts`       | タグの絞り込みの式を SQL の条件へ変換                           |
| `upload-verification.ts`  | 登録と更新が指す R2 のキーと実体の検査                          |

## 関係図

矢印は import の向きです。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart TD
  Callers["呼び出し元<br>（routes・collab・lib/mcp）"]:::ext

  ViewAccess["document-view-access.ts"]:::own
  Grace["grace-access.ts"]:::own
  ListReader["list-reader.ts"]:::own
  Managed["managed-documents.ts"]:::own
  TagSql["tag-filter-sql.ts"]:::own
  Store["document-store.ts"]:::own
  Ogp["ogp-image.ts"]:::own
  Verify["upload-verification.ts"]:::own
  Renew["renew.ts"]:::own
  Revisions["document-revisions.ts"]:::own

  Auth["lib/auth"]:::ext
  Folders["lib/folders"]:::ext
  Storage["lib/storage"]:::ext
  Collab["collab"]:::ext

  Callers --> ViewAccess
  Callers --> ListReader
  Callers --> Managed
  Callers --> Store
  Callers --> Verify
  Callers --> Renew
  ViewAccess --> Grace
  ViewAccess --> Auth
  ViewAccess --> Folders
  Grace --> Folders
  ListReader --> Folders
  Managed --> TagSql
  Store --> Auth
  Ogp --> Store
  Ogp --> Storage
  Verify --> Storage
  Renew --> Store
  Renew --> Revisions
  Renew --> Storage
  Renew --> Collab
  Revisions --> Storage

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
```

## 担当する範囲

- 文書、添付、タグ、リビジョンの D1 の行の扱い
- 文書の閲覧と、アセットの配信の可否
- 有効期限の計算と、期限の変更に伴う R2 のオブジェクトの移動

## 担当しない範囲

- 要求の検証と応答の組み立ては [`routes/`](../../routes/README.md) が担当します
- フォルダの認可と操作は [`lib/folders`](../folders/README.md) にあります
- R2 の読み書きの基本の操作と、保存容量の集計は [`lib/storage`](../storage/README.md) にあります
- タグの式の解析 (`parseTagFilter`) と、有効期限の状態の判定 (`resolveExpiryState`) は `packages/shared` にあります

## 注意

- `resolveDocumentViewAccess` は、有効期限、フォルダの保護、文書の保護の順に確かめます。順序と返す結果は、関数の doc コメントの図にあります
- `buildDocumentScope` は認可をしません。フォルダの管理者の判定と閲覧認証は、呼び出し側が済ませます。保護の文書のタグを伏せる条件も含みません
- R2 と D1 はまとめて確定できません。再公開と履歴の退避は、先に R2 へコピーしてから D1 を更新し、参照の無いオブジェクトだけを削除します
- アップロードされた R2 キーを文書に登録する `batch` では、各文に `buildR2KeysUnusedCondition` の条件を付けます。一部の文だけに付けると、条件が偽の場合にも残りの文が行を書き換えます
- `upload-verification.ts` は、検査に失敗してもオブジェクトを削除しません。キーの持ち主を確認していないためです
- テストは `apps/api/tests/` にあります
