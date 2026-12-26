# 同時編集 (`/p/:id/collab`)

書き方と図の記号は [README.md](../README.md) にある。

## 概要

- **目的**: 1つの文書の本文とタイトルを、複数人で同時に直す
- **最初に見せるもの**: 始める前は条件の説明、始めた後は本文の入力欄
- **主な操作**: 本文を書く。保存は自動で行い、「保存」ですぐに保存できる
- **実装の入口**: `src/pages/p/[id]/collab.astro`、`src/components/collab/CollabContainer.tsx`

## 状態

| ID                   | 名前     | 条件                                                 |
| :------------------- | :------- | :--------------------------------------------------- |
| `Collab_StateEntry`  | 始める前 | まだ参加していない。権限が無い場合を含む             |
| `Collab_StateActive` | 編集中   | 参加している。接続中と、自動での再接続の間を含む     |
| `Collab_StateClosed` | 切断     | 自動では再接続しない理由で切れたか、始められなかった |

```mermaid
flowchart LR
  Collab_StateEntry["始める前"]
  Collab_StateActive["編集中"]
  Collab_StateClosed["切断"]
  EditPage["編集の画面<br>（/p/:id/edit）"]
  Viewer["閲覧ページ<br>（/p/:id）"]

  Collab_StateEntry ==>|"権限が無い: 「編集画面を開く」"| EditPage
  EditPage ==>|"トークンを入れ、開き直す"| Collab_StateEntry
  Collab_StateEntry ==>|"同時編集を始める"| Collab_StateActive
  Collab_StateEntry ==>|"戻る"| Viewer
  Collab_StateActive ==>|"自動: 上限、放置、権限の変更など"| Collab_StateClosed
  Collab_StateClosed ==>|"再接続する"| Collab_StateActive
  Collab_StateClosed ==>|"「編集画面を開く」"| EditPage
  Collab_StateActive ==>|"退出する、同時編集を終える"| Viewer
```

### 出し分け

| 条件                             | 出すもの                                                                   | 編集                           |
| :------------------------------- | :------------------------------------------------------------------------- | :----------------------------- |
| 権限が無い                       | 条件の代わりに、`Collab_Denied` (必要なトークンの説明と「編集画面を開く」) | 始めさせない                   |
| 権限の確認に失敗                 | 条件の代わりに、`Collab_Denied` (失敗の理由と「再試行」)                   | 確認できるまで始めさせない     |
| ログインしている                 | 始める前に、ほかの人に見える名前と、設定で変えるリンク                     | 止めない                       |
| 未ログイン                       | 始める前に、ほかの人に見せる名前の入力欄                                   | 名前を決めるまで始めない       |
| 履歴の保存が有効、無効、不明     | 版が残る条件か、残らないことの説明                                         | 止めない                       |
| スマートフォン                   | 閲覧のみと示す文と案内。画像の欄とボット検証は出さない                     | 止める                         |
| 編集できる人数の上限に達している | 編集中の `Collab_Notice` に、閲覧のみと示す案内と「再接続する」            | 空きが出て再接続するまで止める |
| 自分のほかに参加者がいる         | 「退出する」。自分だけなら「同時編集を終える」                             | 止めない                       |

## 共通部分

| ID                | 設計書                                   | この画面での役割                                                        |
| :---------------- | :--------------------------------------- | :---------------------------------------------------------------------- |
| `Shared_Header`   | [page-frame.md](../shared/page-frame.md) | 弱いつながり。編集中は、768px未満の切り替えのタブをこの下に固定する     |
| `Shared_Footer`   | [page-frame.md](../shared/page-frame.md) | 独立。編集の流れでは見ない                                              |
| `Shared_BotCheck` | [bot-check.md](../shared/bot-check.md)   | 編集中の、画像の挿入だけに使う。本文の編集と保存は止めない              |
| `Shared_Modal`    | [modal.md](../shared/modal.md)           | 招待 (`Collab_InviteModal`) と、退出の確認 (`Collab_LeaveModal`) に使う |

