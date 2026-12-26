# 編集 (`/p/:id/edit`)

書き方と図の記号は [README.md](../README.md) にある。

## 概要

- **目的**: 公開済みの文書のタイトル、本文、画像を直し、保存する
- **最初に見せるもの**: 本文の入力欄
- **主な操作**: 保存する
- **実装の入口**: `src/pages/p/[id]/edit.astro`、`src/components/editor/DocumentEditContainer.tsx`

## 状態

| ID                   | 名前     | 条件                                                             |
| :------------------- | :------- | :--------------------------------------------------------------- |
| `Edit_StateDenied`   | 権限なし | 使えるトークンが無く、ログイン中のアカウントも所有者と分からない |
| `Edit_StateEditing`  | 編集中   | トークンを持つか、所有者としてログインしている                   |
| `Edit_StateConflict` | 競合     | 保存したときに、編集の開始後のほかの更新が見つかる               |

保存中 (`Edit_Saving`) は配置が変わらないため、編集中に含める。

```mermaid
flowchart LR
  Edit_StateDenied["権限なし"]
  Edit_StateEditing["編集中"]
  Edit_Saving["保存中<br>（編集中の配置のまま）"]
  Edit_StateConflict["競合"]
  Viewer["閲覧ページ<br>（/p/:id）"]

  Edit_StateDenied ==>|"トークンを適用する"| Edit_StateEditing
  Edit_StateDenied ==>|"「閲覧画面へ戻る」を押す"| Viewer
  Edit_StateEditing ==>|"更新を保存"| Edit_Saving
  Edit_Saving ==>|"自動: 成功"| Viewer
  Edit_Saving ==>|"自動: 失敗（入力は残る）"| Edit_StateEditing
  Edit_Saving ==>|"自動: 権限を断られる（入力は残る）"| Edit_StateDenied
  Edit_Saving ==>|"自動: ほかの更新が見つかる"| Edit_StateConflict
  Edit_StateConflict ==>|"統合の方法を選ぶ、閉じる"| Edit_StateEditing
  Edit_StateEditing ==>|"キャンセル（変更があれば確認）"| Viewer
```

### 出し分け

| 条件                                                 | 出すもの                                                                      | 保存                             |
| :--------------------------------------------------- | :---------------------------------------------------------------------------- | :------------------------------- |
| 権限を確かめている間                                 | 読み込み中の印だけ                                                            | 編集の画面を出さない             |
| 保護された文書の本文を読み込む間                     | 読み込み中の文                                                                | 空の内容で保存させないため、同上 |
| 保護された文書の本文の読み込みに失敗                 | 失敗の理由と「閲覧画面へ戻る」                                                | 同上                             |
| 文書が無い、期限が切れている                         | [404の画面](not-found.md)                                                     | -                                |
| 保存済みのトークンが無効で、ログイン中の所有者だった | 編集中の `Edit_Feedback` に、アカウントで編集を続けることと、未保存であること | 止めない                         |

## 共通部分

| ID                | 設計書                                   | この画面での役割                                                     |
| :---------------- | :--------------------------------------- | :------------------------------------------------------------------- |
| `Shared_Header`   | [page-frame.md](../shared/page-frame.md) | 弱いつながり。編集中は、この下に保存のボタンを固定する               |
| `Shared_Footer`   | [page-frame.md](../shared/page-frame.md) | 独立。編集の流れでは見ない                                           |
| `Shared_BotCheck` | [bot-check.md](../shared/bot-check.md)   | 編集中に、画面の下に置く。済むまで保存を止め、保存のたびに検証し直す |
| `Shared_Modal`    | [modal.md](../shared/modal.md)           | 編集を失う操作の確認 (`Edit_DiscardModal`) に使う                    |

## 状態: 権限なし

### 優先度

| 順位 | ID                 | 要素                                       | 見せる目的                                     | 目立ち方    |
| :--- | :----------------- | :----------------------------------------- | :--------------------------------------------- | :---------- |
| 1    | `Edit_TokenForm`   | トークンの入力欄、誤りの理由、適用のボタン | トークンを持つ人を、すぐに編集へ進ませる       | 強 (青)     |
| 2    | `Edit_DeniedLead`  | 見出しと、必要なトークンの説明             | 編集できない理由と、できるようになる方法を示す | 強          |
| 3    | `Edit_TokenNotice` | 戻された理由 (該当する場合だけ)            | 保存や確認が断られた理由を、見落とさせない     | 強 (赤の面) |
| 4    | `Edit_BackLink`    | 「閲覧画面へ戻る」                         | トークンの無い人を、読む画面へ戻す             | 弱          |

