# 新しいアドレスへの移行 (`/migrate`)

書き方と図の記号は [README.md](../README.md) にある。

## 概要

- **目的**: 以前のアドレスのブラウザに保存した編集用と本文更新用のトークンと、作成した文書の一覧を、新しいアドレスへ移す
- **最初に見せるもの**: 移せる情報があるかと、その件数
- **主な操作**: 新しいアドレスへ移す、このブラウザに取り込む
- **実装の入口**: `src/pages/migrate.astro`、`src/lib/site/migration-page.ts`

以前のアドレスと新しいアドレスで同じURLのパスを開き、表示を切り替える。情報はURLの `#` より後に載せて渡し、サーバーへは送らない。ログインは要らない。

## 状態

| ID                    | 名前       | 条件                                                               |
| :-------------------- | :--------- | :----------------------------------------------------------------- |
| `Migrate_StateExport` | 送る側     | 以前のアドレスで開き、移行先が設定されている                       |
| `Migrate_StateImport` | 受け取る側 | 新しいアドレスで、移す情報を受け取る                               |
| `Migrate_StateNone`   | 移せない   | 情報を受け取らずに直接開く、読み取れない、移行先が設定されていない |

取り込んだ後 (`Migrate_Done`) は配置が変わらないため、受け取る側に含める。

```mermaid
flowchart LR
  Migrate_StateExport["送る側"]
  Migrate_StateImport["受け取る側"]
  Migrate_Done["取り込んだ後<br>（受け取る側の配置のまま）"]
  Migrate_StateNone["移せない"]
  Top["新しいアドレスの公開の画面"]
  Documents["マイ文書"]

  Migrate_StateExport ==>|"新しいアドレスへ移す"| Migrate_StateImport
  Migrate_StateExport ==>|"移さずに新しいアドレスを開く"| Top
  Migrate_StateImport ==>|"このブラウザに取り込む"| Migrate_Done
  Migrate_StateImport ==>|"再読み込み（受け取った情報は消える）"| Migrate_StateNone
  Migrate_Done ==>|"マイ文書を開く"| Documents
```

## 共通部分

| ID              | 設計書                                   | この画面での役割                       |
| :-------------- | :--------------------------------------- | :------------------------------------- |
| `Shared_Header` | [page-frame.md](../shared/page-frame.md) | 弱いつながり。ほかの画面への移動に使う |
| `Shared_Footer` | [page-frame.md](../shared/page-frame.md) | 独立                                   |

## 状態: 送る側

### 優先度

| 順位 | ID                | 要素                                          | 見せる目的                               | 目立ち方          |
| :--- | :---------------- | :-------------------------------------------- | :--------------------------------------- | :---------------- |
| 1    | `Migrate_Send`    | 「新しいアドレスへ移す」 (情報がある場合だけ) | 次の操作を1つに絞る                      | 強 (青いボタン)   |
| 2    | `Migrate_Summary` | 移す情報の件数か、無いという文                | 移すものがあるかを分からせる             | 中                |
| 3    | `Migrate_Lead`    | 見出しと、移す理由と対象の説明                | 移さないと編集できなくなる理由を伝える   | 強 (大きな見出し) |
| 4    | `Migrate_Skip`    | 「移さずに新しいアドレスを開く」              | 情報が無い人と、要らない人を先へ進ませる | 弱                |

### 全体の流れ

```mermaid
flowchart TD
  Start(["以前のアドレスで開く"])
  Shared_Header["共通: ヘッダー"]
  Migrate_Lead["見出しと説明"]
  Migrate_Summary["移す情報の件数"]
  Migrate_Send["新しいアドレスへ移す"]
  Migrate_Skip["移さずに開く"]
  Migrate_StateImport["状態: 受け取る側"]
  Top["新しいアドレスの公開の画面"]
  subgraph Independent["独立（流れの中では見られない）"]
    Shared_Footer["共通: フッター"]
  end

  Start -->|"見出しから読み始める"| Migrate_Lead
  Start -.->|"別の画面が目的: 上端を見る"| Shared_Header
  Migrate_Lead -->|"自分に関係があるか知りたい: すぐ下を見る"| Migrate_Summary
  Migrate_Summary -->|"情報がある: 移すボタンに移る"| Migrate_Send
  Migrate_Summary -->|"情報が無い: 残りのリンクに移る"| Migrate_Skip
  Migrate_Send ==>|"押す"| Migrate_StateImport
  Migrate_Skip ==>|"押す"| Top

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  class Migrate_Send primary
  class Shared_Header,Shared_Footer shared
```