## 状態: 始める前

### 優先度

| 順位 | ID             | 要素                                         | 見せる目的                         | 目立ち方 |
| :--- | :------------- | :------------------------------------------- | :--------------------------------- | :------- |
| 1    | `Collab_Start` | 「同時編集を始める」(閲覧のみなら、その旨)   | 条件に納得したら、すぐに始めさせる | 強 (青)  |
| 2    | `Collab_Terms` | 自動の保存、版、CLIやMCPの更新、終え方の説明 | 始めると変わることを、先に知らせる | 中       |
| 3    | `Collab_Name`  | ほかの人に見せる名前                         | 見せたくない名前が出るのを防ぐ     | 中       |
| 4    | `Collab_Back`  | 「文書のページへ戻る」と「戻る」             | 始めずに戻す                       | 弱       |

### 全体の流れ

```mermaid
flowchart TD
  Start(["同時編集の画面を開く"])
  Shared_Header["共通: ヘッダー"]
  Collab_Terms["見出しと条件の説明"]
  Collab_Name["ほかの人に見せる名前"]
  Collab_Start["同時編集を始める"]
  Collab_Back["戻る"]
  Collab_Denied["参加できない理由と次の行動"]
  EditPage["編集の画面"]
  Collab_StateActive["状態: 編集中"]
  Settings["設定<br>（/my）"]
  Viewer["閲覧ページ"]
  subgraph Independent["独立（流れの中では見られない）"]
    Shared_Footer["共通: フッター"]
  end

  Start -->|"初めて: 見出しから読み始める"| Collab_Terms
  Start -->|"使い慣れている: 青いボタンの色に引かれる"| Collab_Start
  Start -.->|"別の画面が目的: 上端を見る"| Shared_Header
  Start -->|"権限が無い: 条件の代わりに出る<br>見出しから読み始める"| Collab_Denied
  Collab_Denied ==>|"「編集画面を開く」（トークンを入れ、開き直す）"| EditPage
  Collab_Denied ==>|"確認に失敗: 「再試行」（成功）"| Collab_Terms
  Collab_Terms -->|"条件に納得し、すぐ下を見る"| Collab_Name
  Collab_Terms -.->|"版を残したいと気付く: 文書のページに戻る"| Collab_Back
  Collab_Name -->|"名前に納得し、すぐ下を見る"| Collab_Start
  Collab_Start ==>|"名前が空か長すぎる: 理由を出す"| Collab_Name
  Collab_Name ==>|"別の名前にしたい: 「表示名を変更する」"| Settings
  Collab_Start ==>|"押す、名前の欄でEnter"| Collab_StateActive
  Collab_Back ==>|"押す"| Viewer

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  classDef alert fill:#fdf1d3,stroke:#b7791f,color:#3b2a06
  class Collab_Start primary
  class Shared_Header,Shared_Footer shared
  class Collab_Denied alert
```

### 重要な領域

- 説明 (`Collab_Terms`) は、始めた後に取り消しにくいことだけを書く。履歴の保存が無効な文書では、始める前にしか版を残す準備ができないことを伝える
- ゲストの名前は端末に保存し、次は入力済みにする

### 画面幅による違い

配置は変わらない。どの幅でも1列で、`Collab_Back` のリンク、`Collab_Terms`、`Collab_Name`、`Collab_Start`、`Collab_Back` のボタンの順に読み、Tabも同じ順に止まる。スマートフォンでは、名前の前に閲覧のみと示す。

### 仮説

| 流れ                     | 種類 | 仮説                                           | もとにした傾向 | 外れると見直すもの |
| :----------------------- | :--- | :--------------------------------------------- | :------------- | :----------------- |
| `Start` → `Collab_Start` | 予想 | 説明を読まずに始め、版が残らないことを見落とす | 色             | 説明の量と順番     |

## 状態: 編集中

### 優先度

