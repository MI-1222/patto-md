# アプリの接続の許可 (`/oauth/authorize`)

書き方と図の記号は [README.md](../README.md) にある。

## 概要

- **目的**: AIのアプリに文書の操作を任せてよいかを、内容を読んだうえで決めさせる
- **最初に見せるもの**: どのアプリが、何を求めているか
- **主な操作**: 許可するか、拒否する
- **実装の入口**: `src/pages/oauth/authorize.astro`、`src/components/mcpConsent/McpConsentContainer.tsx`

接続元のアプリが、要求の内容をURLに付けて開く画面である。開いただけでは何も許可せず、接続元へも戻さない。

## 状態

| ID                       | 名前       | 条件                                                       |
| :----------------------- | :--------- | :--------------------------------------------------------- |
| `Authorize_StateLogin`   | 未ログイン | ログインしていないか、途中でログインが切れる               |
| `Authorize_StateConsent` | 許可の確認 | 要求が正しく、クライアントを発行した本人がログインしている |
| `Authorize_StateBlocked` | 進めない   | 要求、アカウント、通信のどれかに問題がある                 |

確認中は、見出しと「読み込み中です。」だけを出す。送信中 (`Authorize_Sending`) は配置が変わらないため、許可の確認に含める。

```mermaid
flowchart LR
  Client["接続元のアプリ"]
  Authorize_StateLogin["未ログイン"]
  Authorize_StateConsent["許可の確認"]
  Authorize_Sending["送信中<br>（許可の確認の配置のまま）"]
  Authorize_StateBlocked["進めない"]
  Home["公開の画面<br>（/）"]

  Client ==>|"接続を始める"| Authorize_StateLogin
  Client ==>|"接続を始める（ログイン済み）"| Authorize_StateConsent
  Client ==>|"接続を始める（問題がある）"| Authorize_StateBlocked
  Authorize_StateLogin ==>|"ログインに成功"| Authorize_StateConsent
  Authorize_StateLogin ==>|"ログインの中止、失敗<br>（要求の内容は残らない）"| Home
  Authorize_StateConsent ==>|"許可する、拒否する"| Authorize_Sending
  Authorize_Sending ==>|"自動: 成功"| Client
  Authorize_Sending ==>|"自動: 失敗（選択は残る）"| Authorize_StateConsent
  Authorize_Sending ==>|"自動: ログインが切れている"| Authorize_StateLogin
  Authorize_StateBlocked ==>|"別のアカウント: ログアウト"| Authorize_StateLogin
  Authorize_StateBlocked ==>|"通信の失敗: 再試行"| Authorize_StateConsent
```

### 出し分け

「進めない」では、理由ごとに次の行動を1つだけ出す。

| 条件                                       | 出すもの                       | 次の行動                                 |
| :----------------------------------------- | :----------------------------- | :--------------------------------------- |
| クライアントか戻り先が、登録した内容と違う | 理由と、確かめる値             | 「設定の画面を開く」。接続元へは戻さない |
| 要求のほかの値に誤りがある                 | 理由                           | 「接続元に戻る」。誤りを接続元へ伝える   |
| 別のアカウントで発行したクライアント       | 理由と、ログイン中のアカウント | 「ログアウト」。続けてログインを選ばせる |
| 通信やサーバーの失敗                       | 理由                           | 「再試行」                               |

戻り先を確かめられない要求では、戻り先を画面に出さず、リンクにもしない。偽の接続先へ送らないためである。

## 共通部分

| ID              | 設計書                                   | この画面での役割                                     |
| :-------------- | :--------------------------------------- | :--------------------------------------------------- |
| `Shared_Header` | [page-frame.md](../shared/page-frame.md) | 弱いつながり。patto-mdの画面であることを確かめさせる |
| `Shared_Footer` | [page-frame.md](../shared/page-frame.md) | 独立                                                 |

## 状態: 未ログイン

### 優先度

| 順位 | ID                | 要素                                | 見せる目的                                 | 目立ち方 |
| :--- | :---------------- | :---------------------------------- | :----------------------------------------- | :------- |
| 1    | `Authorize_Title` | 接続にはログインが要るという見出し  | 状況を伝える                               | 強       |
| 2    | `Authorize_Login` | 使うアカウントの説明と、2つのボタン | クライアントを発行したアカウントを選ばせる | 中       |

### 全体の流れ