### 全体の流れ

```mermaid
flowchart TD
  Start(["編集の画面を開くか、<br>保存を断られる"])
  Shared_Header["共通: ヘッダー"]
  Edit_DeniedLead["見出しと説明"]
  Edit_TokenNotice["戻された理由"]
  Edit_TokenForm["トークンの入力と適用"]
  Edit_BackLink["閲覧画面へ戻る"]
  Edit_StateEditing["状態: 編集中"]
  Viewer["閲覧ページ"]
  subgraph Independent["独立（流れの中では見られない）"]
    Shared_Footer["共通: フッター"]
  end

  Start -->|"編集できると思っていた:<br>見出しから読み始める"| Edit_DeniedLead
  Start -->|"保存を断られて戻る: 赤い色に引かれる"| Edit_TokenNotice
  Start -.->|"ログインし直したい: 上端を見る"| Shared_Header
  Edit_DeniedLead -->|"トークンを持っている: 入力欄に移る"| Edit_TokenForm
  Edit_DeniedLead -->|"トークンが無い: 下へ読み進める"| Edit_BackLink
  Edit_TokenNotice -->|"理由が分かり、すぐ下を見る"| Edit_TokenForm
  Edit_TokenForm ==>|"適用する、Enter（成功）"| Edit_StateEditing
  Edit_TokenForm ==>|"適用する、Enter（失敗）:<br>理由を出し、入力欄に戻す"| Edit_TokenForm
  Edit_BackLink ==>|"押す"| Viewer

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  classDef alert fill:#fdf1d3,stroke:#b7791f,color:#3b2a06
  class Edit_TokenForm primary
  class Shared_Header,Shared_Footer shared
  class Edit_TokenNotice alert
```

### 重要な領域

- 誤りの理由は、入力欄のすぐ下に出す。入力は残し、直してもう一度適用させる
- 保護された文書では、適用の前にトークンが有効かを確かめる。保護されていない文書では形式だけを調べ、無効なトークンは保存のときに分かる
- 保存を断られて戻った場合は、編集中の内容を残す。トークンを適用すると、続きから編集できる

### 画面幅による違い

どの幅でも1列で、狭い画面では画面の幅いっぱいに広げる。読む順は `Edit_DeniedLead`、`Edit_TokenNotice`、`Edit_TokenForm`、`Edit_BackLink` で、Tabは入力欄、適用のボタン、`Edit_BackLink` の順に止まる。

### 仮説

| 流れ                                | 種類 | 仮説                                                       | もとにした傾向 | 外れると見直すもの       |
| :---------------------------------- | :--- | :--------------------------------------------------------- | :------------- | :----------------------- |
| `Start` → `Edit_TokenNotice`        | 狙い | 保存を断られた人が、編集中の内容が消えたと思わず理由を読む | 色             | 理由の文、理由の位置     |
| `Edit_DeniedLead` → `Edit_BackLink` | 予想 | トークンを知らない人は、入力せずに閲覧へ戻る               | 読む向き       | 説明の長さ、戻る先の案内 |

## 状態: 編集中

### 優先度

| 順位 | ID                | 要素                                                          | 見せる目的                                 | 目立ち方              |
| :--- | :---------------- | :------------------------------------------------------------ | :----------------------------------------- | :-------------------- |
| 1    | `Edit_Body`       | 本文の入力欄と文字数                                          | すぐに書き始めさせる                       | 強 (面積)             |
| 2    | `Edit_Save`       | 保存のボタンと、押せない理由                                  | 書き終えたら、どこからでも保存させる       | 強 (青)               |
| 3    | `Edit_Feedback`   | 保存の失敗、見つからない画像、統合後の案内 (該当する場合だけ) | 止まった理由を読ませ、直す場所へ向かわせる | 強 (赤の面)。案内は中 |
| 4    | `Edit_Preview`    | プレビュー                                                    | 見た目を確かめさせる                       | 中                    |
| 5    | `Edit_Title`      | タイトルの入力欄                                              | どの文書かを示し、直せるようにする         | 中                    |
| 6    | `Edit_Images`     | 画像の追加、追加した画像と登録済みの添付の一覧                | 画像を足し、要らないものを外させる         | 弱                    |
| 7    | `Shared_BotCheck` | ボット検証                                                    | 操作が要る場合だけ気付かせる               | 強 (出ている間)       |
| 8    | `Edit_Cancel`     | キャンセル                                                    | 保存せずに閲覧へ戻す                       | 弱                    |

