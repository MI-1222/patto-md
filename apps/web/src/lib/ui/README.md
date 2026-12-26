# lib/ui

画面をまたいで使う、UI の小さなフックと関数です。タイマー、非同期の状態、フォーカス、モーダル、印刷、メディアクエリ、Markdown のプレビューを扱います。

## ファイル

| ファイル                  | 内容                                                   |
| :------------------------ | :----------------------------------------------------- |
| `useAsyncResource.ts`     | 非同期の取得の状態、再試行、古い結果の破棄             |
| `useSubmitAction.ts`      | 送信中の状態、二重送信の防止、エラーの文言             |
| `useResettableTimeout.ts` | 予約し直せるタイマー                                   |
| `useTransientValue.ts`    | 一定時間で消える値                                     |
| `useLatest.ts`            | 最新の値を持つ `ref`                                   |
| `useBeforeUnloadGuard.ts` | ページを離れるときの確認                               |
| `useMediaQuery.ts`        | メディアクエリの一致の購読                             |
| `useNativeDialog.ts`      | ネイティブの `<dialog>` をモーダルとして開くフック     |
| `modalFocus.ts`           | 自前のモーダルのフォーカスの閉じ込めと復帰             |
| `scrollLock.ts`           | モーダルを開いている間の、背後のスクロールの停止       |
| `useFocusRequest.ts`      | 操作の後に失われたフォーカスの移動                     |
| `tabKeys.ts`              | タブのキー操作の移動先                                 |
| `useMarkdownPreview.ts`   | Markdown のプレビューの変換と、図と数式の描画          |
| `printEvents.ts`          | 印刷の前後の通知の登録                                 |
| `scrollBehavior.ts`       | 動きを減らす設定に合わせたスクロールの挙動             |
| `progressBar.ts`          | 進捗バーのスタイル                                     |
| `liveRegion.ts`           | ライブリージョンで同じ文言を読み上げ直すときの待ち時間 |
| `elementIds.ts`           | 本文の見出しと重ならない、アプリの要素の ID            |

## 関係図

矢印は import の向きです。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Components["components"]
  Libs["lib/collab・lib/math・<br>lib/mermaid・lib/viewer"]
  Hooks["その他のフックと関数"]
  Preview["useMarkdownPreview.ts"]
  Transient["useTransientValue.ts"]
  Timeout["useResettableTimeout.ts"]
  Render["lib/markdown・lib/math・<br>lib/mermaid"]

  Components --> Hooks
  Components --> Preview
  Components --> Transient
  Components --> Timeout
  Libs --> Hooks
  Transient --> Timeout
  Preview --> Render

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class Hooks,Preview,Transient,Timeout own
  class Components,Libs,Render ext
```

## 担当する範囲

- 複数の画面で使うフックと、DOM まわりの小さな関数

## 担当しない範囲

- React の部品 (`ModalShell`、`Tabs` など): `components/ui`
- 特定の機能のロジック: `lib/` の各ディレクトリ
- 日時とサイズの整形: `lib/format`

## 注意

- 本文と同じページに ID を足すときは、`PattoMd-` で始めて `elementIds.ts` に定義します。本文の見出しの ID には接頭辞が付かないため、重なると見出しを指してしまいます
- `modalFocus.ts` は、読み込み時に `document` へ `pointerdown` と `keydown` のリスナーを登録します
- `useModalFocus` や `useNativeDialog` を使う画面で最初のフォーカスを移す場合は、その `useEffect` をフックより後に置きます
- テストは `__tests__/` にあります
