# 公開 (`/`)

書き方と図の記号は [README.md](../README.md) にある。

## 概要

- **目的**: 手元のMarkdownと画像を受け付け、条件を決めて公開する
- **最初に見せるもの**: ファイルを受け付ける場所
- **主な操作**: 公開する
- **実装の入口**: `src/pages/index.astro`、`src/components/dropzone/DropZoneContainer.tsx`

## 状態

| ID                | 名前   | 条件                        |
| :---------------- | :----- | :-------------------------- |
| `Home_StateEmpty` | 選択前 | 受け付けたファイルが無い    |
| `Home_StateReady` | 選択後 | Markdownか添付が1件以上ある |

公開中 (`Home_Publishing`) は配置が変わらないため、選択後に含める。

```mermaid
flowchart LR
  Home_StateEmpty["選択前"]
  Home_StateReady["選択後"]
  Home_Publishing["公開中<br>（選択後の配置のまま）"]
  Viewer["閲覧ページ<br>（/p/:id）"]

  Home_StateEmpty ==>|"ファイルをドロップか選択"| Home_StateReady
  Home_StateReady ==>|"選び直す"| Home_StateEmpty
  Home_StateReady ==>|"公開する"| Home_Publishing
  Home_Publishing ==>|"自動: 失敗（入力は残る）"| Home_StateReady
  Home_Publishing ==>|"自動: 成功"| Viewer
  Viewer ==>|"ブラウザの「戻る」"| Home_StateEmpty
```

### 出し分け

どちらの状態でも、該当する案内 (`Home_Notices`) を本文の先頭に出す。

| 条件                           | 出すもの                                                          | 公開                                                 |
| :----------------------------- | :---------------------------------------------------------------- | :--------------------------------------------------- |
| ログインに失敗して戻った       | 失敗の理由と、ログインの画面へのリンク                            | 止めない                                             |
| 匿名の公開が禁止で、未ログイン | ログインの案内とボタン                                            | 止める                                               |
| 公開先のフォルダが限られている | 選べるフォルダへのリンク                                          | フォルダを選ぶまで止める                             |
| 匿名の公開が許可されている     | 悪質な文書を削除するという注意 (先頭ではなく、各状態で決めた位置) | 止めない                                             |
| 未ログイン                     | 有効期限に「無期限」を出さず、ログインで選べると示す              | 止めない                                             |
| URLで投稿先が指定されている    | 選択前は投稿先の名前、選択後は投稿先の欄を開く                    | 確認中だけ止める。指定に失敗しても止めず、失敗を示す |

## 共通部分

| ID                   | 設計書                                     | この画面での役割                                                                                     |
| :------------------- | :----------------------------------------- | :--------------------------------------------------------------------------------------------------- |
| `Shared_Header`      | [page-frame.md](../shared/page-frame.md)   | 弱いつながり。ほかの画面への移動に使う。選択後の右の列は、この下に固定する                           |
| `Shared_Footer`      | [page-frame.md](../shared/page-frame.md)   | 独立。規約を確かめたい人だけが見る                                                                   |
| `Shared_Destination` | [destination.md](../shared/destination.md) | 選択後に出す。通常は閉じた任意の欄。公開先のフォルダが限られる場合は開いて出し、選ぶまで公開を止める |
| `Shared_BotCheck`    | [bot-check.md](../shared/bot-check.md)     | 選択後に出す。済むまで公開を止める                                                                   |
| `Shared_Modal`       | [modal.md](../shared/modal.md)             | 不足画像の追加と、フォルダの作成に使う                                                               |

## 状態: 選択前

### 優先度

| 順位 | ID                   | 要素                          | 見せる目的                                   | 目立ち方      |
| :--- | :------------------- | :---------------------------- | :------------------------------------------- | :------------ |
| 1    | `Home_DropZone`      | 受け付ける場所                | 何をすればよいかを、すぐに分からせる         | 強            |
| 2    | `Home_Notices`       | 先頭の案内 (該当する場合だけ) | 公開を止める条件や失敗を、先に知らせる       | 強 (黄の面)   |
| 3    | `Home_Lead`          | 説明文1段落                   | 初めての人に、公開まで済むサービスだと伝える | 弱            |
| 4    | `Home_Formats`       | 対応する形式と上限            | 選ぶ前に、使えるファイルかを確かめさせる     | 弱            |
| 5    | `Home_AnonymousNote` | 匿名の公開の注意              | 削除されうることを、公開の前に知らせる       | 中 (赤い文字) |

