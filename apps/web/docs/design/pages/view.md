# 閲覧 (`/p/:id`)

書き方と図の記号は [README.md](../README.md) にある。

## 概要

- **目的**: 公開した文書を読ませる。持ち主には、共有と管理の入口も出す
- **最初に見せるもの**: タイトルと本文
- **主な操作**: 読む。次に、URLをコピーする
- **実装の入口**: `src/pages/p/[id]/index.astro`、`src/pages/viewer-shell.astro`、`src/components/viewer/`。Workerの設定で切り替わり、前者はサーバー、後者はブラウザで組み立てる。見せるものは同じで、`View_StateUnavailable` は後者だけにある

## 状態

| ID                      | 名前         | 条件                                                     |
| :---------------------- | :----------- | :------------------------------------------------------- |
| `View_StateLocked`      | 解錠の前     | 文書か、文書の入ったフォルダがパスコードで保護されている |
| `View_StateReading`     | 閲覧         | 本文を読める                                             |
| `View_StateUnavailable` | 表示できない | ブラウザで文書を読み込んでいるか、その取得に失敗した     |

変更履歴のタブは、タイトルと操作の行を残したまま下の中身だけが入れ替わるため、閲覧に含める。

```mermaid
flowchart LR
  Open(["文書のURLを開く"])
  View_StateUnavailable["表示できない"]
  View_StateLocked["解錠の前"]
  View_StateReading["閲覧"]
  NotFound["404の画面"]
  Edit["編集か同時編集"]
  Documents["マイ文書<br>（/documents?mine=1）"]

  Open ==>|"自動: ブラウザで組み立てる"| View_StateUnavailable
  Open ==>|"自動: 保護されている"| View_StateLocked
  Open ==>|"自動: 本文を取得できる"| View_StateReading
  Open ==>|"自動: 存在しない、期限切れ"| NotFound
  View_StateUnavailable ==>|"自動: 保護されている"| View_StateLocked
  View_StateUnavailable ==>|"自動: 本文を取得できる"| View_StateReading
  View_StateLocked ==>|"解除して閲覧する"| View_StateReading
  View_StateReading ==>|"編集、同時編集"| Edit
  View_StateReading ==>|"削除する"| Documents
```

### 出し分け

権限は画面を開いた後に確かめる。確かめ終えるまでは読む人と同じ表示にし、増えるボタンは行の右端に足して、ほかのボタンを動かさない。

| 見る人                            | `View_Manage`                 | 「⋯」の中の、この画面だけの項目                                                    | `View_Meta` に足す表示                                 |
| :-------------------------------- | :---------------------------- | :--------------------------------------------------------------------------------- | :----------------------------------------------------- |
| 読む人 (未ログインを含む)         | 出さない                      | -                                                                                  | -                                                      |
| 編集用トークンを持つ人            | 「編集」と「⋯」               | 同時編集、管理用URLをコピー、アカウントに保存 (保存の前だけ)、履歴の保存の切り替え | 「あなたが作成」。保存した後は「アカウント所有」も出す |
| ログイン中の所有者                | 「編集」と「⋯」               | 同時編集、履歴の保存の切り替え                                                     | 「あなたが所有」                                       |
| 本文更新用トークンを持つ人        | 「編集」と「⋯」               | 同時編集だけ                                                                       | 「編集権限あり」                                       |
| フォルダの管理者 (所有者でない人) | 「⋯」だけ。整理と削除を入れる | -                                                                                  | -                                                      |

| 条件                                     | 出すもの                                                                                            |
| :--------------------------------------- | :-------------------------------------------------------------------------------------------------- |
| 公開した直後の1回だけ                    | `View_PublishedNotice`。匿名の公開では、管理用URLのコピーを付ける                                   |
| 期限まで3日以内                          | `View_Meta` の残り時間に、黄の枠を付ける                                                            |
| 期限切れ                                 | 読む人には404の画面を出す。猶予の間の所有者とフォルダの管理者には本文を出し、赤で猶予の残りを添える |
| 履歴を保存する文書                       | `View_Tabs`。それ以外の文書では出さない                                                             |
| 見出し (h1からh3) が2つ以上ある          | `View_Outline`。変更履歴のタブの間は隠す                                                            |
| 限定公開か保護されたフォルダに入っている | `View_Folder` を出さない。公開範囲も、文書自身がパスコード保護の場合を除いて出さない                |

