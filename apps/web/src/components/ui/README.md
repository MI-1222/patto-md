# components/ui

複数の画面で共有する、見た目と操作の基本の部品です。モーダルの外枠、タブ、ボタン、入力欄、パスコードの入力欄、共通のクラス名を持ちます。

## ファイル

| ファイル               | 内容                                                                                   |
| :--------------------- | :------------------------------------------------------------------------------------- |
| `ModalShell.tsx`       | モーダルの外枠。フォーカスの管理、背景の不活性化、Esc キーや背景のクリックで閉じる操作 |
| `Tabs.tsx`             | タブの並びとキーボード操作                                                             |
| `PasscodeForm.tsx`     | パスコードの入力欄と送信ボタン                                                         |
| `Button.tsx`           | 主要、副、危険、文字だけの 4 種のボタン                                                |
| `TextInput.tsx`        | 1 行の入力欄                                                                           |
| `NarrowDisclosure.tsx` | 900px 未満だけで開閉する表示領域                                                       |
| `classes.ts`           | 共有する Tailwind CSS のクラス名 (ボタン、入力欄、フォルダのフォーム)                  |

## 関係図

矢印は import の向きです。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Modals["モーダルを持つ画面<br>（collab/、folders/、tokens/ など）"]:::ext
  Tabbed["タブを持つ画面<br>（revisions/、tags/ など）"]:::ext
  Locked["解除の画面<br>（viewer/、folders/）"]:::ext
  Forms["folders/manage/"]:::ext
  Trees["フォルダのツリーを持つ画面<br>（documents/、folders/）"]:::ext
  Narrow["NarrowDisclosure"]:::own
  Shell["ModalShell"]:::own
  Tabs["Tabs"]:::own
  Passcode["PasscodeForm"]:::own
  Button["Button"]:::own
  Input["TextInput"]:::own
  Classes["classes.ts"]:::own
  Lib["lib/ui<br>（modalFocus、tabKeys）"]:::ext
  Svg["svg/"]:::ext

  Modals --> Shell
  Tabbed --> Tabs
  Locked --> Passcode
  Forms --> Classes
  Trees --> Narrow
  Narrow --> Svg
  Button --> Classes
  Input --> Classes
  Shell --> Lib
  Tabs --> Lib
  Passcode --> Svg
  Passcode --> Button
  Passcode --> Input

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
```

## 担当する範囲

- 特定の画面の内容を持たない、共有の部品

## 担当しない範囲

- 文書の操作の確認モーダルは `components/documentActions/`
- フォーカスの管理とキー操作の判定は `lib/ui/`
- パスコードの照合は、呼び出し側

## 注意

- `ModalShell` の中身の部品が `useEffect` や `autoFocus` でフォーカスを移すと、閉じたときの戻り先を記録できません。最初のフォーカスは `initialFocusSelectors` で指定します
- `ModalShell` を使わず、ネイティブの `<dialog>` を使うモーダルもあります
- `classes.ts` のクラス名は、Tailwind CSS が検出できるように完全な文字列で書きます
- テストは `__tests__/` にあります