見出し (h1) は読み上げと検索のために置き、画面には出さない。

### 全体の流れ

```mermaid
flowchart TD
  Start(["画面を開く"])
  Shared_Header["共通: ヘッダー"]
  Home_Notices["先頭の案内"]
  Home_Lead["説明文"]
  Home_DropZone["受け付ける場所"]
  Home_Formats["対応する形式と上限"]
  Home_AnonymousNote["匿名の公開の注意"]
  Home_StateReady["状態: 選択後"]
  subgraph Independent["独立（流れの中では見られない）"]
    Shared_Footer["共通: フッター"]
  end

  Start -->|"初めて: 何ができるか知りたくて、<br>先頭の文から読み始める"| Home_Lead
  Start -->|"使い慣れている: 枠の大きさに引かれる"| Home_DropZone
  Start -->|"案内がある: 先頭の枠の色に引かれる"| Home_Notices
  Start -.->|"別の画面が目的: 上端を見る"| Shared_Header
  Home_Lead -->|"使い方が分かり、すぐ下の大きな枠に移る"| Home_DropZone
  Home_Notices -->|"事情が分かり、下の大きな枠に移る"| Home_DropZone
  Home_DropZone -->|"使えるファイルか不安: 枠の中で、すぐ下を見る"| Home_Formats
  Home_Formats -->|"使えると分かり、選ぶ作業に戻る"| Home_DropZone
  Home_DropZone -->|"枠のすぐ下の赤い色に引かれる"| Home_AnonymousNote
  Home_AnonymousNote -->|"承知して、選ぶ作業に戻る"| Home_DropZone
  Home_DropZone ==>|"ドロップか選択"| Home_StateReady

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  classDef alert fill:#fdf1d3,stroke:#b7791f,color:#3b2a06
  class Home_DropZone primary
  class Shared_Header,Shared_Footer shared
  class Home_Notices alert
```

### 重要な領域

受け付ける場所は、全体が1つのボタンとして働く。中の「ファイルを選択」だけを押す必要は無い。

```mermaid
flowchart LR
  Title["ここにドロップ"]
  Choose["またはファイルを選択"]
  Dragging["枠と地を強調"]
  Dialog["OSのファイル選択"]
  Home_StateReady["状態: 選択後"]

  Title -->|"ドラッグできない: 続く文字の、<br>押せそうな見た目に引かれる"| Choose
  Choose -->|"ドラッグできる: 自分には不要と分かり、<br>ドロップの案内に戻る"| Title
  Title ==>|"ファイルを重ねる"| Dragging
  Dragging ==>|"離す"| Home_StateReady
  Dragging ==>|"外へ出す"| Title
  Choose ==>|"押す、Enter、Space"| Dialog
  Dialog ==>|"決定"| Home_StateReady
  Dialog ==>|"取り消し"| Choose

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  class Title primary
```

### 画面幅による違い

| ID                   | 640px以上                          | 640px未満                                                  | 読む順とTabの順                    |
| :------------------- | :--------------------------------- | :--------------------------------------------------------- | :--------------------------------- |
| `Home_Notices`       | 本文の先頭                         | 同じ                                                       | 1番目。Tabはボタンとリンクで止まる |
| `Home_Lead`          | 中央の狭い列。案内があれば、その下 | 画面の幅いっぱい                                           | 2番目。Tabでは止まらない           |
| `Home_DropZone`      | 説明文の下                         | 同じ。ドラッグできない端末では「ファイルを選択」が主になる | 3番目                              |
| `Home_Formats`       | 受け付ける場所の中の下             | 同じ                                                       | 4番目。Tabでは止まらない           |
| `Home_AnonymousNote` | 受け付ける場所の下、中央寄せ       | 同じ                                                       | 5番目。Tabでは止まらない           |

