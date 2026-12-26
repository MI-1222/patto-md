# 設定 (`/my`)

書き方と図の記号は [README.md](../README.md) にある。

## 概要

- **目的**: ログイン中のアカウントを確かめ、CLIやAIのアプリから文書を扱うための鍵と、同時編集で見せる表示名を管理する
- **最初に見せるもの**: アカウントとAPIトークン
- **主な操作**: トークンを発行する
- **実装の入口**: `src/pages/my/index.astro`、`src/components/my/MyPageContainer.tsx`、`src/components/tokens/`、`src/components/mcpClients/`

設定のURLは `/my?tab=tokens` である。`tab=tokens` の無い `/my` は以前の文書の一覧のURLなので、`/documents?mine=1` へ転送し、この画面は出さない。ページ番号とタグの指定は引き継ぐ。

## 状態

| ID                     | 名前       | 条件                                             |
| :--------------------- | :--------- | :----------------------------------------------- |
| `Settings_StateLogin`  | 未ログイン | ログインしていないと分かる                       |
| `Settings_StateReady`  | ログイン中 | アカウントを取得できる                           |
| `Settings_StateFailed` | 確認の失敗 | 通信の失敗などで、ログインの有無を確かめられない |

確認中は、見出しと「読み込み中です。」だけを出す。ログインの有無が分かる前に欄を出すと、現れてから消えるためである。

```mermaid
flowchart LR
  Open["設定のURLを開く"]
  Settings_StateLogin["未ログイン"]
  Settings_StateReady["ログイン中"]
  Settings_StateFailed["確認の失敗"]
  Provider["GitHubかDiscordの画面"]
  Home["公開の画面<br>（/）"]

  Open ==>|"自動: ログインしていない"| Settings_StateLogin
  Open ==>|"自動: ログインしている"| Settings_StateReady
  Open ==>|"自動: 確認に失敗"| Settings_StateFailed
  Settings_StateFailed ==>|"再試行"| Open
  Settings_StateLogin ==>|"ログインのボタン"| Provider
  Provider ==>|"自動: 成功"| Settings_StateReady
  Provider ==>|"自動: 中止、失敗（理由を出す）"| Home
  Settings_StateReady ==>|"ログアウトする"| Home
```

### 出し分け

次の案内は、「ログイン中」の該当する欄だけに出す。

| 条件                         | 出すもの                                                                 | 止まる操作                         |
| :--------------------------- | :----------------------------------------------------------------------- | :--------------------------------- |
| 操作の途中でログインが切れる | 操作した欄に、理由と「再ログイン」。ログイン中だったサービスへ直接向かう | その欄の発行、失効、削除、保存     |
| 一覧か表示名の取得に失敗     | その欄に、理由と「再試行」。ほかの欄は使える                             | 取得できていない一覧や表示名の操作 |
| トークンが1件も無い          | 未発行という説明。設定ガイドは閉じて置き、発行のボタンを先に見せる       | なし                               |
| 件数を取得できない           | 設定ガイドを開いて置く。未発行とは書かない                               | なし                               |

## 共通部分

| ID              | 設計書                                   | この画面での役割                                                               |
| :-------------- | :--------------------------------------- | :----------------------------------------------------------------------------- |
| `Shared_Header` | [page-frame.md](../shared/page-frame.md) | 弱いつながり。「設定」に印が付く。ログイン状態は出ないため、この画面で確かめる |
| `Shared_Footer` | [page-frame.md](../shared/page-frame.md) | 独立                                                                           |
| `Shared_Modal`  | [modal.md](../shared/modal.md)           | トークンの発行と、発行した値を1回だけ見せる画面に使う                          |

## 状態: 未ログイン

### 優先度

| 順位 | ID                     | 要素                              | 見せる目的                             | 目立ち方          |
| :--- | :--------------------- | :-------------------------------- | :------------------------------------- | :---------------- |
| 1    | `Settings_LoginPrompt` | ログインが要る理由と、2つのボタン | 設定にはログインが要ると伝え、選ばせる | 強 (枠と青い印)   |
| 2    | `Settings_Heading`     | 見出し、説明、「マイ文書を開く」  | 開いた画面が正しいことを確かめさせる   | 強 (大きな見出し) |

### 全体の流れ