### 重要な領域

なし。件数の文が変わるだけで、割り込むものが無い。

### 画面幅による違い

なし。どの幅でも `Migrate_Lead`、`Migrate_Summary`、`Migrate_Send`、`Migrate_Skip` の順に読み、Tabは最後の2つで止まる。狭い画面では、`Migrate_Skip` がボタンの下に移る。

### 仮説

なし。上から順に読む短い画面で、外れても配置を変える流れが無い。

## 状態: 受け取る側

### 優先度

| 順位 | ID                | 要素                                  | 見せる目的                       | 目立ち方          |
| :--- | :---------------- | :------------------------------------ | :------------------------------- | :---------------- |
| 1    | `Migrate_Import`  | 「このブラウザに取り込む」            | 取り込むかを、本人に決めさせる   | 強 (青いボタン)   |
| 2    | `Migrate_Summary` | 受け取った件数か、結果                | 自分が移した情報かを確かめさせる | 中                |
| 3    | `Migrate_Lead`    | 見出し                                | 移行の続きだと分からせる         | 強 (大きな見出し) |
| 4    | `Migrate_Open`    | 「マイ文書を開く」 (取り込んだ後だけ) | 移した文書を確かめに行かせる     | 弱                |

### 全体の流れ

```mermaid
flowchart TD
  Start(["情報を受け取る"])
  Shared_Header["共通: ヘッダー"]
  Migrate_Lead["見出し"]
  Migrate_Summary["件数と結果"]
  Migrate_Import["このブラウザに取り込む"]
  Migrate_Open["マイ文書を開く"]
  Documents["マイ文書"]
  subgraph Independent["独立（流れの中では見られない）"]
    Shared_Footer["共通: フッター"]
  end

  Start -->|"見出しから読み始める"| Migrate_Lead
  Start -->|"続きを急ぐ: ボタンの青い色に引かれる"| Migrate_Import
  Start -.->|"覚えの無いリンクで開く: 離れようと上端を見る"| Shared_Header
  Migrate_Lead -->|"すぐ下を見る"| Migrate_Summary
  Migrate_Summary -->|"移した件数と合う: 取り込む操作に移る"| Migrate_Import
  Migrate_Import ==>|"押す（結果の文に変わる）"| Migrate_Summary
  Migrate_Summary -->|"取り込めたと分かり、すぐ下を見る"| Migrate_Open
  Migrate_Open ==>|"押す"| Documents

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  class Migrate_Import primary
  class Shared_Header,Shared_Footer shared
```

### 重要な領域

なし。取り込みの前後で文とボタンが替わるだけである。次の2点は、どの変更でも保つ。

- 開いただけでは取り込まない。ほかのサイトが用意したリンクで、知らない文書のトークンを足させないためである
- 受け取った情報は、表示の前にアドレスバーから消す。URLのコピーや画面の共有で、トークンを漏らさないためである

### 画面幅による違い

なし。どの幅でも `Migrate_Lead`、`Migrate_Summary`、ボタンかリンクの順に読む。Tabはボタンかリンクだけで止まる。

### 仮説

なし。操作が1つずつしか無く、外れても配置を変える流れが無い。

## 状態: 移せない

### 優先度

| 順位 | ID                | 要素                         | 見せる目的                             | 目立ち方          |
| :--- | :---------------- | :--------------------------- | :------------------------------------- | :---------------- |
| 1    | `Migrate_Summary` | 移せない理由と、次にすること | 以前のアドレスで開き直せばよいと伝える | 中                |
| 2    | `Migrate_Lead`    | 見出し                       | 何の画面かを分からせる                 | 強 (大きな見出し) |
| 3    | `Migrate_Open`    | 「マイ文書を開く」           | 移すものが無い人を先へ進ませる         | - (未対応)        |

