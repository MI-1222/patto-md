# ページを表示できない (500)

書き方と図の記号は [README.md](../README.md) にある。

## 概要

- **目的**: サーバー側の失敗で、利用者のURLの誤りではないと伝え、開き直させる
- **最初に見せるもの**: 表示できないという状況の説明
- **主な操作**: 時間をおいて再試行する
- **実装の入口**: `src/pages/500.astro`

文書やフォルダがあるかどうかを確かめられない取得の失敗でも出す。開いたURLは変えず、同じURLを開き直せるようにする。失敗の詳しい内容は見せない。

## 状態

| ID                       | 名前         | 条件                                           |
| :----------------------- | :----------- | :--------------------------------------------- |
| `ServerError_StateShown` | 表示できない | 描画の途中の失敗か、文書やフォルダの取得の失敗 |

状態が1つのため、移り変わりの図と出し分けは無い。文書が無いと分かっている場合は、[not-found.md](not-found.md) の画面を出す。

## 共通部分

| ID              | 設計書                                   | この画面での役割                                     |
| :-------------- | :--------------------------------------- | :--------------------------------------------------- |
| `Shared_Header` | [page-frame.md](../shared/page-frame.md) | 弱いつながり。ほかの画面が使えるかを確かめるのに使う |
| `Shared_Footer` | [page-frame.md](../shared/page-frame.md) | 弱いつながり。何度も失敗する人が、問い合わせを探す   |

## 状態: 表示できない

### 優先度

| 順位 | ID                    | 要素                           | 見せる目的                           | 目立ち方        |
| :--- | :-------------------- | :----------------------------- | :----------------------------------- | :-------------- |
| 1    | `ServerError_Message` | 見出しと、理由、次にできること | 待てば開ける可能性があると伝える     | 強              |
| 2    | `ServerError_Retry`   | 「再試行」 (同じURLを開き直す) | 説明で勧める操作を、その場で行わせる | - (未対応)      |
| 3    | `ServerError_Home`    | 「トップページへ戻る」         | 諦める人を行き止まりにしない         | 強 (青いボタン) |
| 4    | `ServerError_Code`    | 500の数字                      | 問い合わせのときに伝えられる         | 中              |

### 全体の流れ

```mermaid
flowchart TD
  Start(["リンクを開く"])
  Shared_Header["共通: ヘッダー"]
  ServerError_Code["500の数字"]
  ServerError_Message["見出しと説明"]
  ServerError_Retry["再試行"]
  ServerError_Home["トップページへ戻る"]
  Page["開こうとしたページ"]
  Home["公開の画面<br>（/）"]
  Shared_Footer["共通: フッター"]

  Start -->|"見出しの大きさに引かれる"| ServerError_Message
  Start -.->|"数字の枠から読み始める"| ServerError_Code
  ServerError_Code -->|"すぐ下を見る"| ServerError_Message
  ServerError_Message -->|"開き直せばよいと分かり、すぐ下を見る"| ServerError_Retry
  ServerError_Message -.->|"ほかの画面は使えるか知りたい: 上端を見る"| Shared_Header
  ServerError_Retry ==>|"押す"| Page
  ServerError_Retry -->|"何度も失敗する: 戻る操作に移る"| ServerError_Home
  ServerError_Home ==>|"押す"| Home
  ServerError_Home -.->|"問い合わせたい: 下へ読み進める"| Shared_Footer

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  class ServerError_Message primary
  class Shared_Header,Shared_Footer shared
```

### 重要な領域

なし。説明と次の行動だけで、割り込むものが無い。

### 画面幅による違い

なし。どの幅でも中央の1列で、`ServerError_Code`、`ServerError_Message`、`ServerError_Retry`、`ServerError_Home` の順に読む。Tabは最後の2つで止まる。

### 仮説

なし。短い画面で、外れても配置を変える流れが無い。

## 操作

| 操作                                                          | 受け付けない条件 | 結果                   | 次に見せるもの        | フォーカス     |
| :------------------------------------------------------------ | :--------------- | :--------------------- | :-------------------- | :------------- |
| `ServerError_Retry` を押すか、ブラウザで再読み込みする (成功) | -                | 同じURLのページを出す  | 開こうとしたページ    | 移動先の初期値 |
| 同上 (失敗)                                                   | -                | この画面をもう一度出す | `ServerError_Message` | 移動先の初期値 |
| `ServerError_Home` を押す                                     | -                | 公開の画面へ移る       | 公開の画面            | 移動先の初期値 |

## 未対応

幅320pxから1280pxの画面で、`/500` を直接開いて確かめた。

| 対象     | 目指す形                                                        | 今の実装                                                                       |
| :------- | :-------------------------------------------------------------- | :----------------------------------------------------------------------------- |
| 次の行動 | `ServerError_Retry` を主要、`ServerError_Home` を副ボタンにする | 説明では開き直すよう勧めるが、押せるのは主要ボタンの「トップページへ戻る」だけ |
| 色と角丸 | `DESIGN.md` の役割の名前を使う                                  | 数字の枠、見出し、説明に標準の色が残っている                                   |
