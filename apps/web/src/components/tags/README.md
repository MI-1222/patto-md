# components/tags

タグの絞り込みと、タグの入力補助の部品です。文書一覧、フォルダのページ、公開や整理のフォームから使います。

## ファイル

| ファイル                | 内容                                                                             |
| :---------------------- | :------------------------------------------------------------------------------- |
| `TagFilterModal.tsx`    | 絞り込みのモーダル。チップで選ぶ方法 (AND) と、式で指定する方法 (OR、括弧、除外) |
| `TagFilterChips.tsx`    | 適用中の絞り込みを、外せるチップで表示                                           |
| `TagRemovalConfirm.tsx` | タグを削除する前の確認                                                           |
| `TagSuggestInput.tsx`   | 候補を提案するタグの入力欄 (日本語の変換中は候補を出さない)                      |
| `useTagCandidates.ts`   | 入力欄の候補を、範囲ごとに取得する hook                                          |

## 関係図

矢印は import の向きです。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Lists["documents/、folders/"]:::ext
  Forms["destination/、documents/bulk/"]:::ext
  Modal["TagFilterModal"]:::own
  Chips["TagFilterChips"]:::own
  Confirm["TagRemovalConfirm"]:::own
  Input["TagSuggestInput"]:::own
  Hook["useTagCandidates"]:::own
  Lib["lib/documents<br>（tagFilter、tagCandidateCache）"]:::ext
  Suggest["lib/publish/tagSuggest"]:::ext

  Lists --> Modal
  Lists --> Chips
  Forms --> Input
  Forms --> Hook
  Modal --> Confirm
  Modal --> Lib
  Chips --> Lib
  Hook --> Lib
  Input --> Suggest

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
```

## 担当する範囲

- タグの絞り込みの指定と表示
- タグの件数の取得と、入力の候補の表示
- モーダルからのタグの削除 (呼び出し側が `removal` を渡した場合だけ)

## 担当しない範囲

- 絞り込みの式の検査と、状態の更新は `lib/documents/`
- 候補の絞り込みと並び順は `lib/publish/`
- フォルダの設定の画面でのタグの管理は `components/folders/manage/`

## 注意

- `TagFilterModal` は、開くときにだけ描画する前提です
- 候補のキャッシュは、絞り込みのモーダルと入力欄で共有します。タグを削除する処理では、キャッシュの破棄が必要です
- テストは `__tests__/` にあります