## 共通部分

| ID                       | 設計書                                               | この画面での役割                                                                                      |
| :----------------------- | :--------------------------------------------------- | :---------------------------------------------------------------------------------------------------- |
| `Shared_Header`          | [page-frame.md](../shared/page-frame.md)             | 弱いつながり。読み終えた人の移動先にする                                                              |
| `Shared_Footer`          | [page-frame.md](../shared/page-frame.md)             | 独立                                                                                                  |
| `Shared_Passcode`        | [passcode.md](../shared/passcode.md)                 | 解錠の前の主役。成功したら画面を読み直す                                                              |
| `Shared_DocumentActions` | [document-actions.md](../shared/document-actions.md) | 「⋯」の中身。整理と延長の後は、画面を読み直してタイトルの周りの表示を変える。削除の後はマイ文書へ移る |
| `Shared_BotCheck`        | [bot-check.md](../shared/bot-check.md)               | 通報のモーダルに出す。済むまで通報の送信を止める                                                      |
| `Shared_Modal`           | [modal.md](../shared/modal.md)                       | 通報、ログインの案内、履歴の保存の切り替えに使う                                                      |

## 状態: 解錠の前

### 優先度

| 順位 | ID                | 要素                                              | 見せる目的                                   | 目立ち方 |
| :--- | :---------------- | :------------------------------------------------ | :------------------------------------------- | :------- |
| 1    | `Shared_Passcode` | パスコードの解錠                                  | 読むために要るものを、1つに絞って伝える      | 強       |
| 2    | `View_LockReason` | フォルダが原因という文 (フォルダの保護のときだけ) | 文書ではなく、フォルダのパスコードだと伝える | 弱       |
| 3    | `View_Report`     | 規約違反を通報                                    | 中身を読めない人にも、通報の手段を残す       | 弱       |

### 全体の流れ

```mermaid
flowchart TD
  Start(["画面を開く"])
  Shared_Header["共通: ヘッダー"]
  View_LockReason["フォルダが原因という文"]
  Shared_Passcode["共通: パスコードの解錠"]
  View_Report["規約違反を通報"]
  View_StateReading["状態: 閲覧"]
  subgraph Independent["独立（流れの中では見られない）"]
    Shared_Footer["共通: フッター"]
  end

  Start -->|"中央の枠の大きさに引かれる"| Shared_Passcode
  Start -->|"フォルダの保護: 上の文から読み始める"| View_LockReason
  Start -.->|"別の画面が目的: 上端を見る"| Shared_Header
  View_LockReason -->|"フォルダのパスコードが要ると分かり、すぐ下を見る"| Shared_Passcode
  Shared_Passcode -.->|"不審な文書だと感じる: 下へ読み進める"| View_Report
  View_Report -->|"自分には不要と分かり、解錠の作業に戻る"| Shared_Passcode
  Shared_Passcode ==>|"解除して閲覧する"| View_StateReading

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  class Shared_Header,Shared_Passcode,Shared_Footer shared
  class Shared_Passcode primary
```

### 重要な領域

- 成功したら画面を読み直し、閲覧の先頭から見せる。公開直後の案内は、読み直した後に出す
- 読み直しても保護されたままなら、認証が保たれなかったことを、失敗の理由の場所に出す

### 画面幅による違い

なし。どの幅でも1列で、`View_LockReason`、`Shared_Passcode`、`View_Report` の順に読み、Tabも同じ順に移る。

### 仮説

| 流れ                                  | 種類 | 仮説                                       | もとにした傾向 | 外れると見直すもの       |
| :------------------------------------ | :--- | :----------------------------------------- | :------------- | :----------------------- |
| `View_LockReason` → `Shared_Passcode` | 狙い | 文書ではなく、フォルダのパスコードを入れる | 近さ           | 文の位置と、名前の見せ方 |