#### 避けられない目立ち

| ID                | 変えられない理由                          | 目立つとき         | 視線への影響                                                          | 受け止め方                                                                                        |
| :---------------- | :---------------------------------------- | :----------------- | :-------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------ |
| `Shared_BotCheck` | Turnstileの部品で、色とロゴを変えられない | 操作が要る場合だけ | 画像を足す途中で目に入り、「成功しました!」を保存の成功と取り違えうる | 操作が要らない人には出さない。本文と画像の後に置き、保存できるかは `Edit_Save` の近くの文で伝える |

### 全体の流れ

#### 768px以上 (2列)

左で書き、右で見た目を確かめる。保存のボタンは、スクロールしても右上に残る。

```mermaid
flowchart TD
  Start(["編集を始める"])
  Shared_Header["共通: ヘッダー"]
  Edit_Title["タイトル"]
  Edit_Cancel["キャンセル"]
  Edit_Save["保存のボタンと理由"]
  Edit_Feedback["保存の結果と案内"]
  Edit_Body["本文の入力欄"]
  Edit_Preview["プレビュー"]
  Edit_Images["画像の追加と一覧"]
  Shared_BotCheck["共通: ボット検証"]
  Edit_StateConflict["状態: 競合"]
  Viewer["閲覧ページ"]
  subgraph Independent["独立（流れの中では見られない）"]
    Shared_Footer["共通: フッター"]
  end

  Start -->|"直す場所を探し、欄の大きさに引かれる"| Edit_Body
  Start -.->|"文書が合っているか不安:<br>左上のタイトルから読み始める"| Edit_Title
  Start -.->|"別の画面が目的: 上端を見る"| Shared_Header
  Edit_Title -->|"合っていると分かり、すぐ下を見る"| Edit_Body
  Edit_Body -->|"見た目が不安: 右の同じ高さに移る"| Edit_Preview
  Edit_Preview -->|"直したい所が分かり、書く作業に戻る"| Edit_Body
  Edit_Body -->|"画像を足したい: すぐ下を見る"| Edit_Images
  Edit_Images ==>|"末尾に挿入"| Edit_Body
  Edit_Images -.->|"検証の操作が要る: 下の欄の色に引かれる"| Shared_BotCheck
  Shared_BotCheck -->|"操作を終え、固定されたボタンに移る"| Edit_Save
  Edit_Body -->|"書き終え、上に固定されたボタンに移る"| Edit_Save
  Edit_Save ==>|"検証の操作待ち、検証の失敗:<br>「検証の欄へ」を押す"| Shared_BotCheck
  Edit_Save ==>|"自動: 保存に失敗"| Edit_Feedback
  Edit_Feedback -->|"理由を読み、直す作業に戻る"| Edit_Body
  Edit_Save ==>|"自動: ほかの更新が見つかる"| Edit_StateConflict
  Edit_Save ==>|"更新を保存（成功）"| Viewer
  Edit_Body -.->|"直すのをやめる: 上に固定された<br>キャンセルに移る"| Edit_Cancel
  Edit_Cancel ==>|"押す（変更があれば確認）"| Viewer

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  classDef alert fill:#fdf1d3,stroke:#b7791f,color:#3b2a06
  classDef loud stroke:#c2410c,stroke-width:3px
  class Edit_Body primary
  class Shared_Header,Shared_BotCheck,Shared_Footer shared
  class Shared_BotCheck loud
  class Edit_Feedback alert
```

#### 768px未満 (1列)

本文とプレビューを `Edit_ViewSwitch` で切り替える。並べて見比べられないため、プレビューは書き終えてから開く。