```mermaid
flowchart TD
  Start(["画面を開く"])
  Shared_Header["共通: ヘッダー"]
  Settings_Heading["見出しと説明"]
  Settings_LoginPrompt["ログインの案内とボタン"]
  Provider["GitHubかDiscordの画面"]
  subgraph Independent["独立（流れの中では見られない）"]
    Shared_Footer["共通: フッター"]
  end

  Start -->|"左上の見出しから読み始める"| Settings_Heading
  Start -.->|"別の画面が目的: 上端を見る"| Shared_Header
  Settings_Heading -->|"設定の欄が無い: 理由を探し、<br>すぐ下を見る"| Settings_LoginPrompt
  Settings_LoginPrompt ==>|"使っているサービスのボタンを押す"| Provider

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  class Settings_LoginPrompt primary
  class Shared_Header,Shared_Footer shared
```

### 重要な領域

なし。案内は1つで、割り込むものが無い。2つのログインのボタンは、どちらかを勧めずに同じ強さで並べる。

### 画面幅による違い

なし。どの幅でも `Settings_Heading`、`Settings_LoginPrompt` の順で、読む順とTabの順も同じである。640px未満では「マイ文書を開く」が見出しの下に移る。

### 仮説

なし。選ぶものが1か所にしか無く、外れても配置を変える流れが無い。

## 状態: ログイン中

### 優先度

| 順位 | ID                    | 要素                                       | 見せる目的                                   | 目立ち方                      |
| :--- | :-------------------- | :----------------------------------------- | :------------------------------------------- | :---------------------------- |
| 1    | `Settings_Tokens`     | APIトークンの見出しと発行のボタン          | CLIやAIのアプリをつなぐ人に、次の操作を示す  | 強 (青いボタン)               |
| 2    | `Settings_Heading`    | 見出し、説明、「マイ文書を開く」           | 開いた画面が正しいことを確かめさせる         | 強 (大きな見出し)             |
| 3    | `Settings_Account`    | ログイン中の名前とサービス                 | 別のアカウントでの操作を防ぐ                 | 中                            |
| 4    | `Settings_TokenList`  | 発行済みのトークン                         | 使っていない鍵と、期限の近い鍵に気付かせる   | 中                            |
| 5    | `Settings_Guide`      | CLIとMCPの設定ガイド                       | 発行した鍵の使い方を示す                     | 中                            |
| 6    | `Settings_Clients`    | Geminiとの連携の手順と、クライアントの発行 | Geminiの画面と行き来しながら、順に設定させる | 中                            |
| 7    | `Settings_ClientList` | 発行済みのクライアント                     | 許可したアプリを確かめ、取り消せるようにする | 弱                            |
| 8    | `Settings_Profile`    | 同時編集で見せる表示名                     | ログイン名を見せたくない人に変えさせる       | 強 (押せない間も青い「保存」) |
| 9    | `Settings_Logout`     | ログアウト                                 | 共有の端末で終える人にだけ使わせる           | 弱                            |

### 全体の流れ

```mermaid
flowchart TD
  Start(["画面を開く"])
  Shared_Header["共通: ヘッダー"]
  Settings_Heading["見出しと説明"]
  Settings_Account["アカウント"]
  Settings_Tokens["APIトークンと発行のボタン"]
  Settings_TokenList["発行済みのトークン"]
  Settings_Guide["設定ガイド"]
  Settings_Clients["Geminiとの連携の手順"]
  Settings_ClientList["発行済みのクライアント"]
  Settings_Profile["表示名"]
  Settings_Logout["ログアウト"]
  Settings_TokenCreateModal["共通: モーダル<br>トークンの発行"]
  subgraph Independent["独立（流れの中では見られない）"]
    Shared_Footer["共通: フッター"]
  end

  Start -->|"左上の見出しから読み始める"| Settings_Heading
  Start -->|"発行が目的: ボタンの青い色に引かれる"| Settings_Tokens
  Start -.->|"別の画面が目的: 上端を見る"| Shared_Header
  Settings_Heading -->|"どのアカウントか確かめたい: すぐ下を見る"| Settings_Account
  Settings_Account -->|"自分のアカウントと分かり、下へ読み進める"| Settings_Tokens
  Settings_Account -->|"別のアカウントと気付く: 終える操作を探し、<br>下端の欄に移る"| Settings_Logout
  Settings_Tokens ==>|"新規トークンを発行"| Settings_TokenCreateModal
  Settings_Tokens -->|"発行済みの鍵を確かめたい: すぐ下を見る"| Settings_TokenList
  Settings_TokenList -->|"鍵の使い方を知りたい: すぐ下を見る"| Settings_Guide
  Settings_Guide -->|"Geminiをつなぎたい: 下へ読み進める"| Settings_Clients
  Settings_Clients -->|"許可したアプリを確かめたい: すぐ下を見る"| Settings_ClientList
  Settings_ClientList -->|"表示名を変えたい: 下へ読み進める"| Settings_Profile
  Settings_Profile -.->|"変え終え、下へ読み進める"| Settings_Logout

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  class Settings_Tokens primary
  class Shared_Header,Shared_Footer,Settings_TokenCreateModal shared
```