## 状態: 閲覧

### 優先度

| 順位 | ID                     | 要素                                 | 見せる目的                                           | 目立ち方                              |
| :--- | :--------------------- | :----------------------------------- | :--------------------------------------------------- | :------------------------------------ |
| 1    | `View_Body`            | 本文                                 | 読ませる。画面の主役                                 | 中 (面積は最大。地の色や枠は付けない) |
| 2    | `View_Title`           | タイトル                             | 何の文書かを伝え、本文へ導く                         | 強 (最も大きい文字)                   |
| 3    | `View_PublishedNotice` | 公開直後の案内 (本人に1回だけ)       | 公開できたと伝え、URLを配らせ、管理用URLを控えさせる | 中 (灰色の面)                         |
| 4    | `View_Meta`            | 公開日、期限、公開範囲、自分との関係 | いつまで読めるか、誰が読めるかを確かめさせる         | 弱 (期限が近い黄と、期限切れの赤は中) |
| 5    | `View_Outline`         | 目次                                 | 長い文書で、読みたい所へ移らせる                     | 弱                                    |
| 6    | `View_PinnedBar`       | 固定したタイトル                     | 途中でも、何の文書かを確かめさせる                   | 弱                                    |
| 7    | `View_CopyUrl`         | URLをコピー                          | 共有したい人に、すぐ見つけさせる                     | 強 (画面で唯一の青い地)               |
| 8    | `View_Download`        | ダウンロード                         | 持ち出したい人に選ばせる                             | 中                                    |
| 9    | `View_Manage`          | 「編集」と「⋯」                      | 権限を持つ人に、管理の入口を示す                     | 中                                    |
| 10   | `View_Tabs`            | 「本文」と「変更履歴」               | 前の版との違いを知りたい人に開かせる                 | 弱 (選択中の青い線だけが中)           |
| 11   | `View_Folder`          | 所属するフォルダ                     | 同じまとまりの、ほかの文書へ移らせる                 | 弱                                    |
| 12   | `View_Report`          | 規約違反を通報                       | 読んで問題を感じた人に、手段を示す                   | 弱                                    |

`View_CopyUrl` は、本文より下の順位でも色で目を引く。Markdownを手軽に共有できることがこのサービスの強みなので、意図して目立たせる。次の図の点線のとおり、読みに来た人も一度は引かれるが、慣れた人はすぐ本文に移ると考えて受け入れる。色を少し弱めてもよいが、操作の行で最も目立つボタンのままにする。

### 全体の流れ

#### 1280px以上 (目次は本文の右)

```mermaid
flowchart TD
  Start(["画面を開く"])
  Shared_Header["共通: ヘッダー"]
  View_PublishedNotice["公開直後の案内"]
  View_Folder["所属するフォルダ"]
  View_Title["タイトル"]
  View_Meta["公開日、期限、公開範囲"]
  View_CopyUrl["URLをコピー"]
  View_Download["ダウンロード"]
  View_Manage["編集と「⋯」"]
  View_Tabs["本文と変更履歴のタブ"]
  View_Outline["目次"]
  View_Body["本文"]
  View_Report["規約違反を通報"]
  subgraph Independent["独立（流れの中では見られない）"]
    Shared_Footer["共通: フッター"]
  end

  Start -->|"文字の大きさに引かれる"| View_Title
  Start -->|"公開した直後: 先頭の面から読み始める"| View_PublishedNotice
  Start -.->|"別の画面が目的: 上端を見る"| Shared_Header
  View_PublishedNotice -->|"URLを控え、すぐ下を見る"| View_Title
  View_Title -->|"何の文書か分かり、下へ読み進める"| View_Body
  View_Title -->|"いつまで読めるか気になり、すぐ下を見る"| View_Meta
  View_Title -.->|"ほかの文書も気になり、すぐ上のフォルダに移る"| View_Folder
  View_Meta -->|"条件が分かり、本文に移る"| View_Body
  View_Meta -->|"持ち主で期限が近い: 色に引かれ、<br>右端の管理の入口に移る"| View_Manage
  View_Title -.->|"読みに来た人も、ボタンの青い色に引かれる"| View_CopyUrl
  View_CopyUrl -->|"自分には不要と分かり、読む作業に戻る"| View_Body
  View_Title -->|"持ち出したい: 押せそうな見た目に引かれる"| View_Download
  View_Title -->|"直したい: 右端の、押せそうな見た目に引かれる"| View_Manage
  View_Title -.->|"前の版との違いを知りたい: タブに移る"| View_Tabs
  View_Body -->|"知りたい所だけ読みたい: 右の目次に移る"| View_Outline
  View_Outline ==>|"項目を選び、見出しへ移動する"| View_Body
  View_Body -->|"内容に問題を感じ、最後まで下へ読み進める"| View_Report

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  class View_Body primary
  class Shared_Header,Shared_Footer shared
```