| 順位 | ID                | 要素                                                        | 見せる目的                                 | 目立ち方              |
| :--- | :---------------- | :---------------------------------------------------------- | :----------------------------------------- | :-------------------- |
| 1    | `Collab_Body`     | 本文の入力欄。ほかの人のカーソルと名前                      | すぐに書かせ、ほかの人の場所を示す         | 強 (面積)             |
| 2    | `Collab_Status`   | 接続の状態と人数、保存の状態                                | 書いたものが届き、残っていると分からせる   | 中 (小さい色付きの枠) |
| 3    | `Collab_Notice`   | 閲覧のみの理由、保存できない理由と直し方 (該当する場合だけ) | 書けない、残らない理由を見落とさせない     | 強 (青か赤の面)       |
| 4    | `Collab_Save`     | 「保存」                                                    | 今すぐ残したい人に、自動の保存を待たせない | 弱                    |
| 5    | `Collab_Preview`  | プレビューと、表示の切り替え                                | 見た目を確かめさせる                       | 中                    |
| 6    | `Collab_Leave`    | 「退出する」か「同時編集を終える」、「文書のページへ戻る」  | 稼働時間の枠を使い続けないよう、終えさせる | 弱                    |
| 7    | `Collab_Invite`   | 「招待」                                                    | ほかの人を呼ばせる                         | 弱                    |
| 8    | `Collab_People`   | 参加者の印と一覧、この文書の決まり                          | 誰がいるかを確かめさせる                   | 中 (参加者の色)       |
| 9    | `Collab_Title`    | タイトルの入力欄                                            | どの文書かを示し、直せるようにする         | 中                    |
| 10   | `Collab_Images`   | 画像の入れ方、進み具合、失敗の理由                          | 貼り付けかドロップで入ると知らせる         | 弱。失敗は強 (赤の面) |
| 11   | `Shared_BotCheck` | ボット検証                                                  | 画像の挿入に操作が要る場合だけ気付かせる   | 強 (出ている間)       |

#### 避けられない目立ち

| ID                | 変えられない理由                          | 目立つとき         | 視線への影響                                                    | 受け止め方                                                                       |
| :---------------- | :---------------------------------------- | :----------------- | :-------------------------------------------------------------- | :------------------------------------------------------------------------------- |
| `Shared_BotCheck` | Turnstileの部品で、色とロゴを変えられない | 操作が要る場合だけ | 本文より先に見られ、「成功しました!」を保存の成功と取り違えうる | 操作が要らない人には出さない。画像の説明のすぐ下に置き、画像のためだと分からせる |

### 全体の流れ

#### 1024px以上 (3列)

```mermaid
flowchart TD
  Start(["同時編集を始める"])
  Shared_Header["共通: ヘッダー"]
  Collab_Status["接続と保存の状態"]
  Collab_Notice["閲覧のみ、保存できない理由"]
  Collab_Save["保存"]
  Collab_Invite["招待"]
  Collab_Leave["退出、文書のページへ戻る"]
  Collab_People["参加者"]
  Collab_Images["画像の入れ方と失敗"]
  Shared_BotCheck["共通: ボット検証"]
  Collab_Body["本文の入力欄"]
  Collab_Preview["プレビュー"]
  Viewer["閲覧ページ"]
  subgraph Independent["独立（流れの中では見られない）"]
    Shared_Footer["共通: フッター"]
  end

  Start -->|"書く場所を探し、欄の大きさに引かれる"| Collab_Body
  Start -.->|"別の画面が目的: 上端を見る"| Shared_Header
  Collab_Body -->|"残ったか不安: 右上の印の色に引かれる"| Collab_Status
  Collab_Status -->|"残っていると分かり、書く作業に戻る"| Collab_Body
  Collab_Status -->|"待たずに残したい: すぐ下を見る"| Collab_Save
  Collab_Save ==>|"保存（状態の印で結果を示す）"| Collab_Status
  Collab_Body -->|"書けない、保存できない:<br>上の案内の色に引かれる"| Collab_Notice
  Collab_Notice -->|"理由と直し方が分かり、書く作業に戻る"| Collab_Body
  Collab_Body -->|"見た目が不安: 右の列に移る"| Collab_Preview
  Collab_Preview -->|"直したい所が分かり、書く作業に戻る"| Collab_Body
  Collab_Body -.->|"誰のカーソルか知りたい: 左の列に移る"| Collab_People
  Collab_People -.->|"呼びたい人がいない: 右上のボタンに移る"| Collab_Invite
  Collab_Body ==>|"画像を貼るかドロップ（失敗）"| Collab_Images
  Collab_Images -->|"検証の操作が要る: すぐ下を見る"| Shared_BotCheck
  Shared_BotCheck -->|"操作を終え、貼り直しに本文に戻る"| Collab_Body
  Collab_Body -->|"書き終え、右上の端のボタンに移る"| Collab_Leave
  Collab_Leave ==>|"確認し、残してから離れる"| Viewer

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  classDef alert fill:#fdf1d3,stroke:#b7791f,color:#3b2a06
  classDef loud stroke:#c2410c,stroke-width:3px
  class Collab_Body primary
  class Shared_Header,Shared_BotCheck,Shared_Footer shared
  class Shared_BotCheck loud
  class Collab_Notice alert
```