### 全体の流れ

```mermaid
flowchart TD
  Start(["移せる情報が無い"])
  Shared_Header["共通: ヘッダー"]
  Migrate_Lead["見出し"]
  Migrate_Summary["理由と次にすること"]
  Migrate_Open["マイ文書を開く"]
  Documents["マイ文書"]
  Migrate_StateExport["状態: 送る側"]
  subgraph Independent["独立（流れの中では見られない）"]
    Shared_Footer["共通: フッター"]
  end

  Start -->|"見出しから読み始める"| Migrate_Lead
  Start -.->|"別の画面が目的: 上端を見る"| Shared_Header
  Migrate_Lead -->|"すぐ下を見る"| Migrate_Summary
  Migrate_Summary ==>|"以前のアドレスで開き直す"| Migrate_StateExport
  Migrate_Summary -->|"移すものが無いと分かり、次の行動に移る"| Migrate_Open
  Migrate_Open ==>|"押す"| Documents

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  class Migrate_Summary primary
  class Shared_Header,Shared_Footer shared
```

### 重要な領域

なし。理由の文が1つだけである。

### 画面幅による違い

なし。どの幅でも `Migrate_Lead`、`Migrate_Summary`、`Migrate_Open` の順に読む。

### 仮説

なし。文が1つの画面で、外れても配置を変える流れが無い。

## 操作

| 操作                           | 受け付けない条件                                 | 結果                                                                                   | 次に見せるもの        | フォーカス       |
| :----------------------------- | :----------------------------------------------- | :------------------------------------------------------------------------------------- | :-------------------- | :--------------- |
| `Migrate_Send` を押す          | 移す情報が無い場合は出さず、件数の欄で理由を示す | 新しいアドレスの同じ画面へ移る。以前のアドレスの情報は残る                             | 受け取る側の件数      | 移動先の初期値   |
| `Migrate_Skip` を押す          | -                                                | 何も移さず、新しいアドレスの公開の画面へ移る                                           | 公開の画面            | 移動先の初期値   |
| `Migrate_Import` を押す (成功) | 取り込んだ後は出さない                           | 足した件数を示す。保存済みのトークンは上書きせず、足せなかった分がある場合は理由も示す | 結果と `Migrate_Open` | `Migrate_Open`   |
| `Migrate_Import` を押す (失敗) | 同上                                             | 保存できないと示し、受け取った情報とボタンを残す                                       | 失敗の理由            | `Migrate_Import` |
| `Migrate_Open` を押す          | -                                                | マイ文書へ移る                                                                         | マイ文書の一覧        | 移動先の初期値   |

## 未対応

幅320pxから1280pxの画面で確かめた。以前のアドレスは、同じ画面を別の名前で返して代用した。

| 対象                     | 目指す形                                     | 今の実装                                                             |
| :----------------------- | :------------------------------------------- | :------------------------------------------------------------------- |
| `Migrate_Import` の失敗  | 「操作」の表のとおり                         | ブラウザに保存できなくても成功と出て、受け取った情報とボタンが消える |
| 移せない場合の次の行動   | `Migrate_Open` を出す                        | 理由の文だけで、本文に押せるものが無い                               |
| 取り込んだ後のフォーカス | `Migrate_Open` に移す                        | 押したボタンが消え、フォーカスがどの要素にも残らない                 |
| 結果の伝え方             | 成功と失敗を色と読み上げで区別する           | 件数、成功、失敗を同じ灰色の面に出し、読み上げの指定も無い           |
| 640px未満の押せる範囲    | 高さ44px以上                                 | ボタンが40px、`Migrate_Skip` と `Migrate_Open` が20px                |
| 色と角丸                 | `DESIGN.md` の役割の名前と共通のボタンを使う | 標準の色と別の角丸が残っている                                       |