### 重要な領域

#### トークンの発行と1回だけの表示

値は発行の直後にしか見せられない。写し終える前に閉じさせないことを、ほかの何よりも優先する。

```mermaid
flowchart TD
  Settings_Tokens["発行のボタン"]
  Settings_TokenCreateModal["共通: モーダル<br>名前、権限、有効期限"]
  CreateError["失敗の理由"]
  Settings_TokenRevealModal["共通: モーダル<br>二度と表示しないという注意"]
  Value["トークンの値とコピー"]
  Setup["値を埋めた設定ガイド"]
  Close["保存したと示して閉じる"]

  Settings_Tokens ==>|"押す"| Settings_TokenCreateModal
  Settings_TokenCreateModal ==>|"キャンセル、Esc、背景を押す"| Settings_Tokens
  Settings_TokenCreateModal ==>|"自動: 失敗（入力は残る）"| CreateError
  CreateError -->|"理由を読み、入力の作業に戻る"| Settings_TokenCreateModal
  CreateError ==>|"ログインが切れている: 閉じる<br>（欄に「再ログイン」が出る）"| Settings_Tokens
  Settings_TokenCreateModal ==>|"自動: 発行に成功"| Settings_TokenRevealModal
  Settings_TokenRevealModal -->|"注意を読み、すぐ下を見る"| Value
  Value -->|"貼り付ける先が分からない: 下へ読み進める"| Setup
  Value -->|"写し終え、閉じるボタンに移る"| Close
  Setup -->|"設定を終え、すぐ下を見る"| Close
  Close ==>|"押す（値を捨てる）"| Settings_Tokens

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  classDef alert fill:#fdf1d3,stroke:#b7791f,color:#3b2a06
  class Value primary
  class Settings_TokenCreateModal,Settings_TokenRevealModal shared
  class CreateError alert
```

- 発行のモーダル (`Settings_TokenCreateModal`) は、名前の欄にフォーカスを置く。権限の初期値は読み取りと書き込みで、削除は外しておく。名前と、1つ以上の権限が要る
- 値を見せるモーダル (`Settings_TokenRevealModal`) は、Escと背景では閉じない。値の欄にフォーカスを置いて選択し、先頭の文字を見せる
- コピーできない環境では、値を選択したまま、手動でのコピーを案内する
- CLIのログインのコマンドには値を埋めない。シェルの履歴に残るためである

#### Geminiとの連携 (`Settings_Clients`)

Geminiの画面と往復するため、手順の番号の途中に、写す値と入力欄を置く。

```mermaid
flowchart TD
  Step1["手順1: MCPサーバーのURLをコピー"]
  Gemini["Geminiの画面"]
  Step2["手順2: 名前とリダイレクトURI"]
  FieldError["入力の誤り、発行の失敗"]
  Settings_ClientRevealModal["共通: モーダル<br>クライアントIDとシークレット"]
  Settings_ClientList["発行済みのクライアント"]

  Step1 ==>|"コピーして、Geminiに貼り付ける"| Gemini
  Gemini -->|"リダイレクトURIを写し、手順2に移る"| Step2
  Step2 ==>|"発行（失敗）"| FieldError
  FieldError -->|"理由を読み、誤りのある欄に戻る"| Step2
  Step2 ==>|"発行（成功）"| Settings_ClientRevealModal
  Settings_ClientRevealModal -->|"2つの値を写し、Geminiに移る"| Gemini
  Settings_ClientRevealModal ==>|"閉じる（シークレットを捨てる）"| Settings_ClientList

  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  classDef alert fill:#fdf1d3,stroke:#b7791f,color:#3b2a06
  class Settings_ClientRevealModal shared
  class FieldError alert
```

- モーダル (`Settings_ClientRevealModal`) は、Escと背景では閉じない。クライアントIDの欄にフォーカスを置く
- 許可の画面は [authorize.md](authorize.md) にある。許可の取り消しは、この欄でクライアントを削除して行う