```mermaid
flowchart TD
  Start(["画面を開く"])
  Shared_Header["共通: ヘッダー"]
  Authorize_Title["ログインが要るという見出し"]
  Authorize_Login["説明とログインのボタン"]
  Provider["GitHubかDiscordの画面"]
  subgraph Independent["独立（流れの中では見られない）"]
    Shared_Footer["共通: フッター"]
  end

  Start -->|"見出しから読み始める"| Authorize_Title
  Start -.->|"どのサイトか確かめたい: 上端を見る"| Shared_Header
  Authorize_Title -->|"どのアカウントか迷い、すぐ下を見る"| Authorize_Login
  Authorize_Login ==>|"発行したアカウントのボタンを押す"| Provider

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  class Authorize_Title primary
  class Shared_Header,Shared_Footer shared
```

### 重要な領域

なし。案内は1つで、割り込むものが無い。成功すると同じ要求に戻ることは、説明の文で伝える。

### 画面幅による違い

なし。どの幅でも1列で、`Authorize_Title`、`Authorize_Login` の順に読み、Tabもボタンの並びの順に止まる。

### 仮説

なし。見出しとボタンだけの短い画面で、外れても配置を変える流れが無い。

## 状態: 許可の確認

### 優先度

| 順位 | ID                    | 要素                                         | 見せる目的                               | 目立ち方                    |
| :--- | :-------------------- | :------------------------------------------- | :--------------------------------------- | :-------------------------- |
| 1    | `Authorize_Title`     | アプリの名前と、許可を求める文               | 誰が何を求めているかを、最初に分からせる | 強                          |
| 2    | `Authorize_Scopes`    | 許可する操作の選択。操作ごとに及ぶ範囲を書く | 渡す権限を読ませ、要らないものを外させる | 中 (青いチェックと赤い文字) |
| 3    | `Authorize_Target`    | ログイン中のアカウントと、戻り先のホスト名   | 誰の文書を、どこへ渡すかを確かめさせる   | 弱                          |
| 4    | `Authorize_Aftermath` | 許可した後の動きと、取り消し方               | 後から取り消せると伝え、判断を助ける     | 弱                          |
| 5    | `Authorize_Decision`  | 「拒否する」と「許可する」                   | 読み終えた人に決めさせる                 | 強 (青い「許可する」)       |

`Authorize_Decision` は主な操作だが、内容より先に押させないため、見せる順は最後にする。

### 全体の流れ

```mermaid
flowchart TD
  Start(["画面を開く"])
  Shared_Header["共通: ヘッダー"]
  Authorize_Title["アプリの名前と許可を求める文"]
  Authorize_Scopes["許可する操作の選択"]
  Authorize_Target["アカウントと戻り先"]
  Authorize_Aftermath["許可した後と取り消し方"]
  Authorize_Decision["拒否すると許可する"]
  Client["接続元のアプリ"]
  subgraph Independent["独立（流れの中では見られない）"]
    Shared_Footer["共通: フッター"]
  end

  Start -->|"見出しから読み始める"| Authorize_Title
  Start -->|"急いでいる: 「許可する」の青い色に引かれる"| Authorize_Decision
  Start -.->|"どのサイトか確かめたい: 上端を見る"| Shared_Header
  Authorize_Title -->|"何を渡すのか知りたくて、すぐ下を見る"| Authorize_Scopes
  Authorize_Scopes -->|"選び終え、下へ読み進める"| Authorize_Target
  Authorize_Target -->|"自分のアカウントと知っている戻り先: 下へ読み進める"| Authorize_Aftermath
  Authorize_Target -->|"戻り先に覚えが無い: 拒否に移る"| Authorize_Decision
  Authorize_Aftermath -->|"取り消せると分かり、すぐ下を見る"| Authorize_Decision
  Authorize_Decision -->|"何を許可するのか不安: 操作の一覧に戻る"| Authorize_Scopes
  Authorize_Decision ==>|"許可する、拒否する"| Client

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  class Authorize_Title primary
  class Shared_Header,Shared_Footer shared
```

### 重要な領域

#### 権限の選択と決定