#### 768px以上1024px未満 (2列)

本文とプレビューを並べ、参加者と画像の欄を下に回す。変わる流れだけを描く。ほかは3列と同じである。

```mermaid
flowchart TD
  Collab_Body["本文の入力欄"]
  Collab_People["参加者"]
  Collab_Images["画像の入れ方と失敗"]

  Collab_Body -.->|"誰のカーソルか知りたい: 下へ読み進める"| Collab_People
  Collab_Body ==>|"画像を貼るかドロップ（失敗）:<br>失敗の理由が見える位置へ動かす"| Collab_Images
  Collab_Images -->|"理由を読み、上の本文に戻る"| Collab_Body

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  class Collab_Body primary
```

#### 768px未満 (1列)

`Collab_Tabs` で、本文、プレビュー、参加者の1つだけを出す。スマートフォンでは閲覧のみになる。幅を狭めたPCでは編集でき、画像の失敗と検証は参加者のタブに出る。

```mermaid
flowchart TD
  Start(["参加する"])
  Shared_Header["共通: ヘッダー"]
  Collab_Status["接続と保存の状態"]
  Collab_Leave["退出、文書のページへ戻る"]
  Collab_Notice["閲覧のみ、保存できない理由"]
  Collab_Tabs["本文、プレビュー、参加者の切り替え"]
  Collab_Body["本文"]
  Collab_Preview["プレビュー"]
  Collab_People["参加者"]
  Collab_Images["画像の入れ方と失敗"]
  Shared_BotCheck["共通: ボット検証"]
  Viewer["閲覧ページ"]
  subgraph Independent["独立（流れの中では見られない）"]
    Shared_Footer["共通: フッター"]
  end

  Start -->|"閲覧のみ: 案内の色に引かれる"| Collab_Notice
  Start -->|"編集できる: 欄の大きさに引かれる"| Collab_Body
  Start -.->|"別の画面が目的: 上端を見る"| Shared_Header
  Collab_Notice -->|"書けないと分かり、すぐ下を見る"| Collab_Tabs
  Collab_Body -->|"見た目が不安: 上に固定されたタブに移る"| Collab_Tabs
  Collab_Tabs ==>|"「プレビュー」"| Collab_Preview
  Collab_Tabs ==>|"「編集」"| Collab_Body
  Collab_Tabs ==>|"「参加者」"| Collab_People
  Collab_Preview -.->|"残っているか気になり、上端を見る"| Collab_Status
  Collab_Body ==>|"画像を貼る（失敗）:<br>参加者のタブを開き、理由を出す"| Collab_Images
  Collab_Images -->|"検証の操作が要る: すぐ下を見る"| Shared_BotCheck
  Collab_Images -->|"理由を読み、上のタブに戻る"| Collab_Tabs
  Collab_Status -->|"読み終え、下のボタンに移る"| Collab_Leave
  Collab_Leave ==>|"確認し、離れる"| Viewer

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  classDef alert fill:#fdf1d3,stroke:#b7791f,color:#3b2a06
  classDef loud stroke:#c2410c,stroke-width:3px
  class Collab_Body primary
  class Shared_Header,Shared_BotCheck,Shared_Footer shared
  class Shared_BotCheck loud
  class Collab_Notice alert
```