### 仮説

| 流れ                                   | 種類 | 仮説                                         | もとにした傾向   | 外れると見直すもの             |
| :------------------------------------- | :--- | :------------------------------------------- | :--------------- | :----------------------------- |
| `Start` → `Home_DropZone`              | 予想 | 使い慣れた人は、説明文を読まずに枠へ移る     | 大きさ           | 説明文と枠の順番、説明文の長さ |
| `Title` → `Choose`                     | 狙い | ドラッグできない人が、ファイルの選択に気付く | 押せそうな見た目 | 案内の文の分け方と見た目       |
| `Home_DropZone` → `Home_AnonymousNote` | 狙い | ファイルを選ぶ前に、注意に気付く             | 色、近さ         | 注意の位置と色                 |

## 状態: 選択後

### 優先度

| 順位 | ID                   | 要素                                                        | 見せる目的                                                   | 目立ち方                        |
| :--- | :------------------- | :---------------------------------------------------------- | :----------------------------------------------------------- | :------------------------------ |
| 1    | `Home_Publish`       | 公開できるか、その理由、公開ボタン。1列では今の設定も添える | 次にすることを1つに絞る                                      | 強 (押せない間は、理由の文が中) |
| 2    | `Home_Problems`      | ファイルの問題、未解決の画像                                | 公開を止めている原因を直させる                               | 強 (黄の面)                     |
| 3    | `Home_Notices`       | 先頭の案内 (ログイン、公開先の制限など。該当する場合だけ)   | 公開を止める条件を知らせ、ログインやフォルダ選びへ向かわせる | 強 (黄の面)                     |
| 4    | `Home_Received`      | 受け付けた内容 (ファイル構成、プレビュー)                   | 正しいファイルかを確かめさせる                               | 中                              |
| 5    | `Home_Settings`      | 公開範囲、パスコード、有効期限                              | 誰にいつまで見せるかを決めさせる                             | 中                              |
| 6    | `Shared_BotCheck`    | ボット検証                                                  | 操作が要る場合だけ気付かせる                                 | 強 (出ている間。印、ロゴ、枠)   |
| 7    | `Shared_Destination` | 投稿先とタグ (通常は任意)                                   | 整理したい人にだけ開かせる                                   | 弱                              |
| 8    | `Home_Append`        | ファイルを追加                                              | 足りないファイルを補わせる                                   | 弱                              |
| 9    | `Home_Notes`         | 匿名の公開の注意、期限を過ぎた後の扱い                      | 公開の前に条件を確かめさせる                                 | 中 (赤い文字)                   |

#### 避けられない目立ち

| ID                | 変えられない理由                          | 目立つとき         | 視線への影響                                                                          | 受け止め方                                                                                                                                       |
| :---------------- | :---------------------------------------- | :----------------- | :------------------------------------------------------------------------------------ | :----------------------------------------------------------------------------------------------------------------------------------------------- |
| `Shared_BotCheck` | Turnstileの部品で、色とロゴを変えられない | 操作が要る場合だけ | 公開の設定より先に見られうる。「成功しました!」を、公開できるという意味に取り違えうる | 操作が要らない人には出さない。出す場合は公開ボタンのすぐ上に置き、寄った視線を `Home_Publish` へ流す。公開できるかは `Home_Publish` の文で伝える |

### 全体の流れ

#### 900px以上 (2列)

左の列で内容を確かめ、右の列で条件を決めて公開する。