#### 1280px未満 (目次はボタンの中)

目次が最初から見えないため、タイトルの上のボタンと、固定したバーの右端のボタンから開く。ほかの流れは1280px以上と同じである。固定したタイトルで文書を確かめる流れは、1280px以上でも起きるが、この図にだけ描く。

```mermaid
flowchart TD
  Start(["画面を開く"])
  View_Title["タイトル"]
  View_OutlineButton["タイトルの上の「目次」"]
  View_Body["本文"]
  View_PinnedBar["固定したタイトルと「目次」"]
  View_Outline["目次の一覧"]
  View_CopyUrl["URLをコピー"]

  Start -->|"文字の大きさに引かれる"| View_Title
  View_Title -->|"何の文書か分かり、下へ読み進める"| View_Body
  View_Title -.->|"長い文書だと知っている: 右上の、<br>押せそうな見た目に引かれる"| View_OutlineButton
  View_OutlineButton ==>|"押す"| View_Outline
  View_Body -->|"先を知りたい: 上に固定されたバーを見る"| View_PinnedBar
  View_Body -.->|"途中で何の文書か忘れる: 上に固定された文字を見る"| View_PinnedBar
  View_PinnedBar -->|"確かめ終え、読む作業に戻る"| View_Body
  View_PinnedBar ==>|"「目次」を押す"| View_Outline
  View_Outline ==>|"項目を選んで見出しへ移動するか、Escで閉じる"| View_Body
  View_Body -->|"共有したくなり、先頭の操作の行に戻る"| View_CopyUrl

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  class View_Body primary
```

### 重要な領域

#### 公開直後の案内 (`View_PublishedNotice`)

- 共有用のURLとコピー、管理用URLのコピー (匿名の公開だけ) の順に置き、右上の「閉じる」でタイトルへ戻す
- 管理用URLはトークンを含むため、画面には出さず、コピーだけをさせる。共有しないことと、ブラウザのデータを消すと権限を失うことを添える。案内は読み直すと出ない。後から控える場合は、「⋯」の「管理用URLをコピー」を使う

#### 操作の行 (`View_CopyUrl`、`View_Download`、`View_Manage`)

```mermaid
flowchart TD
  View_Download["ダウンロード"]
  View_Manage["編集と「⋯」"]
  DownloadMenu["持ち出し方の一覧"]
  Shared_DocumentActions["共通: 文書の操作<br>（「⋯」の中身）"]
  View_LoginModal["共通: モーダル<br>ログインの案内"]
  View_RevisionModal["共通: モーダル<br>履歴の保存の切り替え"]
  Edit["編集の画面"]

  View_Download ==>|"押す"| DownloadMenu
  View_Manage ==>|"編集を押す"| Edit
  View_Manage ==>|"「⋯」を押す"| Shared_DocumentActions
  Shared_DocumentActions ==>|"未ログイン: アカウントに保存"| View_LoginModal
  Shared_DocumentActions ==>|"履歴の保存の切り替え"| View_RevisionModal
  View_LoginModal ==>|"キャンセル、Esc、背景を押す"| View_Manage
  View_RevisionModal ==>|"確定、キャンセル、Esc"| View_Manage
  DownloadMenu ==>|"選ぶ、Esc"| View_Download

  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  class Shared_DocumentActions,View_LoginModal,View_RevisionModal shared
```

