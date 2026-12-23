# collab

文書の同時編集を担います。文書ごとに 1 つの Durable Object (`CollabRoom`) が Yjs の同期を中継し、編集した本文を文書として保存します。部屋の数と稼働時間の制限、接続用のチケット、本文の貸出もここに置きます。

## ファイル

| ファイル             | 内容                                                                                                       |
| :------------------- | :--------------------------------------------------------------------------------------------------------- |
| `durable-object.ts`  | 部屋の Durable Object `CollabRoom` (WebSocket Hibernation、確定の alarm、貸出の延長と解除)                 |
| `room.ts`            | 部屋の中核 (接続の受け付け、状態の復元と保存、確定する内容の組み立て)。Durable Objects の API に依存しない |
| `sync.ts`            | Yjs の同期と awareness の中継、受信の上限と形式の検査                                                      |
| `sql-store.ts`       | 部屋の状態を Durable Objects の SQLite へ保存する                                                          |
| `collab-commit.ts`   | 確定した本文を D1 と R2 へ文書として保存する                                                               |
| `collab-lease.ts`    | 同時編集中の貸出 (`documents.collab_until`)                                                                |
| `collab-revoke.ts`   | 権限の変更や削除を部屋へ知らせて、接続を切る                                                               |
| `collab-ticket.ts`   | WebSocket の接続に使う短命のチケットの発行と検証                                                           |
| `collab-capacity.ts` | 同時に動く部屋の数の上限の判定                                                                             |
| `collab-usage.ts`    | 1 日 (UTC) の稼働時間の記録と上限の判定                                                                    |
| `limits.ts`          | 無操作と継続時間の上限で閉じる接続の判定                                                                   |
| `protocol.ts`        | API の Worker と部屋の間の取り決め (内部のヘッダー、通知のパス、切断の理由)                                |

## 関係図

ラベルの無い矢印は import の向き、ラベルのある矢印は実行時の呼び出しです。`src/index.ts` からの `CollabRoom` の export は省いています。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart TD
  route["routes/collab.ts"]
  writers["文書とフォルダを変える処理<br>（routes/、lib/）"]
  lib["lib/documents・lib/storage"]

  durable["durable-object.ts"]
  room["room.ts"]
  sync["sync.ts"]
  store["sql-store.ts"]
  commit["collab-commit.ts"]
  lease["collab-lease.ts"]
  usage["collab-usage.ts"]
  limits["limits.ts"]
  revoke["collab-revoke.ts"]
  ticket["collab-ticket.ts"]
  capacity["collab-capacity.ts"]
  protocol["protocol.ts"]

  route --> ticket
  route --> capacity
  route --> usage
  route --> lease
  route --> protocol
  route -->|"接続を転送"| durable
  writers --> revoke
  writers --> lease
  revoke --> protocol
  revoke -->|"内部の通知"| durable
  durable --> room
  durable --> store
  durable --> commit
  durable --> lease
  durable --> usage
  durable --> limits
  durable --> protocol
  room --> sync
  store --> room
  commit --> lib

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class durable,room,sync,store,commit,lease,usage,limits,revoke,ticket,capacity,protocol own
  class route,writers,lib ext
```

## 担当する範囲

- 部屋の中の同期、状態の保存、文書への確定
- 部屋を始める条件 (部屋の数、稼働時間) と、接続の上限
- 部屋の外からの本文の更新を止める貸出

## 担当しない範囲

- チケットの発行、WebSocket の接続、添付の登録を受ける HTTP の経路: [`routes/`](../routes/README.md) の `collab.ts`
- 編集の権限の認可: [`middlewares/`](../middlewares/README.md)
- クライアントと共有する定数 (上限値、Close Code、メッセージの種別): [`packages/shared`](../../../../packages/shared/README.md)
- エディタの画面: [`apps/web`](../../../web/README.md)

## 注意

- `CollabRoom` は `cloudflare:workers` の `DurableObject` を継承しません。継承すると、Node.js のテストが `src/index.ts` を読み込めなくなります
- 休止 (Hibernation) を妨げないように、定期のタイマーを持ちません。`y-protocols` の `Awareness` を使わず、`sync.ts` で中継しているのもこのためです
- 本文の R2 キーを変える更新を追加するときは、貸出を確かめ、書き込みの条件に `COLLAB_LEASE_FREE_SQL` を加えます。貸出中に本文が外から変わると、部屋は衝突と判定して未保存の編集を捨てます
- `collab_until` は文字列のまま比較するので、書き込みは `Date#toISOString` の書式に限ります
- `routes/` と `lib/` からは `room.ts`、`sync.ts`、`sql-store.ts` を読み込まず、取り決めは `protocol.ts` を参照します
- テストは `apps/api/tests/` の `collab-*.test.ts` にあります