```mermaid
flowchart TD
  Start(["ファイルを選ぶ"])
  Shared_Header["共通: ヘッダー"]
  Home_Notices["先頭の案内"]
  Home_Received["受け付けた内容"]
  Home_Problems["問題の案内"]
  Shared_Destination["共通: 投稿先とタグ（通常は任意）"]
  Home_Append["ファイルを追加"]
  Home_Settings["公開の設定"]
  Shared_BotCheck["共通: ボット検証"]
  Home_Publish["公開できるかと公開ボタン"]
  Home_Notes["注意と期限後の扱い"]
  Home_StateEmpty["状態: 選択前"]
  Viewer["閲覧ページ"]
  subgraph Independent["独立（流れの中では見られない）"]
    Shared_Footer["共通: フッター"]
  end

  Start -->|"左上の見出しから読み始める"| Home_Received
  Home_Received -->|"画像が未解決: 案内の黄色に引かれる"| Home_Problems
  Home_Received -->|"内容に納得: 右上の枠に移る"| Home_Settings
  Home_Received -->|"検証の操作が要る: 右に現れる欄の色に引かれる"| Shared_BotCheck
  Home_Received -->|"整理したい: 下へ読み進める"| Shared_Destination
  Home_Received -.->|"別の画面が目的: 上端を見る"| Shared_Header
  Home_Problems ==>|"画像を追加し、内容の確認に戻る"| Home_Received
  Shared_Destination -->|"足りないファイルに気付き、すぐ下を見る"| Home_Append
  Shared_Destination -->|"決め終え、左の列の下から右上に移る"| Home_Settings
  Home_Append ==>|"追加し、内容の確認に戻る"| Home_Received
  Home_Settings -->|"決め終え、すぐ下を見る"| Home_Publish
  Shared_BotCheck -->|"操作を終え、すぐ下を見る"| Home_Publish
  Home_Publish -->|"押せない: 理由を読み、左の黄色の面に戻る"| Home_Problems
  Home_Publish -->|"押す前に、すぐ下の赤い色に引かれる"| Home_Notes
  Home_Notes -->|"承知して、公開の作業に戻る"| Home_Publish
  Start -.->|"案内がある: 上の枠の色に引かれる"| Home_Notices
  Home_Publish -->|"ログインが要る: 理由を読み、上の案内に戻る"| Home_Notices
  Home_Notices ==>|"ログインして戻るか、フォルダのリンクを押す<br>（選んだファイルは消える）"| Home_StateEmpty
  Home_Notices -->|"公開を止める案内ではない: 内容の確認に戻る"| Home_Received
  Home_Notices -->|"公開先が限られると分かる: 左下の欄に移る"| Shared_Destination
  Home_Publish -->|"Markdownが無い: 理由を読み、左の追加の欄に戻る"| Home_Append
  Home_Publish -->|"投稿先の不足や誤り: 理由を読み、左の欄に戻る"| Shared_Destination
  Home_Publish -->|"パスコードが短い: 理由を読み、上の設定に戻る"| Home_Settings
  Home_Publish -->|"検証の失敗: 理由を読み、上の欄に戻る"| Shared_BotCheck
  Home_Received ==>|"違うファイルと気付く: 選び直す"| Home_StateEmpty
  Home_Publish ==>|"公開する"| Viewer

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  classDef alert fill:#fdf1d3,stroke:#b7791f,color:#3b2a06
  classDef loud stroke:#c2410c,stroke-width:3px
  class Home_Publish primary
  class Shared_Header,Shared_Destination,Shared_BotCheck,Shared_Footer shared
  class Shared_BotCheck loud
  class Home_Notices,Home_Problems alert
```

#### 900px未満 (1列)

上から順に読む流れと、下端に固定した公開ボタンへ直接移る流れの2つがある。後者では、公開の設定の欄と注意を見落とす。そのため、今の公開範囲と有効期限を公開ボタンの近くに添える。

