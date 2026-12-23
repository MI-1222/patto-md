# lib/collab

同時編集のブラウザ側の処理です。本文 (Yjs の文書) と awareness (カーソルと参加者の表示) を、API の部屋 (`apps/api/src/collab`) と WebSocket で同期します。画面 (`components/collab`) が使う接続、参加者の表示、画像の追加、状態の文言を提供します。

## ファイル

| ファイル               | 内容                                                                          |
| :--------------------- | :---------------------------------------------------------------------------- |
| `session.ts`           | 1 回の参加に必要な文書、awareness、接続の組み立て                             |
| `connection.ts`        | 部屋への接続の管理 (同期、再接続、終了理由の判定)                             |
| `ticket.ts`            | 接続用チケットの取得と、WebSocket の URL の組み立て                           |
| `messages.ts`          | WebSocket のメッセージの符号化と復号                                          |
| `identity.ts`          | 参加者の名前と色、申告された値の無害化、参加者の一覧                          |
| `awarenessGate.ts`     | IME の変換中に、他の参加者のカーソルの更新通知を保留する awareness のラッパー |
| `presentation.ts`      | 状態のチップとバナーの種類と文言、未保存の追跡                                |
| `imageUpload.ts`       | 画像の圧縮、R2 への転送、添付の登録、本文の挿入位置の保持                     |
| `leaveFlowState.ts`    | 退出の確認から保存待ちまでの状態遷移                                          |
| `useCollabSession.ts`  | 参加、接続状態、参加者、保存状況を React から使うフック                       |
| `useCollabIdentity.ts` | 表示名の元になるログイン情報を取得するフック                                  |
| `useViewOnlyDevice.ts` | 狭い画面と、閲覧のみにする端末 (スマートフォン) の判定                        |

## 関係図

実線の矢印は import の向き、点線の矢印はラベルに示した import 以外の関係です。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Components["components/collab"]
  Hook["useCollabSession.ts"]
  Session["session.ts"]
  Connection["connection.ts"]
  Ticket["ticket.ts"]
  Messages["messages.ts"]
  Gate["awarenessGate.ts"]
  Identity["identity.ts"]
  Presentation["presentation.ts"]
  Upload["imageUpload.ts"]
  Leave["leaveFlowState.ts"]
  ApiClient["lib/api・lib/storage"]
  Room["同時編集の部屋<br>（apps/api）"]

  Components --> Hook
  Components --> Presentation
  Components --> Upload
  Components --> Leave
  Hook --> Session
  Hook --> Presentation
  Session --> Connection
  Session --> Gate
  Session --> Ticket
  Session --> Identity
  Gate --> Identity
  Connection --> Messages
  Connection --> Ticket
  Ticket --> ApiClient
  Upload --> ApiClient
  Connection -.->|"WebSocket"| Room
  Ticket -.->|"HTTP（チケット）"| Room

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class Hook,Session,Connection,Ticket,Messages,Gate,Identity,Presentation,Upload,Leave own
  class Components,ApiClient,Room ext
```

## 担当する範囲

- 部屋との同期、再接続、終了理由の判定
- 参加者の表示と、状態の文言の決定
- 同時編集中の画像の追加

## 担当しない範囲

- 画面の部品と CodeMirror のエディタ: `components/collab`
- 部屋 (Durable Object)、本文の保存、参加の認可: `apps/api`
- メッセージの種別、close code、上限の定数: `packages/shared`
- 編集画面の更新の競合の統合: `lib/merge`

## 注意

- 参加者の名前と色は各自の申告で、信頼できる値ではありません。`y-codemirror.next` は色を `style` 属性へそのまま入れるため、表示に使う前に `sanitizeCollabUser` を通します
- 接続の終了理由 (`CollabCloseReason`) を増やすときは、`presentation.ts` の `describeConnection` と `describeBanner` にも足します。足さなくても型エラーにならず、既定の表示かバナーなしになります
- `closed` になった `CollabConnection` は再利用できません。チケットは接続のたびに取り直します
- `session.ts` は同時編集の参加を扱います。編集の権限を判定する `lib/session` とは別です
- テストは `__tests__/` にあります。部屋の代役は `src/test-utils/` にあります