```mermaid
flowchart TD
  Authorize_Scopes["許可する操作の選択"]
  Delete["文書の削除<br>（最初は外す）"]
  Reason["1つ以上選ぶという理由"]
  Authorize_Decision["拒否すると許可する"]
  Authorize_Sending["送信中"]
  Authorize_Error["失敗の理由"]
  Client["接続元のアプリ"]

  Authorize_Scopes -->|"削除も求められている: 赤い色に引かれる"| Delete
  Delete -->|"外れていると分かり、残りの選択に戻る"| Authorize_Scopes
  Authorize_Scopes ==>|"すべて外す"| Reason
  Reason -->|"「許可する」を押せない: 理由を読み、選択に戻る"| Authorize_Scopes
  Authorize_Scopes -->|"選び終え、決める操作に移る"| Authorize_Decision
  Authorize_Decision ==>|"押す"| Authorize_Sending
  Authorize_Sending ==>|"自動: 成功"| Client
  Authorize_Sending ==>|"自動: 失敗"| Authorize_Error
  Authorize_Error -->|"理由を読み、すぐ下を見る"| Authorize_Decision

  classDef alert fill:#fdf1d3,stroke:#b7791f,color:#3b2a06
  class Reason,Authorize_Error alert
```

- 求められた操作だけを並べ、削除以外は選んだ状態で出す。削除だけを求められた場合は、選ぶまで許可できない
- 他の利用者の文書に及ぶことと、元に戻せないことは、操作ごとの説明に書く。別の画面や開閉する欄に隠さない
- チェックボックスの上のEnterでは送信しない。許可は、ボタンを押した場合だけ受け付ける
- 1つも選んでいない場合も、拒否はできる
- 失敗の理由 (`Authorize_Error`) は、ボタンのすぐ上に出す

### 画面幅による違い

どの幅でも1列で、並びは変えない。読む順とTabの順は、`Authorize_Title`、`Authorize_Scopes`、`Authorize_Target`、`Authorize_Aftermath`、`Authorize_Decision` で、Tabは選択とボタンだけで止まる。「拒否する」を「許可する」の前に置く。

| ID                 | 640px以上              | 640px未満            | 視線と操作の変化                           |
| :----------------- | :--------------------- | :------------------- | :----------------------------------------- |
| `Authorize_Target` | 項目名と値を横に並べる | 項目名の下に値を置く | 戻り先のホスト名が途中で折り返しにくくなる |

ボタンは画面に固定しない。固定すると、権限を読む前に押せるためである。

### 仮説

| 流れ                                      | 種類 | 仮説                                       | もとにした傾向 | 外れると見直すもの             |
| :---------------------------------------- | :--- | :----------------------------------------- | :------------- | :----------------------------- |
| `Start` → `Authorize_Decision`            | 予想 | 急ぐ人は、権限を読まずに「許可する」を見る | 色             | ボタンの強さ、権限の説明の長さ |
| `Authorize_Title` → `Authorize_Scopes`    | 狙い | 見出しの問いの答えを、すぐ下の操作で探す   | 近さ           | 見出しの文、権限の名前         |
| `Authorize_Target` → `Authorize_Decision` | 狙い | 覚えの無い戻り先に気付き、拒否する         | 次の作業       | 戻り先の強さと位置             |

## 状態: 進めない

### 優先度

| 順位 | ID                | 要素                                         | 見せる目的                   | 目立ち方    |
| :--- | :---------------- | :------------------------------------------- | :--------------------------- | :---------- |
| 1    | `Authorize_Title` | 何ができないかの見出し                       | 許可されていないことを伝える | 強          |
| 2    | `Authorize_Alert` | 理由                                         | 直すところを分からせる       | 強 (赤い面) |
| 3    | `Authorize_Next`  | 確かめることと、ボタン1つ (「出し分け」の表) | 次の行動を1つに絞る          | 中          |

### 全体の流れ