```mermaid
flowchart TD
  Start(["編集を始める"])
  Shared_Header["共通: ヘッダー"]
  Edit_Title["タイトル"]
  Edit_Save["保存のボタンと理由"]
  Edit_Cancel["キャンセル"]
  Edit_Feedback["保存の結果と案内"]
  Edit_ViewSwitch["編集とプレビューの切り替え"]
  Edit_Body["本文の入力欄"]
  Edit_Preview["プレビュー"]
  Edit_Images["画像の追加と一覧"]
  Shared_BotCheck["共通: ボット検証"]
  Edit_StateConflict["状態: 競合"]
  Viewer["閲覧ページ"]
  subgraph Independent["独立（流れの中では見られない）"]
    Shared_Footer["共通: フッター"]
  end

  Start -->|"上端のタイトルから読み始める"| Edit_Title
  Start -.->|"別の画面が目的: 上端を見る"| Shared_Header
  Edit_Title -->|"文書が合っていると分かり、<br>下の欄の大きさに引かれる"| Edit_Body
  Edit_Body -->|"見た目が不安: 上の切り替えに移る"| Edit_ViewSwitch
  Edit_ViewSwitch ==>|"「プレビュー」を押す"| Edit_Preview
  Edit_Preview -->|"直したい所が分かり、上の切り替えに戻る"| Edit_ViewSwitch
  Edit_ViewSwitch ==>|"「編集」を押す"| Edit_Body
  Edit_Preview -->|"見た目に納得し、固定されたボタンに移る"| Edit_Save
  Edit_Body -->|"画像を足したい: すぐ下を見る"| Edit_Images
  Edit_Images ==>|"末尾に挿入"| Edit_Body
  Edit_Body -->|"書き終え、上に固定されたボタンに移る"| Edit_Save
  Edit_Save ==>|"検証の操作待ち、検証の失敗:<br>「検証の欄へ」を押す"| Shared_BotCheck
  Shared_BotCheck -->|"操作を終え、固定されたボタンに移る"| Edit_Save
  Edit_Save ==>|"自動: 保存に失敗"| Edit_Feedback
  Edit_Feedback -->|"理由を読み、直す作業に戻る"| Edit_Body
  Edit_Save ==>|"自動: ほかの更新が見つかる"| Edit_StateConflict
  Edit_Save ==>|"更新を保存（成功）"| Viewer
  Edit_Save -.->|"直すのをやめる: 隣のキャンセルに移る"| Edit_Cancel
  Edit_Cancel ==>|"押す（変更があれば確認）"| Viewer

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  classDef alert fill:#fdf1d3,stroke:#b7791f,color:#3b2a06
  classDef loud stroke:#c2410c,stroke-width:3px
  class Edit_Body primary
  class Shared_Header,Shared_BotCheck,Shared_Footer shared
  class Shared_BotCheck loud
  class Edit_Feedback alert
```

### 重要な領域

#### 保存できない理由と戻る先 (`Edit_Feedback`)

ボット検証が済むまでは、ボタンを押せなくして `Edit_Save` の近くに理由を出す。それ以外は、保存を押した後に最初の1つだけを `Edit_Feedback` に出す。画面の下で保存を押した場合も、理由が見える位置まで動かす。

```mermaid
flowchart TD
  Edit_Feedback["保存できない理由"]
  Edit_Title["タイトル"]
  Edit_Body["本文の入力欄"]
  Edit_Images["画像の追加と一覧"]
  Edit_Consent["リンク切れのまま<br>保存することを許可"]
  Edit_Save["保存のボタン"]
  Collab["同時編集の画面<br>（/p/:id/collab）"]
  Edit_StateDenied["状態: 権限なし"]

  Edit_Feedback -->|"タイトルが空: 理由を読み、上の欄に戻る"| Edit_Title
  Edit_Feedback -->|"本文が空、衝突の印が残る:<br>理由を読み、書く作業に戻る"| Edit_Body
  Edit_Feedback -->|"本文に無い画像がある、大きすぎる:<br>名前を読み、下の一覧に戻る"| Edit_Images
  Edit_Feedback -->|"参照する画像が無い、手元にある:<br>名前を読み、下の追加の欄に戻る"| Edit_Images
  Edit_Feedback -->|"参照する画像が無い、手元にも無い:<br>すぐ下を見る"| Edit_Consent
  Edit_Consent -->|"許可を入れ、保存の作業に戻る"| Edit_Save
  Edit_Feedback -->|"通信の失敗: もう一度押そうと、<br>上のボタンに戻る"| Edit_Save
  Edit_Feedback ==>|"同時編集中: 「同時編集の画面を開く」<br>（変更があれば確認）"| Collab
  Edit_Save ==>|"自動: 権限を断られる"| Edit_StateDenied

  classDef alert fill:#fdf1d3,stroke:#b7791f,color:#3b2a06
  class Edit_Feedback alert
```