- 行は1行に収める。主な操作は表に出し、管理は「⋯」に入れる
- 「ダウンロード」には、Markdownの保存、画像付きのzip (同梱できる画像がある文書だけ)、Markdownのコピー、原文の表示、印刷 / PDFを入れる
- 「URLをコピー」は、見出しや行の指定とトークンを除いたURLをコピーする
- 結果の通知は行の下の右端に重ね、本文を動かさない。失敗は、色と文で成功と区別する
- 履歴の保存をやめる確認では、履歴をすべて消して戻せないことを書く

#### 変更履歴 (`View_History`)

```mermaid
flowchart TD
  View_Tabs["「変更履歴」のタブ"]
  Versions["比較元の一覧と、比較先の選択"]
  Diff["差分"]
  Failure["失敗の理由と再試行"]

  View_Tabs ==>|"押す"| Versions
  Versions -->|"最新の版が選ばれていると分かり、下へ読み進める"| Diff
  Diff -->|"もっと前と比べたい: 上の一覧に戻る"| Versions
  Versions ==>|"版を選ぶ"| Diff
  Versions ==>|"自動: 取得に失敗"| Failure
  Failure ==>|"再試行"| Versions

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef alert fill:#fdf1d3,stroke:#b7791f,color:#3b2a06
  class Diff primary
  class Failure alert
```

- 比較元の版を一覧から選び、比較先 (最初は現在の版) との差分を読む。増えた行と減った行の数を添える
- 変更の無い行は畳み、押すと開く。1列と2列は切り替えられる
- 履歴が無い、同じ版を選んでいる、差が無い場合は、差分の場所に理由を出す

#### 本文の描画 (`View_RenderNotice`)

長い文書やブラウザで組み立てる場合は、原文を先に出し、描画を終えたら入れ替える。失敗したら原文を残し、本文の先頭の文でそう伝える。その間は、見出しが無いため目次を出さない。

#### 通報 (`View_ReportModal`)

```mermaid
flowchart TD
  View_Report["規約違反を通報"]
  Reason["共通: モーダル<br>理由と補足"]
  Shared_BotCheck["共通: ボット検証"]
  Send["通報を送信"]
  Error["失敗の理由"]

  View_Report ==>|"押す"| Reason
  Reason -->|"選び終え、下へ読み進める"| Send
  Reason -->|"検証の操作が要る: 欄の色に引かれる"| Shared_BotCheck
  Shared_BotCheck -->|"操作を終え、すぐ下を見る"| Send
  Send -->|"押せない: 検証が済んでいないと分かり、上の欄に戻る"| Shared_BotCheck
  Send ==>|"自動: 失敗（入力は残る）"| Error
  Error -->|"理由を読み、もう一度送る作業に戻る"| Send
  Send ==>|"自動: 成功（受け付けたと伝え、少し待って閉じる）"| View_Report

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  classDef alert fill:#fdf1d3,stroke:#b7791f,color:#3b2a06
  classDef loud stroke:#c2410c,stroke-width:3px
  class Send primary
  class Reason,Shared_BotCheck shared
  class Shared_BotCheck loud
  class Error alert
```

- ボット検証の欄は、このモーダルでも色とロゴで送信のボタンより目立ちうる。送信のボタンのすぐ上に置き、寄った視線を次へ流す。検証を待っている間と失敗したときは、送信のボタンの近くに理由を出す
- 通報した文書では、入口を「通報を受け付けました」という文に変え、同じブラウザから重ねて送らせない

### 画面幅による違い

IDの並びは、読む順とTabの順に一致させる。固定したバーのボタンだけは、Tabでは `View_Tabs` の次に来る。