```mermaid
flowchart TD
  Start(["ファイルを選ぶ"])
  Shared_Header["共通: ヘッダー"]
  Home_Notices["先頭の案内"]
  Home_Received["受け付けた内容"]
  Home_Problems["問題の案内"]
  Shared_Destination["共通: 投稿先とタグ（通常は任意）"]
  Home_Append["ファイルを追加"]
  Home_Settings["公開の設定"]
  Shared_BotCheck["共通: ボット検証"]
  Home_Publish["公開できるかと公開ボタン"]
  Home_Notes["注意と期限後の扱い"]
  Home_StateEmpty["状態: 選択前"]
  Viewer["閲覧ページ"]
  subgraph Independent["独立（流れの中では見られない）"]
    Shared_Footer["共通: フッター"]
  end

  Start -->|"上端の見出しから読み始める"| Home_Received
  Start -->|"下端に固定されたボタンに気付く"| Home_Publish
  Home_Received -->|"画像が未解決: 案内の黄色に引かれる"| Home_Problems
  Home_Received -->|"下へ読み進める"| Shared_Destination
  Home_Received -->|"急いでいる: 設定の欄を見ずに、<br>下端のボタンに移る"| Home_Publish
  Home_Received -.->|"別の画面が目的: 上端を見る"| Shared_Header
  Home_Problems ==>|"画像を追加し、内容の確認に戻る"| Home_Received
  Shared_Destination -->|"すぐ下を見る"| Home_Append
  Home_Append ==>|"追加し、内容の確認に戻る"| Home_Received
  Home_Append -->|"すぐ下の赤い色に引かれる"| Home_Notes
  Home_Notes -->|"承知して、すぐ下を見る"| Home_Settings
  Home_Settings -->|"検証の操作が要る: すぐ下の欄の色に引かれる"| Shared_BotCheck
  Home_Settings -->|"決め終え、下端のボタンに移る"| Home_Publish
  Shared_BotCheck -->|"操作を終え、下端のボタンに移る"| Home_Publish
  Home_Publish -->|"添えた設定が意図と違う: 決め直しに戻る"| Home_Settings
  Home_Publish -->|"押せない: 理由を読み、上の黄色の面に戻る"| Home_Problems
  Home_Publish ==>|"検証待ち、検証の失敗: 「検証の欄へ」を押す"| Shared_BotCheck
  Start -.->|"案内がある: 上の枠の色に引かれる"| Home_Notices
  Home_Publish -->|"ログインが要る: 理由を読み、上の案内に戻る"| Home_Notices
  Home_Notices ==>|"ログインして戻るか、フォルダのリンクを押す<br>（選んだファイルは消える）"| Home_StateEmpty
  Home_Notices -->|"公開を止める案内ではない: 内容の確認に戻る"| Home_Received
  Home_Notices -->|"公開先が限られると分かる: 下の欄に移る"| Shared_Destination
  Home_Publish -->|"Markdownが無い: 理由を読み、上の追加の欄に戻る"| Home_Append
  Home_Publish -->|"投稿先の不足や誤り: 理由を読み、上の欄に戻る"| Shared_Destination
  Home_Publish -->|"パスコードが短い: 理由を読み、上の設定に戻る"| Home_Settings
  Home_Received ==>|"違うファイルと気付く: 選び直す"| Home_StateEmpty
  Home_Publish ==>|"公開する"| Viewer

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  classDef alert fill:#fdf1d3,stroke:#b7791f,color:#3b2a06
  classDef loud stroke:#c2410c,stroke-width:3px
  class Home_Publish primary
  class Shared_Header,Shared_Destination,Shared_BotCheck,Shared_Footer shared
  class Shared_BotCheck loud
  class Home_Notices,Home_Problems alert
```

### 重要な領域

#### ファイル構成とプレビュー (`Home_Received`)

2つのタブで切り替える。ファイル構成 (`Home_FileList`) は足りないファイルが無いか、プレビュー (`Home_Preview`) は本文と画像の位置が正しいかを確かめるために使う。最初はファイル構成を出す。

```mermaid
flowchart TD
  Start(["ファイルを選ぶ"])
  Home_FileList["ファイル構成<br>（Markdown、添付の一覧）"]
  Home_Preview["プレビュー<br>（タイトル、本文、画像）"]
  Unresolved["本文の中の未解決画像"]
  Home_Problems["問題の案内"]
  Home_Settings["公開の設定"]

  Start -->|"見出しのすぐ下を見る"| Home_FileList
  Home_FileList -->|"ファイル名と件数だけで納得し、設定に移る"| Home_Settings
  Home_FileList ==>|"見た目が不安: 「プレビュー」を押す"| Home_Preview
  Home_Preview -->|"見た目に納得し、設定に移る"| Home_Settings
  Home_Preview -->|"画像が未解決: 本文の中の黄色に引かれる"| Unresolved
  Unresolved -->|"足りない画像が分かり、上の案内に戻る"| Home_Problems
  Home_Preview ==>|"添付を外したい、本文を選び直したい:<br>「ファイル構成」を押す"| Home_FileList

  classDef alert fill:#fdf1d3,stroke:#b7791f,color:#3b2a06
  class Unresolved,Home_Problems alert
```