同時編集の画面へは、編集中の内容を引き継がない。この画面から同時編集へ移る入口は、この案内だけに置く。ふだんの入口は、閲覧ページの「⋯」にある。

#### 本文の入力欄 (`Edit_Body`)

- Tabキーは字下げに使わない。押すと次の要素へ、Shift+Tabで前の要素へ移る。そのため、入力欄から抜ける特別な操作は要らない
- 高さは、下端をドラッグして変えられる。2列では、プレビューの高さも合わせて変わる

#### 画像の追加と一覧 (`Edit_Images`)

追加した画像と登録済みの添付を、分けて並べる。一覧の「末尾に挿入」で本文へ入れ、`Edit_Preview` で位置を確かめさせる。追加しただけでは本文に出ないため、本文に挿入するか、ファイル名で参照するまで保存を止める。登録済みの添付を削除しても、本文の参照は残る。

### 画面幅による違い

768pxで2列と1列を、640pxで上の段の並びを切り替える。IDの並びは、読む順とTabの順に一致させる。

| 幅        | 並び                                                                                                                                                          |
| :-------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 768px以上 | `Edit_Title`、`Edit_Cancel`、`Edit_Save` (1行に固定)、`Edit_Feedback`、左の列に `Edit_Body`、`Edit_Images`、右の列に `Edit_Preview`、最後に `Shared_BotCheck` |
| 768px未満 | `Edit_Title`、`Edit_Cancel`、`Edit_Save`、`Edit_Feedback`、`Edit_ViewSwitch`、`Edit_Body` と `Edit_Images` か、`Edit_Preview` のどちらか、`Shared_BotCheck`   |

| ID                | 768px以上          | 640px以上768px未満 | 640px未満                      | 視線と操作の変化                                                      |
| :---------------- | :----------------- | :----------------- | :----------------------------- | :-------------------------------------------------------------------- |
| `Edit_Save`       | 右上に固定         | 同じ               | 左上に固定。タイトルとは別の段 | どの幅でも常に見える                                                  |
| `Edit_Title`      | 保存と同じ段に固定 | 同じ               | スクロールで画面の外へ出る     | 640px未満では、長い本文の途中で文書の名前が見えない                   |
| `Edit_Preview`    | 右の列、本文の隣   | 切り替えて出す     | 同じ                           | 1列では書きながら見比べられない。切り替えても、本文の内容と変更は残す |
| `Shared_BotCheck` | 右下               | 同じ               | 右下。画面の外になる           | どの幅でも保存のボタンから遠い。ボタンの近くの文から移れるようにする  |

### 仮説

| 流れ                            | 種類 | 仮説                                           | もとにした傾向 | 外れると見直すもの       |
| :------------------------------ | :--- | :--------------------------------------------- | :------------- | :----------------------- |
| `Start` → `Edit_Body`           | 狙い | 説明を読まずに、直す場所を探し始める           | 大きさ         | 欄の高さ、上の段の量     |
| `Edit_Body` → `Edit_Save`       | 狙い | 長い本文の途中からでも、保存のボタンを探さない | 固定、次の作業 | ボタンの固定と位置       |
| `Edit_Save` → `Shared_BotCheck` | 狙い | 押せない理由を読み、離れた検証の欄へ移れる     | 元の作業       | 検証の欄の位置、移る手段 |

## 状態: 競合

編集の開始後に、ほかの人やCLIやMCPが先に更新していた場合に出す。統合の方法を選ぶか閉じるまで、本文を変えさせない。

### 優先度

| 順位 | ID                     | 要素                                                   | 見せる目的                             | 目立ち方    |
| :--- | :--------------------- | :----------------------------------------------------- | :------------------------------------- | :---------- |
| 1    | `Edit_ConflictChoices` | 統合を取り込む、自分の本文で上書き、最新を採用、閉じる | 失うものを分かったうえで、1つ選ばせる  | 強 (青)     |
| 2    | `Edit_ConflictLead`    | 見出し、更新の日時、衝突の件数、タイトルと画像の扱い   | 保存できなかった理由と、選ぶ材料を示す | 強 (黄の面) |
| 3    | `Edit_ConflictDiff`    | 最新の本文と自分の編集の差分                           | 何がぶつかっているかを確かめさせる     | 強 (赤と緑) |
| 4    | `Edit_Body`            | 編集中の本文 (変更できない)                            | 自分の編集が残っていると示す           | 弱          |
| 5    | `Edit_Save`            | 押せない保存のボタンと理由                             | 先に方法を選ぶ必要があると伝える       | 弱          |