### 重要な領域

#### 接続と保存の状態 (`Collab_Status`)

接続と保存は別の印で示す。色だけに頼らず、文でも状態を書く。

| 接続                                | 保存                                | 編集   | 見せるもの                                                 |
| :---------------------------------- | :---------------------------------- | :----- | :--------------------------------------------------------- |
| 接続中、同期中                      | 出さない                            | 止める | 進行中の印                                                 |
| 同期済みと人数                      | 保存済みと時刻、か、未保存の編集    | できる | 未保存なら、自動で保存するまでの目安                       |
| 同期済みと人数                      | 保存できない (容量、本文の長さなど) | できる | `Collab_Notice` に直し方。編集した内容は残っていると添える |
| 再接続中 (通信の切れ。自動でつなぐ) | 未保存の編集                        | 止める | 編集は残り、つながると同期すること                         |

#### 本文の入力欄 (`Collab_Body`)

- Tabキーは字下げに使わない。押すと次の要素へ、Shift+Tabで前の要素へ移る。そのため、入力欄から抜ける特別な操作は要らない
- 画像は、貼り付けかドロップで受け付ける。文字も一緒にコピーされている場合は、文字だけを貼る。送り終えてから、貼った位置に参照を入れる

#### 招待と退出のモーダル

図は退出の確認だけを描く。招待 (`Collab_InviteModal`) は、コピーして閉じるだけである。

```mermaid
flowchart TD
  Collab_Leave["退出、文書のページへ戻る"]
  Collab_LeaveModal["共通: モーダル<br>退出の確認"]
  Saving["保存を待つ<br>（操作を受け付けない）"]
  Failed["保存できない理由"]
  Collab_Body["本文の入力欄"]
  Viewer["閲覧ページ"]

  Collab_Leave ==>|"押す"| Collab_LeaveModal
  Collab_LeaveModal ==>|"キャンセル、Esc"| Collab_Leave
  Collab_LeaveModal ==>|"未保存の編集が無い: 続ける"| Viewer
  Collab_LeaveModal ==>|"未保存の編集がある: 保存して続ける"| Saving
  Saving ==>|"自動: 保存が済む、待ち時間が尽きる"| Viewer
  Saving ==>|"自動: 保存の失敗、接続の切れ"| Failed
  Failed -->|"もう一度試す: 続けるボタンに戻る"| Collab_LeaveModal
  Failed ==>|"キャンセルし、本文をコピーする"| Collab_Body

  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  classDef alert fill:#fdf1d3,stroke:#b7791f,color:#3b2a06
  class Collab_LeaveModal shared
  class Failed alert
```

- 招待は「リンクをコピー」を主にする。リンクは取り消せず、知る人は誰でも本文を編集できると、リンクより先に示す。この端末にトークンが無くリンクを作れない場合は、その理由だけを出す
- 最初のフォーカスは、招待は「閉じる」、退出は「キャンセル」に置く。どちらも背景を押して閉じられる
- 退出の確認は、続けるボタンを主にする。未保存の編集をどうするかと、ほかの人の編集は続くことを示す

### 画面幅による違い

上の段は、どの幅でも `Collab_Leave` のリンク、`Collab_Status`、`Collab_Title`、参加者の印、`Collab_Invite`、`Collab_Save`、`Collab_Leave` のボタン、`Collab_Notice` の順に並べる。その下は次のとおりで、読む順とTabの順に一致させる。