#### 失効と削除の確認

トークンの失効 (`Settings_RevokeConfirm`) とクライアントの削除 (`Settings_DeleteConfirm`) は、同じ形にする。対象の行のすぐ下で確かめ、ほかの行と取り違えさせない。

```mermaid
flowchart LR
  Row["対象の行"]
  Settings_RevokeConfirm["確認<br>（対象の名前、影響、戻せないこと）"]
  Rest["残りの一覧"]
  RowError["失敗の理由"]

  Row ==>|"失効、削除"| Settings_RevokeConfirm
  Settings_RevokeConfirm ==>|"キャンセル"| Row
  Settings_RevokeConfirm ==>|"確定（成功）"| Rest
  Settings_RevokeConfirm ==>|"確定（失敗）"| RowError
  RowError -->|"理由を読み、対象の行に戻る"| Row

  classDef alert fill:#fdf1d3,stroke:#b7791f,color:#3b2a06
  class Settings_RevokeConfirm,RowError alert
```

#### ログインが切れた場合

操作した欄に理由と「再ログイン」 (`Settings_SessionExpired`) を出し、離れた欄の案内を探させない。

```mermaid
flowchart LR
  Action["操作した欄"]
  Settings_SessionExpired["ログインが切れたという理由と<br>「再ログイン」"]
  Provider["ログイン中だったサービスの画面"]
  Settings_StateReady["状態: ログイン中"]

  Action ==>|"自動: ログインが切れている"| Settings_SessionExpired
  Action -->|"操作が進まない: 枠の色に引かれる"| Settings_SessionExpired
  Settings_SessionExpired ==>|"再ログイン（入力は消える）"| Provider
  Provider ==>|"自動: 成功"| Settings_StateReady

  classDef alert fill:#fdf1d3,stroke:#b7791f,color:#3b2a06
  class Settings_SessionExpired alert
```

### 画面幅による違い

並びはどの幅でも同じで、読む順とTabの順に一致させる。`Settings_Heading`、`Settings_Account`、`Settings_Tokens`、`Settings_TokenList`、`Settings_Guide`、`Settings_Clients`、`Settings_ClientList`、`Settings_Profile`、`Settings_Logout` の順である。

| ID                   | 広い画面                 | 狭い画面                          | 視線と操作の変化                                           |
| :------------------- | :----------------------- | :-------------------------------- | :--------------------------------------------------------- |
| `Settings_Tokens`    | 発行のボタンは見出しの右 | 640px未満では、説明の下           | 説明を読んだ後にボタンへ着く                               |
| `Settings_TokenList` | 1件が1行の表             | 表が収まらない幅では、1件ずつの枠 | 期限を縦に見比べにくくなるため、期限の近い鍵は色と文で示す |
| `Settings_Profile`   | 「保存」は入力欄の右     | 640px未満では、入力欄の下         | なし                                                       |

### 仮説

| 流れ                                   | 種類 | 仮説                                             | もとにした傾向 | 外れると見直すもの                 |
| :------------------------------------- | :--- | :----------------------------------------------- | :------------- | :--------------------------------- |
| `Start` → `Settings_Tokens`            | 狙い | 発行が目的の人は、説明を読まずにボタンへ移る     | 色             | ボタンの位置、アカウントの欄の高さ |
| `Settings_Account` → `Settings_Logout` | 予想 | 別のアカウントと気付いた人が、下端まで探しに行く | 次の作業       | ログアウトの位置                   |
| `Settings_TokenRevealModal` → `Value`  | 狙い | 注意を読んでから、閉じる前に値を写す             | 近さ           | 注意と値の順番、閉じるボタンの文言 |

## 状態: 確認の失敗

### 優先度

| 順位 | ID                   | 要素                             | 見せる目的                             | 目立ち方          |
| :--- | :------------------- | :------------------------------- | :------------------------------------- | :---------------- |
| 1    | `Settings_LoadError` | 失敗の理由と「再試行」           | 未ログインではないと伝え、やり直させる | 強 (赤い面)       |
| 2    | `Settings_Heading`   | 見出し、説明、「マイ文書を開く」 | 開いた画面が正しいことを確かめさせる   | 強 (大きな見出し) |

### 全体の流れ