### 全体の流れ

```mermaid
flowchart TD
  Start(["保存を押し、<br>ほかの更新が見つかる"])
  Shared_Header["共通: ヘッダー"]
  Edit_ConflictLead["見出しと状況の説明"]
  Edit_ConflictDiff["差分"]
  Edit_ConflictChoices["統合の方法"]
  Edit_Save["押せない保存のボタンと理由"]
  Edit_Body["編集中の本文"]
  Edit_Feedback["統合後の案内"]
  Edit_DiscardModal["共通: モーダル<br>失う内容の確認"]
  Edit_StateEditing["状態: 編集中"]
  Shared_BotCheck["共通: ボット検証"]
  subgraph Independent["独立（流れの中では見られない）"]
    Shared_Footer["共通: フッター"]
  end

  Start -->|"保存できたか確かめたい: 黄の色に引かれる"| Edit_ConflictLead
  Start -.->|"別の画面が目的: 上端を見る"| Shared_Header
  Edit_ConflictLead -->|"何が違うか知りたい: 下へ読み進める"| Edit_ConflictDiff
  Edit_ConflictLead -->|"自動で統合できると分かり、<br>青いボタンの色に引かれる"| Edit_ConflictChoices
  Edit_ConflictDiff -->|"違いが分かり、すぐ下を見る"| Edit_ConflictChoices
  Edit_ConflictChoices -->|"どれを選ぶと何が消えるか不安:<br>上の差分に戻る"| Edit_ConflictDiff
  Edit_ConflictChoices -.->|"自分の編集が残っているか不安:<br>下へ読み進める"| Edit_Body
  Edit_Body -->|"残っていると分かり、選ぶ作業に戻る"| Edit_ConflictChoices
  Start -.->|"もう一度保存しようと、<br>上に固定されたボタンに気付く"| Edit_Save
  Edit_Save -->|"押せない: 理由を読み、下の方法に移る"| Edit_ConflictChoices
  Edit_Body -.->|"下へ読み進める"| Shared_BotCheck
  Shared_BotCheck -->|"今は不要と分かり、選ぶ作業に戻る"| Edit_ConflictChoices
  Edit_ConflictChoices ==>|"統合した本文を取り込む"| Edit_Feedback
  Edit_Feedback -->|"衝突の印がある: 案内を読み、<br>最初の印に移る"| Edit_StateEditing
  Edit_Feedback -->|"衝突が無い: 内容を確かめる作業に戻る"| Edit_StateEditing
  Edit_ConflictChoices ==>|"上書き、最新を採用"| Edit_DiscardModal
  Edit_DiscardModal ==>|"取り消す、Esc"| Edit_ConflictChoices
  Edit_DiscardModal ==>|"続ける"| Edit_StateEditing
  Edit_ConflictChoices ==>|"閉じる"| Edit_StateEditing

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  classDef alert fill:#fdf1d3,stroke:#b7791f,color:#3b2a06
  class Edit_ConflictChoices primary
  class Shared_Header,Shared_BotCheck,Shared_Footer,Edit_DiscardModal shared
  class Edit_ConflictLead alert
```

### 重要な領域

#### 統合の方法 (`Edit_ConflictChoices`)

どれを選んでも、すぐには保存しない。編集中に戻し、内容を確かめてから保存させる。

| 方法                   | 本文                               | 失うもの                                 |
| :--------------------- | :--------------------------------- | :--------------------------------------- |
| 統合した本文を取り込む | 両方の変更。重なる箇所には衝突の印 | なし                                     |
| 自分の本文で上書き     | 自分の本文                         | 保存すると、ほかの人の本文の変更         |
| 最新の本文を採用       | 最新の本文                         | 自分の編集と、追加した画像               |
| 閉じる                 | 自分の本文                         | なし。次に保存すると、もう一度競合を出す |

- 失う内容の確認 (`Edit_DiscardModal`) は、編集中の「キャンセル」でも使う。最初のフォーカスは取り消しに置き、背景を押しても閉じる
- タイトルは、自分が変えていれば自分のもの、変えていなければ最新のものを残し、どちらになるかを説明に書く
- 統合した後の添付に無い画像を本文が参照する場合は、その名前を説明に出す