- 問題の案内はタブの上に置き、どちらのタブでも見えるようにする
- プレビューは配置を確かめるための簡易な表示で、コードの色分けや数式は閲覧ページと異なる

#### 未解決の画像 (`Home_Problems`)

本文が参照する画像が見つからない場合と、同じ名前の候補が複数ある場合に出す。直すか、リンク切れを承知で進むかを選ばせる。

```mermaid
flowchart TD
  Home_Problems["未解決の画像の件数"]
  Home_MissingModal["共通: モーダル<br>不足画像の一覧と追加"]
  Home_Consent["リンク切れのまま<br>公開することを許可"]
  Home_Publish["公開できるかと公開ボタン"]

  Home_Problems ==>|"不足画像を追加する"| Home_MissingModal
  Home_MissingModal ==>|"一部を追加、候補を選ぶ"| Home_MissingModal
  Home_MissingModal ==>|"自動: すべて解決し、閉じる"| Home_Publish
  Home_MissingModal ==>|"閉じる、Esc"| Home_Problems
  Home_Problems -->|"画像が手元に無い: 進む方法を探し、<br>下へ読み進める"| Home_Consent
  Home_Consent ==>|"チェックを入れる"| Home_Publish

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  classDef alert fill:#fdf1d3,stroke:#b7791f,color:#3b2a06
  class Home_Publish primary
  class Home_MissingModal shared
  class Home_Problems alert
```

- モーダル (`Home_MissingModal`) を開いたときは、右上の閉じるボタンにフォーカスを置く。追加の途中で誤って消さないよう、背景を押しても閉じない
- 許可した後に別の画像が未解決になったら、許可を外す

#### 公開できるかと公開ボタン (`Home_Publish`)

理由は、直す順に調べて最初の1つだけを出す。

```mermaid
flowchart TD
  Reason["止まっている理由を1つ"]
  Ready["公開できる"]
  Progress["進捗の文と割合"]
  Error["失敗の理由"]
  Viewer["閲覧ページ"]

  Reason ==>|"自動: すべて満たす"| Ready
  Ready ==>|"自動: 条件が崩れる"| Reason
  Ready ==>|"公開する"| Progress
  Progress ==>|"自動: 成功"| Viewer
  Progress ==>|"自動: 失敗"| Error
  Error ==>|"自動: 公開の条件をもう一度満たす<br>（失敗の理由は残る）"| Ready

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef alert fill:#fdf1d3,stroke:#b7791f,color:#3b2a06
  class Ready primary
  class Reason,Error alert
```

- 理由の順は、ログイン、ファイル、パスコード、投稿先、ボット検証とする
- 公開中は、ほかの入力と操作を受け付けない。画面を離れようとしたら確認を出す

### 画面幅による違い

900pxを境に、2列と1列を切り替える。IDの並びは、読む順とTabの順に一致させる。

| 幅                       | 並び                                                                                                                                                                 |
| :----------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 900px以上、2列の上       | `Home_Notices`                                                                                                                                                       |
| 900px以上、左の列        | `Home_Received`、`Home_Problems`、`Shared_Destination`、`Home_Append`                                                                                                |
| 900px以上、右の列 (固定) | `Home_Settings`、`Shared_BotCheck`、`Home_Publish`、`Home_Notes`                                                                                                     |
| 900px未満                | `Home_Notices`、`Home_Received`、`Home_Problems`、`Shared_Destination`、`Home_Append`、`Home_Notes`、`Home_Settings`、`Shared_BotCheck`、`Home_Publish` (下端に固定) |