```mermaid
flowchart TD
  Start(["確認に失敗する"])
  Shared_Header["共通: ヘッダー"]
  Settings_Heading["見出しと説明"]
  Settings_LoadError["失敗の理由と再試行"]
  Reload["ログインの確認"]
  subgraph Independent["独立（流れの中では見られない）"]
    Shared_Footer["共通: フッター"]
  end

  Start -->|"赤い色に引かれる"| Settings_LoadError
  Start -->|"左上の見出しから読み始める"| Settings_Heading
  Start -.->|"別の画面が目的: 上端を見る"| Shared_Header
  Settings_Heading -->|"すぐ下を見る"| Settings_LoadError
  Settings_LoadError ==>|"再試行"| Reload

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  class Settings_LoadError primary
  class Shared_Header,Shared_Footer shared
```

### 重要な領域

なし。できる操作は再試行の1つだけである。

### 画面幅による違い

なし。640px未満では「再試行」が理由の下に移るが、読む順とTabの順は変わらない。

### 仮説

なし。操作が1つで、外れても配置を変える流れが無い。

## 操作

| 操作                                                                    | 受け付けない条件                                                         | 結果                                                               | 次に見せるもの             | フォーカス                             |
| :---------------------------------------------------------------------- | :----------------------------------------------------------------------- | :----------------------------------------------------------------- | :------------------------- | :------------------------------------- |
| `Settings_LoginPrompt` のボタンを押す                                   | -                                                                        | サービスの画面へ移り、成功すると設定へ戻る                         | `Settings_Account`         | 移動先の初期値                         |
| `Settings_LoadError` の「再試行」を押す                                 | -                                                                        | ログインの有無を確かめ直す                                         | 確かめた結果               | 画面の見出し                           |
| `Settings_Tokens` の「新規トークンを発行」を押す                        | 一覧の読み込み中、ログインが切れている間。理由は同じ欄に出す             | 発行のモーダルを開く                                               | 名前の欄                   | 名前の欄                               |
| 発行のモーダルで確定する、名前の欄でEnter (成功)                        | 名前が無い、権限が1つも無い、送信中                                      | 一覧の先頭に足し、値を見せるモーダルに替える                       | 1回だけの注意と値          | 値の欄                                 |
| 同上 (失敗)                                                             | 同上                                                                     | 理由を出し、入力を残す                                             | 失敗の理由                 | 失敗の理由                             |
| `Settings_TokenRevealModal` を閉じる                                    | Esc、背景                                                                | 値を捨てる。もう一度見る方法は無い                                 | `Settings_TokenList`       | 発行のボタン                           |
| 値やコマンドの「コピー」を押す                                          | -                                                                        | クリップボードに写し、ボタンの文で完了を示す                       | 同じ欄                     | 押したボタン。失敗したら値の欄         |
| `Settings_TokenList` の「失効」、`Settings_ClientList` の「削除」を押す | 処理中                                                                   | 行の下に確認を開く。もう一度押すと閉じる                           | 確認の文                   | 「キャンセル」                         |
| 確認の「キャンセル」を押す                                              | 処理中                                                                   | 確認を閉じる                                                       | 対象の行                   | 対象の行のボタン                       |
| 確認で確定する (成功)                                                   | 処理中                                                                   | 行を消し、その鍵を使うアプリからの接続を止める。元に戻せない       | 残りの一覧                 | 次の行のボタン。無ければ一覧の見出し   |
| 確認で確定する (失敗)                                                   | 処理中                                                                   | 行を残し、理由を出す                                               | 失敗の理由                 | 対象の行のボタン                       |
| `Settings_Guide` のタブを押す                                           | -                                                                        | CLIとMCPの手順を切り替える                                         | 切り替えた手順             | 押したタブ                             |
| `Settings_Clients` の「クライアントIDを発行」を押す (成功)              | 一覧の読み込み中、送信中、ログインが切れている間。理由は一覧の上に出す   | 値を見せるモーダルを開き、入力を消す                               | 1回だけの注意と2つの値     | クライアントIDの欄                     |
| 同上 (失敗)                                                             | 同上                                                                     | 誤りを欄の下、発行の失敗をボタンの上に出し、入力を残す             | 誤りのある欄か、失敗の理由 | 誤りのある欄。発行の失敗では失敗の理由 |
| `Settings_ClientRevealModal` を閉じる                                   | Esc、背景                                                                | シークレットを捨てる                                               | `Settings_ClientList`      | 発行のボタン                           |
| `Settings_Profile` の「保存」「設定を消す」を押す                       | 保存は、空、上限を超える文字数、変更が無い場合。誤りの理由は欄の下に出す | 保存した名前を欄に入れ、結果を欄の下に出す。失敗したら入力を残す   | 結果の文                   | 表示名の欄                             |
| `Settings_Logout` の「ログアウトする」を押す (成功)                     | 送信中                                                                   | この端末のログインだけを終え、`/` へ移る。鍵とGeminiとの連携は残る | 公開の画面                 | 移動先の初期値                         |
| 同上 (失敗)                                                             | 同上                                                                     | 理由をボタンの下に出し、ログインしたままにする                     | 失敗の理由                 | 押したボタン                           |