### 画面幅による違い

| ID                     | 768px以上              | 768px未満              | 読む順とTabの順                                  |
| :--------------------- | :--------------------- | :--------------------- | :----------------------------------------------- |
| `Edit_Save`            | 上に固定               | 同じ                   | 1番目。押せない間は止まらない                    |
| `Edit_ConflictLead`    | 上の段の下、画面の幅   | 同じ                   | 2番目。開いたときに、見出しへフォーカスを移す    |
| `Edit_ConflictDiff`    | 説明の下               | 同じ。長い行を折り返す | 3番目                                            |
| `Edit_ConflictChoices` | 差分の下に、横に並べる | 差分の下に、折り返す   | 4番目。差分の後なので、1列では画面の外になりうる |
| `Edit_Body`            | 方法の下、左の列       | 方法の下               | 5番目                                            |

### 仮説

| 流れ                                           | 種類 | 仮説                                     | もとにした傾向 | 外れると見直すもの         |
| :--------------------------------------------- | :--- | :--------------------------------------- | :------------- | :------------------------- |
| `Edit_ConflictLead` → `Edit_ConflictChoices`   | 予想 | 差分を読まずに、青いボタンを押す         | 色             | 青いボタンに割り当てる方法 |
| `Edit_ConflictDiff` → `Edit_ConflictChoices`   | 狙い | 差分を見て、失うものを分かったうえで選ぶ | 近さ           | 差分の高さ、方法の位置     |
| `Edit_Feedback` → `Edit_Body` (衝突の印がある) | 狙い | 取り込んだ後、印のある行をすぐに見つける | 次の作業       | 取り込んだ後に見せる位置   |

## 操作

| 操作                                                                           | 受け付けない条件                                             | 結果                                                                                             | 次に見せるもの                                                      | フォーカス                               |
| :----------------------------------------------------------------------------- | :----------------------------------------------------------- | :----------------------------------------------------------------------------------------------- | :------------------------------------------------------------------ | :--------------------------------------- |
| `Edit_TokenForm` で適用を押すか、入力欄でEnter (成功)                          | 確かめている間                                               | 編集中へ移る。断られる前の編集があれば残す                                                       | `Edit_Body`                                                         | `Edit_Body`                              |
| 同上 (失敗)                                                                    | 同上                                                         | 理由を出し、入力を残す                                                                           | 誤りの理由                                                          | 入力欄                                   |
| `Edit_Body`、`Edit_Title` を変える                                             | 保存中、競合の間                                             | プレビューを作り直す                                                                             | `Edit_Preview`                                                      | 変えた欄                                 |
| `Edit_ViewSwitch` を押す                                                       | -                                                            | 本文とプレビューを切り替える。入力は残る                                                         | 切り替えた中身                                                      | 押したボタン                             |
| `Edit_Images` に画像をドロップ。同じ結果の別の操作は、押すかEnterかSpaceで選択 | 保存中、競合の間。画像以外は受け付けず、理由を欄の近くに出す | 追加した画像の一覧に足す。同じ名前は、別の名前に変える                                           | 足した画像                                                          | 追加する場所                             |
| 「末尾に挿入」を押す                                                           | 保存中、競合の間                                             | 本文の最後に画像の参照を足す                                                                     | `Edit_Preview`                                                      | 押したボタン                             |
| 一覧の「削除」を押す                                                           | 保存中、競合の間                                             | 一覧から外す。本文の参照は残る                                                                   | 残りの一覧                                                          | 次の画像の「削除」。無ければ追加する場所 |
| 「更新を保存」を押す (成功)                                                    | ボット検証の途中と失敗、競合の間。理由はボタンの近くに出す   | 閲覧ページへ移る                                                                                 | 閲覧ページのタイトル                                                | 移動先の初期値                           |
| 同上 (失敗)                                                                    | 同上                                                         | 理由を出し、入力と画像を残す                                                                     | `Edit_Feedback`                                                     | `Edit_Feedback`                          |
| 同上 (ほかの更新が見つかる)                                                    | 同上                                                         | 競合へ移る。入力と画像を残す                                                                     | `Edit_ConflictLead`                                                 | 競合の見出し                             |
| 同上 (権限を断られる)                                                          | 同上                                                         | 権限なしへ移る。入力と画像を残す                                                                 | `Edit_TokenNotice`                                                  | トークンの入力欄                         |
| `Edit_Consent` を入れる                                                        | -                                                            | 示した画像に限り、リンク切れのままの保存を許す。別の画像が見つからなければ、許可を外して尋ね直す | `Edit_Save`                                                         | 許可のチェック                           |
| 「検証の欄へ」を押す                                                           | 検証の操作待ちと失敗のときだけ出す                           | 検証の欄が見える位置へ動かす                                                                     | `Shared_BotCheck`                                                   | 検証の欄か「再試行」                     |
| 「統合した本文を取り込む」か、競合の「閉じる」を押す                           | -                                                            | 編集中へ戻る。閉じた場合は、何も変えない                                                         | 取り込んだら `Edit_Feedback` と最初の衝突の印、閉じたら `Edit_Body` | `Edit_Body`。印があれば、最初の印の行    |
| 「自分の本文で上書き」か「最新の本文を採用」を押す                             | -                                                            | 失う内容を確認し、続けると編集中へ戻る                                                           | `Edit_Body`                                                         | `Edit_Body`。取り消したら押したボタン    |
| 「キャンセル」を押す                                                           | 保存中                                                       | 閲覧ページへ移る。変更があれば1回だけ確認し、続けると編集を失う                                  | 閲覧ページのタイトル                                                | 移動先の初期値。取り消したら押したボタン |
| ヘッダーのリンク、タブを閉じる、再読み込み                                     | -                                                            | 変更があれば、ブラウザの確認を出す。続けると編集を失う                                           | 移動先                                                              | 移動先の初期値                           |