| 幅                  | 並び                                                                                                           |
| :------------------ | :------------------------------------------------------------------------------------------------------------- |
| 1024px以上          | `Collab_People`、`Collab_Images`、`Shared_BotCheck`、`Collab_Body`、`Collab_Preview`                           |
| 768px以上1024px未満 | `Collab_Body`、`Collab_Preview`、`Collab_People`、`Collab_Images`、`Shared_BotCheck`                           |
| 768px未満           | `Collab_Tabs` (上に固定)、選んだタブの中身。参加者のタブに `Collab_People`、`Collab_Images`、`Shared_BotCheck` |

| ID               | 1024px以上     | 768px以上1024px未満 | 768px未満        | 視線と操作の変化                                                   |
| :--------------- | :------------- | :------------------ | :--------------- | :----------------------------------------------------------------- |
| `Collab_Preview` | 右の列。隠せる | 右の列。隠せる      | タブで切り替える | 1列では、書きながら見比べられない                                  |
| `Collab_Images`  | 左の列         | 本文の下            | 参加者のタブの中 | 失敗したときに画面の外にあるため、見える位置へ動かすか、タブを開く |
| `Collab_Status`  | 右上           | 右上                | 戻るリンクの下   | スクロールすると見えなくなる                                       |

### 仮説

| 流れ                                  | 種類 | 仮説                                                       | もとにした傾向 | 外れると見直すもの |
| :------------------------------------ | :--- | :--------------------------------------------------------- | :------------- | :----------------- |
| `Collab_Body` → `Collab_Status`       | 狙い | 書いた後に、保存の状態を自分で確かめる                     | 色             | 印の位置、文の長さ |
| `Collab_Body` → `Collab_Leave`        | 狙い | タブを閉じずに、ボタンで終える                             | 次の作業       | ボタンの位置と文言 |
| `Collab_Notice` → `Collab_Tabs` (1列) | 予想 | 閲覧のみの人は、記法の残る本文よりプレビューを読みたくなる | 近さ           | 最初に開くタブ     |

## 状態: 切断

### 優先度

| 順位 | ID              | 要素                                                | 見せる目的                                   | 目立ち方                      |
| :--- | :-------------- | :-------------------------------------------------- | :------------------------------------------- | :---------------------------- |
| 1    | `Collab_Banner` | 切れた理由、編集の扱い、次の行動                    | 編集が残っているかと、続ける方法を分からせる | 強 (理由により青、黄、赤の面) |
| 2    | `Collab_Body`   | 手元の本文 (変更できない)。始められなければ出さない | 書いた内容が消えていないと示し、コピーさせる | 中                            |
| 3    | `Collab_Status` | 切断の理由の短い文                                  | 編集を続けられないと示す                     | 中                            |
| 4    | `Collab_Leave`  | 「同時編集を終える」、「文書のページへ戻る」        | 続けない人を、読む画面へ戻す                 | 弱                            |

### 全体の流れ

```mermaid
flowchart TD
  Start(["接続が切れる、始められない"])
  Shared_Header["共通: ヘッダー"]
  Collab_Status["切断の短い理由"]
  Collab_Banner["理由と次の行動"]
  Collab_Body["手元の本文"]
  Collab_Leave["終える、文書のページへ戻る"]
  Collab_StateActive["状態: 編集中"]
  EditPage["編集の画面"]
  Viewer["閲覧ページ"]
  subgraph Independent["独立（流れの中では見られない）"]
    Shared_Footer["共通: フッター"]
  end

  Start -->|"書けなくなる: 上の案内の色に引かれる"| Collab_Banner
  Start -.->|"別の画面が目的: 上端を見る"| Shared_Header
  Start -.->|"右上の印の色に引かれる"| Collab_Status
  Collab_Status -->|"理由を詳しく知りたい: 下の案内に移る"| Collab_Banner
  Collab_Banner -->|"内容が残っているか不安: すぐ下を見る"| Collab_Body
  Collab_Body -->|"残っていると分かり、次の行動に戻る"| Collab_Banner
  Collab_Banner ==>|"再接続する、最新の本文を読み込む"| Collab_StateActive
  Collab_Banner ==>|"「編集画面を開く」"| EditPage
  Collab_Banner -.->|"今日は続けない: 上のボタンに移る"| Collab_Leave
  Collab_Leave ==>|"確認し、離れる"| Viewer

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  class Collab_Banner primary
  class Shared_Header,Shared_Footer shared
```