## 未対応

幅320pxから1280pxの画面で確かめた。発行、失効、削除、保存、ログアウトのAPIの応答は代用した。

| 対象                               | 目指す形                                                                           | 今の実装                                                                                                                                                                               |
| :--------------------------------- | :--------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 発行中のログイン切れ               | 発行の欄に、理由と「再ログイン」を出す                                             | モーダルを閉じると理由が消え、発行のボタンが押せないままになる                                                                                                                         |
| トークンの一覧の失敗               | 未発行とは書かない                                                                 | 取得に失敗しても「未発行です。」と出る                                                                                                                                                 |
| 操作の後のフォーカス               | 「操作」の表のとおり                                                               | 失効のキャンセル、失効と削除の確定、発行の失敗、表示名の保存と「設定を消す」、再試行の後に、フォーカスがどの要素にも残らない                                                           |
| `Settings_RevokeConfirm`           | 開いたら「キャンセル」にフォーカスを置き、どの幅でも名前、影響、戻せないことを書く | フォーカスは「失効」に残る。表では戻せないこと、1件ずつの枠では名前と影響を書いていない                                                                                                |
| 失効の失敗                         | 対象の行の近くに理由を出す                                                         | 一覧の上に、一覧を取り直すだけの「再試行」と並べて出し、もう一度失効する操作に見える                                                                                                   |
| `Settings_Profile` の「保存」      | 副ボタンにし、発行のボタンだけを主要にする                                         | 主要ボタンの青で、押せない間も目立つ                                                                                                                                                   |
| `Settings_Profile` のログイン切れ  | 理由に「再ログイン」を添える                                                       | 理由の文だけを出す                                                                                                                                                                     |
| `Settings_LoginPrompt` の内容      | アカウント、Geminiとの連携、表示名にもログインが要ると伝える                       | トークンの発行だけを挙げている                                                                                                                                                         |
| ログインのボタン                   | 2つを同じ強さの副ボタンにし、文字の明暗の差を4.5:1以上にする                       | Discordだけに独自の青紫を使い、地との差が約3.3:1しかない                                                                                                                               |
| `Settings_TokenRevealModal` の値   | 開いたときに値を選択し、先頭を見せる                                               | 選択されず、狭い画面では先頭の `pmd_pat_` が隠れる                                                                                                                                     |
| `Settings_TokenRevealModal` の配置 | 閉じるボタンまで見えるか、続きがあると分かる                                       | 設定ガイドが長く、幅1280px、高さ800pxでもボタンの大半が隠れる                                                                                                                          |
| 失敗の読み上げ                     | 失敗を読み上げで知らせる                                                           | トークンの発行、失効、一覧の失敗だけ、読み上げの指定が無い                                                                                                                             |
| `Settings_Guide` のタブ            | `src/components/ui/Tabs.tsx` を使い、選択中のタブを読み上げでも伝える              | 色だけで示すボタンになっている                                                                                                                                                         |
| 640px未満の押せる範囲              | 高さ44px以上                                                                       | 「マイ文書を開く」とログインのボタンが34px、発行のボタンが32px、「失効」が30px、設定ガイドのタブとコピーが23px、発行のモーダルのボタンが24〜34px、値を見せるモーダルのボタンが28〜32px |
| 文字の大きさ                       | 12px以上                                                                           | 設定ガイド、発行のモーダルの補足、最終利用の注記が11px、権限のラベルが10px                                                                                                             |
| 発行のボタンの文                   | 1行に収める                                                                        | 640pxから700pxあたりで「発行」の途中で折り返す                                                                                                                                         |
| 色と角丸                           | `DESIGN.md` の役割の名前を使う。欄を囲む枠の有無もそろえる                         | 標準の色と別の角丸が残り、アカウント、表示名、ログアウトだけが枠に入っている                                                                                                           |
