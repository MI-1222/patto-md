# lib/folders

フォルダと別名の認可、D1 の読み書きを置くディレクトリです。フォルダは階層を持ち、公開範囲とパスコードの保護は下の階層へ引き継がれます。

## ファイル

| ファイル            | 内容                                                               |
| :------------------ | :----------------------------------------------------------------- |
| `errors.ts`         | フォルダの操作が条件に合わない場合の例外の定義                     |
| `folder-access.ts`  | フォルダの管理、閲覧、投稿の認可                                   |
| `read.ts`           | フォルダと別名の取得、一覧、件数の集計、応答の形への変換           |
| `visibility-sql.ts` | 実効の公開範囲と保護の境界を、部分木で計算し直す SQL               |
| `write.ts`          | フォルダの作成、更新、移動、削除、別名の操作、タグの一括の取り外し |

## 関係図

矢印は import の向きです。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Callers["呼び出し元<br>（routes・middlewares・lib）"]:::ext

  Access["folder-access.ts"]:::own
  Write["write.ts"]:::own
  Read["read.ts"]:::own
  Errors["errors.ts"]:::own
  Visibility["visibility-sql.ts"]:::own

  Auth["lib/auth"]:::ext
  Http["lib/http"]:::ext
  D1Errors["lib/d1-errors.ts"]:::ext

  Callers --> Access
  Callers --> Write
  Callers --> Read
  Callers --> Errors
  Access --> Read
  Access --> Auth
  Access --> Http
  Write --> Read
  Write --> Errors
  Write --> Visibility
  Write --> Auth
  Write --> D1Errors

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
```

## 担当する範囲

- フォルダの所有者、管理用トークン、PAT による認可
- 階層、別名、公開範囲の D1 への反映
- 所有者のフォルダ数 (`MAX_FOLDERS_PER_OWNER` = 100)、階層の深さ (`MAX_FOLDER_DEPTH` = 10)、別名の数 (`MAX_FOLDER_ALIASES` = 5) の上限の検査

## 担当しない範囲

- フォルダの API のパスと応答は [`routes/`](../../routes/README.md) が担当します
- 階層の配置の計算と slug の検証は `packages/shared` にあります (`computeFolderPlacement`、`planSubtreePlacement`、`validateFolderSlug`)
- タグの種類の上限は、D1 のトリガー (`apps/api/migrations/`) が検査します

## 注意

- `path`、`depth`、`effective_visibility`、`access_root_id` は、親から計算した結果を各行に持ちます。親や公開範囲を変える場合は、同じ `batch` で `prepareSubtreeRecompute` を実行します
- 更新の競合は、`updated_at` や `path` などを `UPDATE` の条件に含めて検出します。フォルダの内容を書き換える場合は、`updated_at` も進めます
- slug の重複とタグの種類の上限は、D1 のエラーメッセージの文言で見分けます。マイグレーションの文言を変える場合は、`lib/d1-errors.ts` と `errors.ts` も直します
- テストは `apps/api/tests/` にあります