| 幅         | 並び                                                                                                                                                                                              |
| :--------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1280px以上 | `View_PublishedNotice`、`View_Folder`、`View_Title`、`View_Meta`、`View_CopyUrl`、`View_Download`、`View_Manage`、`View_Tabs`、`View_Outline`、`View_Body`、`View_Report`                         |
| 1280px未満 | `View_PublishedNotice`、`View_Folder`、`View_OutlineButton`、`View_Title`、`View_Meta`、`View_CopyUrl`、`View_Download`、`View_Manage`、`View_Tabs`、`View_PinnedBar`、`View_Body`、`View_Report` |

| ID               | 広い幅                                          | 狭い幅                                     | 視線と操作の変化                                   |
| :--------------- | :---------------------------------------------- | :----------------------------------------- | :------------------------------------------------- |
| `View_Outline`   | 1280px以上は本文の右に固定。閉じた状態を覚える  | ボタンで開く一覧。項目を選ぶと閉じる       | 狭い幅では、目次があることに気付きにくい           |
| `View_PinnedBar` | タイトルだけ                                    | 1280px未満は、右端に「目次」を置く         | 狭い幅では、途中から目次を開ける唯一の場所になる   |
| `View_Body`      | 900px以上は、表、コード、図を文章の幅より広げる | 画面の幅に合わせ、表は横にスクロールさせる | 広い表に気付かせるため、続きがある側の端を暗くする |
| `View_Download`  | 文字と印                                        | 640px未満は印だけ                          | 読み上げの名前は残す                               |
| `View_Manage`    | 「編集」と「⋯」                                 | 374px以下は、「編集」も印だけ              | 同上                                               |
| `View_History`   | 1列と2列を選べる。文章の幅より広げる            | 2列に足りない幅では1列だけ。版の日時を隠す | 日時は比較先の選択で確かめられる                   |

### 仮説

| 流れ                                               | 種類 | 仮説                                                    | もとにした傾向   | 外れると見直すもの            |
| :------------------------------------------------- | :--- | :------------------------------------------------------ | :--------------- | :---------------------------- |
| `View_Title` → `View_Body`                         | 狙い | 操作の行を読み飛ばし、本文から読む                      | 大きさ、読む向き | 操作の行の量と位置            |
| `View_Title` → `View_CopyUrl`                      | 予想 | 読みに来た人も青いボタンに引かれるが、すぐ本文に移る    | 色               | ボタンの色の強さ              |
| `View_PublishedNotice` → `View_Title` (匿名の公開) | 狙い | 閉じる前に、管理用URLを控える                           | 近さ             | 案内の順番と、管理用URLの説明 |
| `View_Meta` → `View_Manage`                        | 狙い | 期限が近いと気付いた持ち主が、「⋯」に延長があると考える | 色、次の作業     | 延長の置き場所                |
| `View_Body` → `View_PinnedBar` (1280px未満)        | 狙い | 途中から、固定したバーの「目次」に気付く                | 固定             | バーのボタンの見た目          |

## 状態: 表示できない

### 優先度

| 順位 | ID            | 要素                                         | 見せる目的                             | 目立ち方 |
| :--- | :------------ | :------------------------------------------- | :------------------------------------- | :------- |
| 1    | `View_Status` | 読み込み中か、見つからないか、失敗したかの文 | 待てばよいか、別の行動が要るかを伝える | 中       |
| 2    | `View_Retry`  | 再試行 (取得の失敗だけ)                      | 一時的な失敗から戻らせる               | 強       |
| 3    | `View_Home`   | トップページへ戻る (読み込み中は出さない)    | 行き止まりにしない                     | 中       |

### 全体の流れ

```mermaid
flowchart TD
  Start(["画面を開く"])
  Shared_Header["共通: ヘッダー"]
  View_Status["状況の文"]
  View_Retry["再試行"]
  View_Home["トップページへ戻る"]
  View_StateReading["状態: 閲覧"]
  subgraph Independent["独立（流れの中では見られない）"]
    Shared_Footer["共通: フッター"]
  end

  Start -->|"ほかに何も無く、中央の文から読み始める"| View_Status
  Start -.->|"別の画面が目的: 上端を見る"| Shared_Header
  View_Status ==>|"自動: 取得に成功"| View_StateReading
  View_Status -->|"失敗と分かり、すぐ下を見る"| View_Retry
  View_Status -->|"見つからないと分かり、すぐ下を見る"| View_Home
  View_Retry ==>|"押す"| View_Status
  View_Retry -->|"何度も失敗する: 諦めて、下のリンクに移る"| View_Home

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  class View_Status primary
  class Shared_Header,Shared_Footer shared
```

