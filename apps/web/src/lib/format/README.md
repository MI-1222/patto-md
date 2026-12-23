# lib/format

画面に出す日時とファイルサイズを整形する関数です。日時は `ja-JP` の表記にします。

## ファイル

| ファイル          | 内容                                                        |
| :---------------- | :---------------------------------------------------------- |
| `dateTime.ts`     | 年月日、短い日時、秒までの日時の整形                        |
| `relativeTime.ts` | 「3分前」などの相対時間の整形 (7 日以上前は年月日)          |
| `fileSize.ts`     | バイト数を `B`、`KB`、`MB` にする整形 (1 KB は 1024 バイト) |

## 関係図

矢印は import の向きです。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Components["components の各画面"]
  Date["dateTime.ts"]
  Relative["relativeTime.ts"]
  Size["fileSize.ts"]

  Components --> Date
  Components --> Relative
  Components --> Size
  Relative --> Date

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class Date,Relative,Size own
  class Components ext
```

## 担当する範囲

- 表示用の日時とサイズの文字列

## 担当しない範囲

- 有効期限などの日時の計算: `lib/api/pipeline`
- 同時編集の保存時刻 (`HH:MM`): `lib/collab`

## 注意

- テストは `__tests__/` にあります