## 未対応

幅1280px、768px、700px、390pxの画面で確かめた。画像の転送と保存の応答は代用した。

| 対象                        | 目指す形                                                               | 今の実装                                                                                                                                                                                      |
| :-------------------------- | :--------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| キーボードでの画像の追加    | 追加する場所にTabで止まり、EnterかSpaceで選択を開く                    | Tabで止まらず、マウスかタッチでしか追加できない                                                                                                                                               |
| 追加した画像のプレビュー    | 保存の前に、画像を本文の位置に出す                                     | 追加した画像を参照すると、壊れた画像の印になる                                                                                                                                                |
| 画像以外のファイル          | 受け付けない理由を出す                                                 | 何も起きず、理由も出ない                                                                                                                                                                      |
| 検証の欄への移動            | 操作待ちと失敗のとき、保存のボタンの近くから欄へ移れる                 | 失敗は「画面の下の欄から」と文で示すだけで、移る操作が無い。操作待ちは「検証中...」としか出ない                                                                                               |
| ボット検証の表示            | 操作が要る場合だけ出す ([bot-check.md](../shared/bot-check.md))        | 常に出る。成功しても緑の印が残る                                                                                                                                                              |
| 競合の間の保存のボタン      | 先に統合の方法を選ぶ必要があると、ボタンの近くに出す                   | 押せないだけで、理由が出ない。検証のやり直しの間は「検証中...」と出る                                                                                                                         |
| 統合を取り込んだ後の位置    | 最初の衝突の印と、統合後の案内が見える                                 | 本文の末尾に移り、印が見えない。390pxでは案内も画面の外になる                                                                                                                                 |
| 操作の後のフォーカスとEnter | 「操作」の表のとおり                                                   | 保存を始めたときと失敗した後、画像の「削除」、トークンの適用の後に、フォーカスがどの要素にも残らない。トークンの誤りの後は、入力欄に戻らない。トークンの入力欄でEnterを押しても、何も起きない |
| 戻せない操作の確認          | `Edit_DiscardModal` で失う内容を示し、最初のフォーカスを取り消しに置く | キャンセル、上書き、最新の採用で、ブラウザ標準の確認を使う。キャンセルでは、続けて離脱の確認も出て2回になる                                                                                   |
| 640px未満の押せる範囲       | 高さ44px以上                                                           | 「末尾に挿入」と「削除」が24px、競合の方法が32〜34px、「再試行」が32px、保存、キャンセル、切り替え、トークンの画面のボタンが36〜38px。許可のチェックは16px                                    |
| 色と角丸                    | `DESIGN.md` の役割の名前を使う                                         | 入力欄、プレビュー、一覧、競合の面、トークンの画面に、標準の色と別の角丸が残っている                                                                                                          |