### 重要な領域

なし。文とボタンだけで、途中で割り込むものが無い。

### 画面幅による違い

なし。どの幅でも中央の1列で、`View_Status`、`View_Retry`、`View_Home` の順に読み、Tabも同じ順に移る。

### 仮説

なし。見るものが1つの文に限られ、配置の案が分かれない。

## 操作

整理、延長、削除のモーダルの中の操作は [document-actions.md](../shared/document-actions.md) に書く。

| 操作                                                     | 受け付けない条件                                | 結果                                                                     | 次に見せるもの             | フォーカス                                              |
| :------------------------------------------------------- | :---------------------------------------------- | :----------------------------------------------------------------------- | :------------------------- | :------------------------------------------------------ |
| `Shared_Passcode` でパスコードを送る (成功)              | [passcode.md](../shared/passcode.md) のとおり   | 画面を読み直し、閲覧へ移る                                               | タイトルと本文             | 読み直した画面の初期値                                  |
| `View_PublishedNotice` の「閉じる」を押す                | -                                               | 案内を消す                                                               | タイトル                   | タイトル                                                |
| `View_CopyUrl` か、`View_PublishedNotice` のコピーを押す | -                                               | URLをコピーし、成功か失敗を通知する                                      | 結果の通知                 | 押したボタン                                            |
| `View_Download` を押し、項目を選ぶ                       | zipかMarkdownの作成中は、保存の項目を選べない   | 保存、コピー、別のタブでの原文の表示、印刷のどれかを行う                 | 結果の通知                 | 「ダウンロード」                                        |
| `View_Manage` の「編集」を押す                           | -                                               | 編集の画面へ移る                                                         | 本文の入力欄               | 移動先の初期値                                          |
| 「⋯」で「アカウントに保存」を選ぶ (ログイン中)           | 保存中                                          | 文書をアカウントに結び付け、この項目を消す                               | 結果の通知                 | 「⋯」                                                   |
| 「⋯」で「アカウントに保存」を選ぶ (未ログイン)           | -                                               | `View_LoginModal` を開く。ログインすると、この画面へ戻る                 | ログイン先の選択           | 最初のログインのリンク                                  |
| 「⋯」で履歴の保存の切り替えを選び、確定する              | 送信中                                          | `View_Tabs` を足すか消し、結果をその場所に出す。やめると履歴をすべて失う | 結果の文                   | 「⋯」。確認を開いたときは、やめる場合だけ「キャンセル」 |
| 整理か延長を確定する (成功)                              | -                                               | 画面を読み直す                                                           | 新しいフォルダ、タグ、期限 | 読み直した画面の初期値                                  |
| 削除を確定する (成功)                                    | -                                               | マイ文書へ移る。「戻る」でこの画面には戻れない                           | マイ文書の一覧             | 移動先の初期値                                          |
| `View_Tabs` を押す、左右の矢印                           | -                                               | 本文と変更履歴を入れ替える                                               | 入れ替えた中身             | 押したタブ                                              |
| `View_History` で版、比較先、列の数を選ぶ                | 2列は、幅が足りない間。理由をボタンの近くに出す | 差分を計算し直す                                                         | 差分                       | 選んだ要素                                              |
| `View_History` の「再試行」を押す                        | -                                               | 取得をやり直す                                                           | 版の一覧か、失敗の理由     | 成功なら版の一覧、失敗なら「再試行」                    |
| `View_Outline` の項目を選ぶ                              | -                                               | 見出しへ移動し、色を付けて示す。狭い幅では一覧を閉じる                   | 選んだ見出し               | 選んだ見出し                                            |
| `View_OutlineButton` で開いた一覧でEsc                   | -                                               | 一覧を閉じる。画面の位置は変えない                                       | 読んでいた場所             | 「目次」                                                |
| 「本文の後へ」を選ぶ (Tabで現れる、キーボード向け)       | -                                               | 本文を飛ばす                                                             | `View_Report`              | 本文の後の欄                                            |
| 本文の図の「拡大」を押す                                 | -                                               | 図を画面全体に出す。閉じるボタンかEscで戻る                              | 図                         | 閉じるボタン。閉じたら「拡大」                          |
| `View_Report` を押す                                     | 通報した後                                      | `View_ReportModal` を開く。閉じると入力を失う。背景を押しても閉じる      | 理由の選択                 | 閉じるボタン。閉じたら `View_Report`                    |
| 「通報を送信」を押す (成功)                              | 検証が済むまでと、送信中                        | 受け付けたことを伝え、少し待って閉じる                                   | 受け付けたという文         | 受け付けたという文。閉じたら `View_Report` の文         |
| 「通報を送信」を押す (失敗)                              | 同上                                            | 理由を出し、入力を残す                                                   | 失敗の理由                 | 失敗の理由                                              |
| `View_Retry` を押す                                      | 読み込み中                                      | 文書を取得し直す                                                         | `View_Status`              | `View_Status`                                           |

