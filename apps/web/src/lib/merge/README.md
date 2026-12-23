# lib/merge

保存しようとした文書が先に更新されていた場合の、3 方向 (編集の元にした版、自分の編集、最新の版) の統合です。本文と添付の一覧を扱います。

## ファイル

| ファイル              | 内容                                                    |
| :-------------------- | :------------------------------------------------------ |
| `mergeText.ts`        | 本文の行単位の 3 方向の統合、衝突の印の出力と残りの検出 |
| `mergeAttachments.ts` | 添付の一覧の 3 方向の統合                               |
| `assetReferences.ts`  | 一覧に無い添付への参照の検出と、添付のキーの付け替え    |

## 関係図

矢印は import の向きです。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Hook["components/editor/<br>useUpdateConflict.ts"]
  Text["mergeText.ts"]
  Attach["mergeAttachments.ts"]
  Refs["assetReferences.ts"]
  Diff["diff"]

  Hook --> Text
  Hook --> Attach
  Hook --> Refs
  Text --> Diff

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class Text,Attach,Refs own
  class Hook,Diff ext
```

## 担当する範囲

- DOM や通信に依存しない統合のロジック

## 担当しない範囲

- 競合の検知と解消の画面: `components/editor`
- 差分の表示用の計算: `lib/revisions`
- 同時編集の合流 (Yjs): `lib/collab`

## 注意

- `mergeAttachments` は、自分の一覧が編集の元にした版の一覧の部分集合であること (画面は既存の添付を減らすだけ) を前提にします
- `hasConflictMarkers` は衝突の開始と終了の行だけを見ます。区切りの `=======` は Markdown の見出しの下線と同じ形のため、`countSeparatorLines` で別に数えます
- テストは `__tests__/` にあります