### 重要な領域

#### 切れた理由と次の行動 (`Collab_Banner`)

| 理由                              | 編集の扱い                                 | 次の行動                           |
| :-------------------------------- | :----------------------------------------- | :--------------------------------- |
| 操作が無い、続けた時間の上限      | 部屋が保存を試みる                         | 再接続する                         |
| 本日の枠の上限 (編集の途中)       | 部屋が保存を試みる                         | 本文をコピー、編集画面を開く       |
| 本日の枠、部屋の数の上限 (開始時) | 始まっていない                             | 編集画面を開く、再接続する         |
| 参加者の数の上限                  | 始まっていないか、部屋が保存を試みる       | 再接続する                         |
| 権限を確認できない                | 部屋が保存を試みる                         | 再接続する、編集画面を開く         |
| 別の経路での更新                  | 未保存の編集は部屋から消え、手元だけに残る | 本文をコピー、最新の本文を読み込む |
| 文書の削除                        | 手元だけに残る                             | 本文をコピー                       |
| 通信の失敗                        | 手元に残る                                 | 本文をコピー、再接続する           |

- 本日の枠の上限では、枠が戻る時刻と、通常の編集画面は使えることを書く
- 「再接続する」と「最新の本文を読み込む」は、手元の本文を部屋の本文に置き換える。手元だけに残る場合は、コピーを先に並べる

### 画面幅による違い

並びは編集中と同じで、上の段の下に `Collab_Banner` を置く。640px未満では、次の行動のボタンが理由の文の下に折り返す。

### 仮説

| 流れ                            | 種類 | 仮説                                                   | もとにした傾向 | 外れると見直すもの   |
| :------------------------------ | :--- | :----------------------------------------------------- | :------------- | :------------------- |
| `Collab_Banner` → `Collab_Body` | 予想 | 理由を読むより先に、書いた内容が残っているかを確かめる | 近さ           | 編集の扱いを書く位置 |
| `Collab_Banner` → `EditPage`    | 狙い | 枠を使い切った場合に、待たずに通常の編集画面で続ける   | 次の作業       | 行動の並び順、文言   |

## 操作