`Home_Problems` の案内は、`Home_Received` の見出しとファイル一覧の間に置く。`Home_Consent` はファイル一覧の後に置く。

| ID                | 900px以上                                | 900px未満                                          | 視線と操作の変化                                                    |
| :---------------- | :--------------------------------------- | :------------------------------------------------- | :------------------------------------------------------------------ |
| `Home_Publish`    | 右の列の中ほど                           | 画面の下端に固定し、今の公開範囲と有効期限を添える | 1列では常に見えるが、本文の見える範囲が狭くなる。理由の文は短くする |
| `Home_Settings`   | 最初から見える                           | スクロールした先                                   | 1列では、欄を見ないまま公開できる。ボタンの近くの設定で気付かせる   |
| `Home_Preview`    | 左の列だけが長くなり、右の列は見えたまま | 長い文書では、公開の設定が遠くなる                 | 1列では、設定に着く前に下端のボタンへ移りやすい                     |
| `Shared_BotCheck` | 公開ボタンのすぐ上                       | 画面の外になりうる                                 | 1列では、理由の文から検証の欄へ移れるようにする                     |
| `Home_Notes`      | 公開ボタンの下                           | 公開の設定の前                                     | 1列では、固定した公開ボタンに着く前に注意を読める                   |

### 仮説

| 流れ                                      | 種類 | 仮説                                     | もとにした傾向 | 外れると見直すもの         |
| :---------------------------------------- | :--- | :--------------------------------------- | :------------- | :------------------------- |
| `Home_Received` → `Home_Settings` (2列)   | 狙い | 左の内容を確かめた後、右の設定に気付く   | 次の作業       | 2列の配置、設定の見出し    |
| `Home_Received` → `Shared_BotCheck` (2列) | 予想 | 検証の欄が出ると、設定より先に見る       | 色             | 検証の欄の位置と、出す時期 |
| `Home_Received` → `Home_Publish` (1列)    | 予想 | 設定の欄を見ずに、固定されたボタンへ移る | 固定、次の作業 | ボタンの固定、設定の位置   |
| `Home_Publish` → `Home_Settings` (1列)    | 狙い | ボタンに添えた設定を読み、違えば決め直す | 元の作業       | 添える内容と位置           |
| `Home_Publish` → `Home_Problems`          | 狙い | 押せない理由を読み、直す場所へ戻る       | 元の作業       | 理由の文と、案内への移り方 |

## 操作