## 未対応

幅1280pxと390pxの画面で確かめ、配置は境目の幅でも見た。取得と送信の失敗、フォルダの管理者、ブラウザで組み立てる画面は、応答を代用した。

| 対象                             | 目指す形                                                               | 今の実装                                                                                                                                                                           |
| :------------------------------- | :--------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 期限が近い印の範囲               | 残り3日以内                                                            | 残り24時間未満                                                                                                                                                                     |
| 失敗の通知                       | 失敗だと、色と印で分かる                                               | 「コピーに失敗しました。」も成功と同じ緑で出る。失敗したときも、「URLをコピー」の印が完了の印に変わる                                                                              |
| 解錠が保たれない場合             | 理由を出す                                                             | 何も示さずに、入力の空いた解錠の画面へ戻る                                                                                                                                         |
| 通報と履歴の操作の後のフォーカス | 「操作」の表のとおり                                                   | 通報の送信の後 (成功と失敗) と、履歴の「再試行」の後に、どの要素にも残らない                                                                                                       |
| 640px未満の押せる範囲            | 高さ44px以上                                                           | フォルダのリンクと「規約違反を通報」が16px、図のボタンが23px、履歴の列の切り替えが24px、比較先と「再試行」が30px、版の行が37px、通報のモーダルが28〜32px、ログインの案内が16〜36px |
| 文字の大きさ                     | 12px以上                                                               | 図のボタンと見出し、履歴の実行者と注記が11px、通報の文字数が10px                                                                                                                   |
| マウスを重ねないと読めない説明   | 近くの文で伝える                                                       | 2列を選べない理由と、期限切れの文書の猶予の扱いが、マウスを重ねたときの説明にしか無い                                                                                              |
| 「⋯」の項目の順                  | 整理、延長、この画面だけの項目、削除                                   | 「同時編集」が、整理と延長の間に入る                                                                                                                                               |
| 通報のボット検証                 | 待っている間と失敗の理由を、送信のボタンの近くに出す                   | 送信のボタンが押せないだけで、理由の文が無い                                                                                                                                       |
| `View_RevisionModal` のボタン    | 文字を折り返さない                                                     | 390pxで「キャンセル」と確定のボタンが2行になり、1文字だけの行ができる                                                                                                              |
| `View_StateUnavailable`          | 失敗には「再試行」を出す。読み込み中は「トップページへ戻る」を出さない | 失敗しても「トップページへ戻る」だけで、読み込み中にも同じリンクが出る                                                                                                             |
| 色、影、角丸                     | `DESIGN.md` の役割の名前を使い、青のほかの強調色を使わない             | 本文、変更履歴、通報とログインのモーダルに標準の色と別の角丸が残る。Discordのリンクは紫の文字で、地との差も足りない                                                                |
