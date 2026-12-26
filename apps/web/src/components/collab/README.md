# components/collab

文書の同時編集の画面です。権限の確認と表示名の決定を行ってから、本文のエディタ、プレビュー、参加者の一覧を表示します。部屋との接続と状態の管理は `lib/collab/` が担い、ここは表示と操作を受け持ちます。

## ファイル

| ファイル                   | 内容                                                           |
| :------------------------- | :------------------------------------------------------------- |
| `CollabContainer.tsx`      | 画面の入口。権限の確認、表示名の決定、始める前の確認           |
| `CollabWorkspace.tsx`      | 画面本体。タイトル、本文、プレビュー、参加者、保存と退出の操作 |
| `CollabEditor.tsx`         | CodeMirror 6 と `y-codemirror.next` による本文のエディタ       |
| `CollabPreview.tsx`        | 本文のプレビュー                                               |
| `CollabParts.tsx`          | 状態のチップ、参加者の表示、バナーなどの小さな部品             |
| `CollabTabBar.tsx`         | 狭い画面で編集、プレビュー、参加者を切り替えるタブ             |
| `InviteModal.tsx`          | 本文更新用のトークンを付けた招待リンクの表示                   |
| `LeaveConfirmModal.tsx`    | 退出する (または終える) 前の確認                               |
| `useCollabImageUpload.ts`  | 貼り付けやドロップした画像のアップロードと、本文への挿入       |
| `useDebouncedTitleSync.ts` | タイトルの入力をまとめて部屋へ送る処理                         |
| `useLeaveFlow.ts`          | 退出の確認と、退出前の保存の待ち                               |
| `index.ts`                 | `CollabContainer` の再エクスポート                             |

## 関係図

矢印は import の向きです。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。「WebSocket・HTTP」の線は通信です。

```mermaid
flowchart LR
  Page["pages の collab"] --> Container["CollabContainer"]
  Container --> Workspace["CollabWorkspace"]
  Workspace -. 遅延読み込み .-> Editor["CollabEditor"]
  Workspace --> Parts["CollabParts・CollabTabBar・<br>CollabPreview"]
  Workspace --> Modals["InviteModal・<br>LeaveConfirmModal"]
  Workspace --> Hooks["useCollabImageUpload・<br>useDebouncedTitleSync・<br>useLeaveFlow"]
  Container --> Lib["lib の collab・session・storage"]
  Workspace --> Lib
  Hooks --> Lib
  Workspace --> Turnstile["turnstile"]
  Modals --> UI["ui の ModalShell"]
  Lib -. WebSocket・HTTP .-> API["API（apps/api）"]

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class Container,Workspace,Editor,Parts,Modals,Hooks own
  class Page,Lib,Turnstile,UI,API ext
```

## 担当する範囲

- 同時編集の画面の表示と操作
- 参加の前の権限確認と表示名の入力
- 招待、退出、画像の挿入の操作

## 担当しない範囲

- 接続、同期、状態の文言の組み立て: [`lib/collab/`](../../lib/collab/README.md)
- 部屋 (Durable Object) と認可: `apps/api`
- 1 人で編集する画面: [`editor/`](../editor/README.md)

## 注意

- 列は、768px から 1023px では入力欄とプレビューの 2 列 (プレビューを隠すと 1 列) で参加者の欄を下に回し、1024px 以上で 3 列にします。768px 付近で 3 列にすると、プレビューが 200px 未満になるためです。見た目の順と Tab の順をそろえるため、参加者の欄は CSS の `order` で動かさず、描画する位置を幅で切り替えます
- `CollabEditor` は CodeMirror が大きいため `React.lazy` で読み込みます。静的に import すると、この分割が崩れます
- `CollabEditor` は、文字の変換中に他の参加者のカーソルの更新を保留します。IME の入力の表示を乱さないためです
- テストは `__tests__/` にあります
