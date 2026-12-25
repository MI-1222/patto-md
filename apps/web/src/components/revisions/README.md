# components/revisions

文書の変更履歴の画面です。本文と履歴のタブ、2 つの版の差分の表示、履歴の保存の設定を持ちます。

## ファイル

| ファイル                    | 内容                                                       |
| :-------------------------- | :--------------------------------------------------------- |
| `DocumentViewTabs.tsx`      | 閲覧ページの「本文」と「変更履歴」のタブ                   |
| `RevisionHistoryPanel.tsx`  | 履歴の一覧、比較する版の選択、差分の計算の開始             |
| `RevisionDiffView.tsx`      | 差分の Unified と Split の表示。変更の無い行の折りたたみ   |
| `RevisionSettingsModal.tsx` | 履歴の保存を有効にする確認と、履歴を削除して無効にする確認 |
| `useRevisionSetting.ts`     | 履歴の保存の設定と、変更の要求を持つフック                 |
| `index.ts`                  | コンポーネントとフックの再エクスポート                     |

## 関係図

実線の矢印は import の向き、ラベル付きの点線は遅延読み込みや通信などの関係です。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Viewer["閲覧ページと<br>viewer/DocumentViewer"]:::ext
  Conflict["editor/UpdateConflictPanel"]:::ext
  Tabs["DocumentViewTabs"]:::own
  Panel["RevisionHistoryPanel"]:::own
  Diff["RevisionDiffView"]:::own
  Settings["RevisionSettingsModal"]:::own
  Modal["documentActions/DocumentActionModal"]:::ext
  Client["lib/revisions/diffClient"]:::ext
  Worker["Web Worker（diffWorker）"]:::ext
  Api["API（apps/api）"]:::ext

  Viewer --> Tabs
  Tabs -. "遅延読み込み" .-> Panel
  Tabs -. "遅延読み込み" .-> Settings
  Panel --> Diff
  Panel --> Client
  Conflict --> Diff
  Settings --> Modal
  Client -. "postMessage" .-> Worker
  Panel -. "HTTP" .-> Api
  Settings -. "HTTP" .-> Api

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
```

## 担当する範囲

- 履歴のタブの出し分け (履歴を保存する文書にだけ出す)
- 版の本文の取得と、差分の表示
- 履歴の保存の設定の変更の確認と、結果の通知 (切り替えの項目は、閲覧ページの「⋯」にある)

## 担当しない範囲

- 差分の計算と折りたたみのロジックは `lib/revisions/`
- 版の保存と削除は `apps/api`
- 本文の描画はページ側と `lib/viewer/` (ここでは本文の要素の表示を切り替えるだけ)

## 注意

- `DocumentViewTabs` は、`bodyContainerId` の要素を DOM で直接操作します (`hidden`、`role`)。印刷の間は本文を表示に戻します
- `RevisionHistoryPanel` と `RevisionSettingsModal` は、閲覧ページの読み込みを軽くするために `lazy` で読み込みます。静的な import に変えるとこの分割が失われます
- `useRevisionSetting` は、切り替えの項目を持つ操作の行と共有するため、両方の親 (`viewer/DocumentControls`) で呼びます
- テストは `__tests__/` にあります