```mermaid
flowchart TD
  Start(["要求の確認に失敗する"])
  Shared_Header["共通: ヘッダー"]
  Authorize_Title["何ができないかの見出し"]
  Authorize_Alert["理由"]
  Authorize_Next["確かめることとボタン"]
  Settings["設定の画面"]
  Client["接続元のアプリ"]
  Authorize_StateLogin["状態: 未ログイン"]
  Reload["要求の確認"]
  subgraph Independent["独立（流れの中では見られない）"]
    Shared_Footer["共通: フッター"]
  end

  Start -->|"見出しから読み始める"| Authorize_Title
  Start -->|"理由の赤い色に引かれる"| Authorize_Alert
  Start -.->|"どのサイトか確かめたい: 上端を見る"| Shared_Header
  Authorize_Title -->|"すぐ下を見る"| Authorize_Alert
  Authorize_Alert -->|"直し方を知りたくて、すぐ下を見る"| Authorize_Next
  Authorize_Next ==>|"クライアントか戻り先の誤り:<br>設定の画面を開く"| Settings
  Authorize_Next ==>|"ほかの値の誤り: 接続元に戻る"| Client
  Authorize_Next ==>|"別のアカウント: ログアウト"| Authorize_StateLogin
  Authorize_Next ==>|"通信の失敗: 再試行"| Reload

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  classDef alert fill:#fdf1d3,stroke:#b7791f,color:#3b2a06
  class Authorize_Title primary
  class Shared_Header,Shared_Footer shared
  class Authorize_Alert alert
```

### 重要な領域

なし。理由とボタンが1つずつで、割り込むものが無い。ログアウトに失敗した場合は、理由をボタンの上に足す。

### 画面幅による違い

なし。どの幅でも1列で、`Authorize_Title`、`Authorize_Alert`、`Authorize_Next` の順に読む。

### 仮説

なし。次の行動が1つで、外れても配置を変える流れが無い。

## 操作

| 操作                                                    | 受け付けない条件                         | 結果                                                                 | 次に見せるもの     | フォーカス     |
| :------------------------------------------------------ | :--------------------------------------- | :------------------------------------------------------------------- | :----------------- | :------------- |
| `Authorize_Login` のボタンを押す                        | -                                        | サービスの画面へ移り、成功すると同じ要求に戻る                       | `Authorize_Title`  | 移動先の初期値 |
| `Authorize_Scopes` を切り替える (押す、Space)           | 送信中                                   | 許可する操作が変わる。0件なら「許可する」を止める                    | 選択の欄           | 選択の欄       |
| 「許可する」を押す (成功)                               | 0件、送信中。0件の理由はボタンの上に出す | 選んだ操作だけを許可して接続元へ移る。「戻る」でこの画面には戻らない | 接続元の画面       | 移動先の初期値 |
| 「拒否する」を押す (成功)                               | 送信中                                   | 何も許可せず、拒否を伝えて接続元へ移る                               | 接続元の画面       | 移動先の初期値 |
| どちらかを押す (失敗)                                   | 同上                                     | 理由を出し、選択を残す。接続元へは移らない                           | `Authorize_Error`  | 失敗の理由     |
| どちらかを押す (ログインが切れているか、別のアカウント) | 同上                                     | 状態が変わり、選択は消える                                           | `Authorize_Title`  | 見出し         |
| `Authorize_Next` の「ログアウト」「再試行」を押す       | 送信中                                   | 要求を確かめ直す。ログアウトの失敗では、理由を足す                   | `Authorize_Title`  | 見出し         |
| `Authorize_Next` の「接続元に戻る」を押す               | -                                        | 誤りを伝えて接続元へ移る                                             | 接続元の画面       | 移動先の初期値 |
| `Authorize_Next` の「設定の画面を開く」を押す           | -                                        | [settings.md](settings.md) の画面へ移る                              | クライアントの一覧 | 移動先の初期値 |

## 未対応

幅320pxから1280pxの画面で確かめた。接続元への移動は手前で止め、送信と通信の失敗は代用した。

| 対象                        | 目指す形                                                 | 今の実装                                                                               |
| :-------------------------- | :------------------------------------------------------- | :------------------------------------------------------------------------------------- |
| 操作の後のフォーカス        | 「操作」の表のとおり                                     | 許可と拒否の送信中と失敗、ログイン切れ、再試行の後に、フォーカスがどの要素にも残らない |
| `Authorize_Decision` の強さ | 権限と戻り先を読む前に、「許可する」だけへ視線を集めない | 「許可する」の青い面が見出しの次に目立ち、権限の説明と戻り先は12pxの弱い文字である     |
| `Authorize_Target` の強さ   | 渡す相手とアカウントを、許可した後の説明より強く見せる   | 前後の説明と同じ大きさで、見落としやすい                                               |
| 送信中の表示                | 送信していることを文で示す                               | ボタンと選択の色が薄くなるだけで、文が変わらない                                       |
| 設定の画面への移動          | クライアントの一覧を最初に見せる                         | 設定の画面の先頭が出る。一覧は下のほうにあり、探すことになる                           |
