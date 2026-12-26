# ページが見つからない (404)

書き方と図の記号は [README.md](../README.md) にある。

## 概要

- **目的**: 開けない理由を分かる範囲で伝え、次の行動へ進ませる
- **最初に見せるもの**: ページが見つからないという状況の説明
- **主な操作**: URLを確かめる、トップページへ戻る
- **実装の入口**: `src/pages/404.astro`

存在しないURLのほか、文書やフォルダが見つからないか、公開されていない場合にも出す。開いたURLは変えず、アドレスバーで確かめ直せるようにする。

## 状態

| ID                    | 名前         | 条件                                         |
| :-------------------- | :----------- | :------------------------------------------- |
| `NotFound_StateShown` | 見つからない | ページ、文書、フォルダのどれかが見つからない |

状態が1つのため、移り変わりの図と出し分けは無い。文書の期限切れ、削除、非公開は区別できないため、理由を1つに決めて書かない。

## 共通部分

| ID              | 設計書                                   | この画面での役割                                     |
| :-------------- | :--------------------------------------- | :--------------------------------------------------- |
| `Shared_Header` | [page-frame.md](../shared/page-frame.md) | 弱いつながり。公開文書やマイ文書から探し直すのに使う |
| `Shared_Footer` | [page-frame.md](../shared/page-frame.md) | 独立                                                 |

## 状態: 見つからない

### 優先度

| 順位 | ID                 | 要素                                   | 見せる目的                     | 目立ち方        |
| :--- | :----------------- | :------------------------------------- | :----------------------------- | :-------------- |
| 1    | `NotFound_Message` | 見出しと、考えられる理由、確かめること | 状況と、次にできることを伝える | 強              |
| 2    | `NotFound_Home`    | 「トップページへ戻る」                 | 行き止まりにしない             | 強 (青いボタン) |
| 3    | `NotFound_Code`    | 404の数字                              | 問い合わせのときに伝えられる   | 中              |

### 全体の流れ

```mermaid
flowchart TD
  Start(["リンクを開く"])
  Shared_Header["共通: ヘッダー"]
  NotFound_Code["404の数字"]
  NotFound_Message["見出しと説明"]
  NotFound_Home["トップページへ戻る"]
  Address["ブラウザのアドレスバー"]
  Home["公開の画面<br>（/）"]
  subgraph Independent["独立（流れの中では見られない）"]
    Shared_Footer["共通: フッター"]
  end

  Start -->|"見出しの大きさに引かれる"| NotFound_Message
  Start -.->|"数字の枠から読み始める"| NotFound_Code
  NotFound_Code -->|"すぐ下を見る"| NotFound_Message
  NotFound_Message -->|"打ち間違いかもしれない: URLの確認に移る"| Address
  NotFound_Message -->|"URLは正しい: 諦めて、すぐ下を見る"| NotFound_Home
  NotFound_Message -.->|"一覧から探したい: 上端を見る"| Shared_Header
  NotFound_Home ==>|"押す"| Home

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  class NotFound_Message primary
  class Shared_Header,Shared_Footer shared
```

### 重要な領域

なし。説明とボタンが1つずつで、割り込むものが無い。

### 画面幅による違い

なし。どの幅でも中央の1列で、`NotFound_Code`、`NotFound_Message`、`NotFound_Home` の順に読む。Tabは `NotFound_Home` だけで止まる。

### 仮説

なし。短い画面で、外れても配置を変える流れが無い。

## 操作

| 操作                   | 受け付けない条件 | 結果             | 次に見せるもの | フォーカス     |
| :--------------------- | :--------------- | :--------------- | :------------- | :------------- |
| `NotFound_Home` を押す | -                | 公開の画面へ移る | 公開の画面     | 移動先の初期値 |

## 未対応

なし。幅320pxから1280pxの画面で確かめ、目指す形と違う点は無い。