| 操作                                                                                   | 受け付けない条件                       | 結果                                                               | 次に見せるもの                     | フォーカス                                  |
| :------------------------------------------------------------------------------------- | :------------------------------------- | :----------------------------------------------------------------- | :--------------------------------- | :------------------------------------------ |
| 「再試行」を押す                                                                       | -                                      | 権限を確かめ直す                                                   | 確認の結果                         | 「再試行」。始める前へ移れば見出し          |
| 「同時編集を始める」を押すか、名前の欄でEnter (成功)                                   | ログインの情報を確かめている間         | 編集中へ移り、接続を始める                                         | `Collab_Body`                      | `Collab_Body`。閲覧のみなら `Collab_Notice` |
| 同上 (名前の誤り)                                                                      | 同上                                   | 理由を名前の欄の下に出す                                           | 誤りの理由                         | 名前の欄                                    |
| `Collab_Title` を変える                                                                | 編集できない間                         | ほかの人へ送る。空か長すぎる間は送らず、理由を欄の下に出す         | 理由                               | `Collab_Title`                              |
| `Collab_Body` に画像を貼るか、ドロップ                                                 | 編集できない間。検証の失敗は理由を出す | 送り終えてから参照を入れる                                         | 進み具合。失敗なら理由と「閉じる」 | `Collab_Body`。「閉じる」の後も同じ         |
| 「保存」を押す                                                                         | 未保存の編集が無い間、編集できない間   | すぐに保存する。履歴が有効なら版を残す                             | `Collab_Status`                    | 「保存」                                    |
| `Collab_Tabs` を押すか、左右の矢印、Home、End。768px以上では「プレビューを隠す」を押す | -                                      | 中身を切り替えるか、プレビューの列を開閉する                       | 選んだ中身                         | 選んだタブか、押したボタン                  |
| 「招待」を押す                                                                         | -                                      | `Collab_InviteModal` を開く                                        | 招待のリンクと注意                 | 「閉じる」                                  |
| 「リンクをコピー」、「手元の本文をコピー」を押す                                       | 招待のリンクを作れない場合は出さない   | コピーし、結果を示す。失敗なら手で選ぶよう案内する                 | コピーの結果                       | 押したボタン                                |
| 「退出する」、「同時編集を終える」、「文書のページへ戻る」を押す                       | -                                      | `Collab_LeaveModal` を開く                                         | 未保存の編集の扱い                 | 「キャンセル」                              |
| 退出の確認で続ける (成功)                                                              | 保存を待つ間                           | 保存を待ってから、閲覧ページへ移る。「戻る」では同時編集へ戻らない | 閲覧ページのタイトル               | 移動先の初期値                              |
| 同上 (保存の失敗)                                                                      | 同上                                   | 離れずに理由を出す                                                 | 失敗の理由                         | 続けるボタン                                |
| 「再接続する」、「最新の本文を読み込む」を押す                                         | -                                      | 接続を作り直し、部屋の本文を読み込む                               | `Collab_Body` か、切れた理由       | `Collab_Body`。また切れたら `Collab_Banner` |

## 未対応

幅1280px、1023px、1000px、700px、390pxの画面で、2人の参加と保存まで確かめた。切断の理由と枠の上限は代用した。

| 対象                            | 目指す形                                                        | 今の実装                                                                                                                                                                                           |
| :------------------------------ | :-------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 再接続中の退出の確認            | 未保存の編集があり、今は保存できないと示す                      | 未保存の編集があっても「未保存の編集はありません。」と出る                                                                                                                                         |
| 「文書のページへ戻る」 (編集中) | 退出のボタンと同じく、未保存の編集を残してから離れる            | 確認も保存の待ちも無く離れるため、閲覧ページに古い本文が出うる                                                                                                                                     |
| 操作の後のフォーカス            | 「操作」の表のとおり                                            | 始めたとき、「保存」、「再接続する」、「最新の本文を読み込む」、画像の失敗の「閉じる」、権限の「再試行」の後と、書いている途中の切断で、どの要素にも残らない。名前の誤りの後は、名前の欄に戻らない |
| 本文の入力欄のフォーカス        | フォーカスの枠を出す                                            | 枠が出ず、点滅するカーソルだけで示す                                                                                                                                                               |
| 768px以上1024px未満のTabの順    | 見た目と同じく、本文の後に参加者の欄                            | 下にある参加者の欄とボット検証に、本文より先に止まる                                                                                                                                               |
| 画像の失敗 (768px未満)          | 参加者のタブを開き、失敗の理由を見せる                          | 参加者のタブの中に出るだけで、編集のタブからは見えない                                                                                                                                             |
| ボット検証の表示                | 操作が要る場合だけ出す ([bot-check.md](../shared/bot-check.md)) | 画像を入れない人にも常に出て、本文より先に目を引く。切断の後も残る                                                                                                                                 |
| 始められない場合の空の欄        | 理由と次の行動だけを出す                                        | 空の入力欄とプレビューが「0文字」で大きく出て、本文が消えたように見える                                                                                                                            |
| 640px未満の押せる範囲           | 高さ44px以上                                                    | 「文書のページへ戻る」が20px、案内のボタンが32px、始める、戻る、招待、保存、退出、再試行、モーダルのボタンが36px                                                                                   |
| 色と角丸                        | `DESIGN.md` の役割の名前を使う                                  | 始める前の面、状態の印、入力欄、参加者の欄に、標準の色と別の角丸が残っている                                                                                                                       |