| 操作                                                                                                                              | 受け付けない条件                         | 結果                                                                                               | 次に見せるもの                    | フォーカス                                                  |
| :-------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------- | :------------------------------------------------------------------------------------------------- | :-------------------------------- | :---------------------------------------------------------- |
| `Home_DropZone` にファイルかフォルダをドロップ。同じ結果の別の操作は、押すかEnterかSpaceでファイルを選択 (フォルダはドロップだけ) | -                                        | 選択後へ移る                                                                                       | `Home_Received`                   | `Home_Received` の見出し                                    |
| `Home_Received` のタブを押す                                                                                                      | 公開中                                   | ファイル構成とプレビューを切り替える                                                               | 切り替えた中身                    | 押したタブ                                                  |
| `Home_Received` で本文にするMarkdownを選ぶ (2件以上の場合)                                                                        | 公開中                                   | 画像の照合をやり直し、リンク切れの許可を外す                                                       | `Home_Problems` か `Home_Publish` | 選択の欄                                                    |
| `Home_Received` の添付の「外す」を押す                                                                                            | 公開中                                   | 添付を外し、照合をやり直す                                                                         | 残りの一覧                        | 次の添付の「外す」。無ければ見出し                          |
| 「選び直す」を押す                                                                                                                | 公開中                                   | 選択前へ戻る。ファイルと公開の設定を失う                                                           | `Home_DropZone`                   | `Home_DropZone`                                             |
| 「不足画像を追加する」を押す                                                                                                      | 公開中                                   | モーダルを開く                                                                                     | 不足画像の一覧                    | モーダルの閉じるボタン                                      |
| モーダルで画像を追加するか、候補を選ぶ                                                                                            | -                                        | 解決した画像を一覧から消す。残りが0件なら閉じる                                                    | 残りの一覧か `Home_Publish`       | 残りがあればモーダルの中、閉じたら `Home_Received` の見出し |
| `Shared_Destination` の見出しを押す                                                                                               | -                                        | 欄を開閉する。投稿先の指定か誤りがある場合と、必須で未選択の場合は自動で開く                       | 開いた欄                          | 押した見出し                                                |
| `Home_Settings` で「パスコード保護」を選ぶ                                                                                        | 公開中                                   | パスコードの欄を足し、長さを満たすまで公開を止める                                                 | パスコードの欄                    | 選択の欄                                                    |
| `Home_Append` にドロップか、押して選択                                                                                            | 公開中は欄を出さない                     | ファイルを足し、照合をやり直す                                                                     | `Home_Received`                   | `Home_Append`                                               |
| `Home_Notices` のログインのボタンやリンクを押す                                                                                   | -                                        | ログインへ移る。ボタンは、ログインの後に選択前へ戻る。選んだファイルと公開の設定は、確認なしで失う | ログインの画面                    | 移動先の初期値                                              |
| `Home_Notices` のフォルダのリンクを押す                                                                                           | -                                        | そのフォルダを投稿先にして開き直す。選んだファイルと公開の設定は、確認なしで失う                   | 選択前の投稿先の名前              | 移動先の初期値                                              |
| 「公開する」を押す (成功)                                                                                                         | 理由が出ている間。理由はボタンの上に出す | 閲覧ページへ移る                                                                                   | 閲覧ページのタイトル              | 移動先の初期値                                              |
| 「公開する」を押す (失敗)                                                                                                         | 同上                                     | 理由を出し、ファイルと設定を残す                                                                   | 失敗の理由                        | 失敗の理由                                                  |

## 未対応

幅1280pxと390pxの画面で確かめた。API とボット検証は代用した。

| 対象                             | 目指す形                                                        | 今の実装                                                                                                                                                                |
| :------------------------------- | :-------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 操作の後のフォーカス             | 「操作」の表のとおり                                            | ファイルの選択、添付の「外す」、「選び直す」、モーダルの自動で閉じる動作、公開の失敗の後に、フォーカスがどの要素にも残らない                                            |
| 640px未満の押せる範囲            | 高さ44px以上                                                    | タブが24px、「外す」が23px (「候補を選び直す」も同じ見た目)、「選び直す」が30px、「不足画像を追加する」が28px、案内のログインのボタンが32〜34px、フォルダのリンクが30px |
| 文字の大きさ                     | 12px以上                                                        | 対応する形式、「外す」、「候補を選び直す」、添付の状態、不足画像のモーダルの補足と候補が11px                                                                            |
| `Home_DropZone` の文             | 1〜2文字だけの行を作らない                                      | 1280pxで、フォルダの説明の最後の「す)」だけが次の行に出る                                                                                                               |
| 公開できるときの文               | 画像の有無に合う文にする                                        | 画像が無い文書でも「すべての画像が正常に解決されました」と出る                                                                                                          |
| 公開の設定の見落とし (900px未満) | 今の公開範囲と有効期限を、公開ボタンの近くに添える              | 下端の欄に設定が出ない。初期値は「全体公開」と「7日間」のため、限定公開のつもりで全体に公開しうる                                                                       |
| 投稿先の欄の見出し               | 公開先のフォルダが限られる場合は、必須だと分かる                | 見出しは「投稿先とタグ (任意)」のまま                                                                                                                                   |
| ボット検証の表示                 | 操作が要る場合だけ出す ([bot-check.md](../shared/bot-check.md)) | 常に出る。成功しても緑の印が残る                                                                                                                                        |
| `Home_Preview` のタイトル        | 1回だけ出す                                                     | 本文がタイトルと同じ見出しで始まると、続けて2回出る                                                                                                                     |
| 色と角丸                         | `DESIGN.md` の役割の名前を使う                                  | `Home_DropZone` と `Home_Received` に、標準の色と別の角丸が残っている                                                                                                   |
