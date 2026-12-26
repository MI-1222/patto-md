# フォルダ (`/f/:slug`)

書き方と図の記号は [README.md](../README.md) にある。

## 概要

- **目的**: フォルダの中の文書を探して開く。所有者は、同じ画面でフォルダを整理する
- **最初に見せるもの**: 子フォルダと文書の、タイトルと抜粋
- **主な操作**: 文書を開く
- **実装の入口**: `src/pages/f/[slug].astro`、`src/pages/folder-shell.astro` (Workerが返す同じ画面)、`src/components/folders/FolderPageContainer.tsx`

## 状態

| ID                      | 名前   | 条件                                                         |
| :---------------------- | :----- | :----------------------------------------------------------- |
| `Folder_StateLocked`    | 解錠前 | パスコード保護のフォルダを、所有者以外が解錠せずに開いた     |
| `Folder_StateDocuments` | 文書   | フォルダを読める                                             |
| `Folder_StateSettings`  | 設定   | 所有者が「設定」のタブを開いた。URLに `view=settings` が付く |

```mermaid
flowchart LR
  Folder_StateLocked["解錠前"]
  Folder_StateDocuments["文書"]
  Folder_StateSettings["設定<br>（所有者だけ）"]
  Folder_LoadError["フォルダの読み込みの失敗"]
  Viewer["閲覧ページ<br>（/p/:id）"]
  Outside["親のフォルダ<br>（最上位なら公開の画面）"]

  Folder_StateLocked ==>|"パスコードで解錠する"| Folder_StateDocuments
  Folder_StateLocked ==>|"自動: 解錠の後の取得に失敗"| Folder_LoadError
  Folder_LoadError ==>|"再試行"| Folder_StateDocuments
  Folder_StateDocuments ==>|"文書を開く"| Viewer
  Folder_StateDocuments ==>|"「設定」のタブ"| Folder_StateSettings
  Folder_StateSettings ==>|"「文書」のタブ"| Folder_StateDocuments
  Folder_StateSettings ==>|"フォルダを削除する"| Outside

  classDef alert fill:#fdf1d3,stroke:#b7791f,color:#3b2a06
  class Folder_LoadError alert
```

### 出し分け

| 条件                                     | 出すもの                                                                                                                                                                                               |
| :--------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 読む人                                   | 名前、ツリー、一覧、検索、タグの絞り込み。限定公開の子フォルダと、別のパスコードで守る子フォルダは、件数にも含めない                                                                                   |
| 所有者                                   | 読む人の内容に、`Folder_Manage`、`Folder_Tabs`、自分のフォルダの一覧へ戻るリンク、タグの削除を足す。すべての子フォルダを見せ、パスコードを求めない                                                     |
| 所有者かを確かめられない                 | 読む人と同じ。`view=settings` のURLでも、文書を出す                                                                                                                                                    |
| 投稿を受け付けている                     | 文書と設定の両方に `Folder_Submission` を出す。受け付けるかは、選んでいるフォルダごとに決まる                                                                                                          |
| フォルダの読み込みに失敗、フォルダが無い | `Folder_LoadError` に理由と「再試行」を出す。無い場合は、再試行の代わりに次にできることを添える。最初の応答で分かった場合は、[server-error.md](server-error.md) か [not-found.md](not-found.md) に従う |
| 別名のURLで開いた                        | 今のURLへ移してから、同じ画面を出す                                                                                                                                                                    |

## 共通部分

| ID                  | 設計書                                     | この画面での役割                                                         |
| :------------------ | :----------------------------------------- | :----------------------------------------------------------------------- |
| `Shared_Header`     | [page-frame.md](../shared/page-frame.md)   | 弱いつながり。この画面に当たる項目は無く、印は付かない                   |
| `Shared_Footer`     | [page-frame.md](../shared/page-frame.md)   | 独立                                                                     |
| `Shared_Passcode`   | [passcode.md](../shared/passcode.md)       | 解錠前の主役。解錠すると、下の階層のうち同じパスコードで守る範囲も読める |
| `Shared_FolderTree` | [folder-tree.md](../shared/folder-tree.md) | 開いたフォルダを一番上に置き、下の階層と文書を並べる                     |
| `Shared_TagFilter`  | [tag-filter.md](../shared/tag-filter.md)   | 下の階層もまとめて絞り込む。所有者には、タグの削除も出す                 |
| `Shared_Modal`      | [modal.md](../shared/modal.md)             | 子フォルダの作成と、フォルダの移動に使う                                 |

文書の行に「⋯」は置かない。整理、延長、削除 ([document-actions.md](../shared/document-actions.md)) は、閲覧ページと `/documents` で行う。

共通部分が画面に任せている点は、次のとおり決める。

- `Shared_Passcode`: 解錠できたら、同じURLのままフォルダを取り直し、文書の状態を出す。認証が保たれなければ、入力欄に戻し、Cookieの設定を確かめるよう伝える
- `Shared_FolderTree`: フォルダの後に文書を並べ、文書の名前を押すと閲覧ページへ移る。フォルダの名前を押すと、選ぶと同時に下の階層を開く。上下のキーで行を移り、左右のキーで開閉し、Tabで止まるのは1か所にする。失敗は、その行に出す
- `Shared_TagFilter`: ボタンは検索の欄の左に常に出す。候補は、選んでいるフォルダと下の階層で数える。一致する文書が無ければ `Folder_List` の中で伝える
- `Shared_Modal`: 最初のフォーカスは、作成では名前の欄、移動では「キャンセル」に置く。どちらも背景を押して閉じられる

## 状態: 解錠前

### 優先度

| 順位 | ID                | 要素                                       | 見せる目的                             | 目立ち方 |
| :--- | :---------------- | :----------------------------------------- | :------------------------------------- | :------- |
| 1    | `Shared_Passcode` | フォルダの名前、保護の説明、パスコードの欄 | 開きたいフォルダかを確かめ、解錠させる | 強       |

名前のほかは見せない。説明、文書の件数、子フォルダがあるかも、解錠の後に出す。

### 全体の流れ

```mermaid
flowchart TD
  Start(["画面を開く"])
  Shared_Header["共通: ヘッダー"]
  Shared_Passcode["共通: パスコードの解錠<br>（フォルダの名前と入力欄）"]
  Folder_StateDocuments["状態: 文書"]
  subgraph Independent["独立（流れの中では見られない）"]
    Shared_Footer["共通: フッター"]
  end

  Start -->|"リンクで来る: 名前を確かめ、<br>すぐ下を見る"| Shared_Passcode
  Shared_Passcode ==>|"解錠する"| Folder_StateDocuments
  Shared_Passcode -.->|"パスコードを知らない: 別の画面を探し、<br>上端を見る"| Shared_Header

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  class Shared_Passcode primary
  class Shared_Header,Shared_Footer shared
```

### 重要な領域

なし。入力、照合の失敗、照合の後の案内は [passcode.md](../shared/passcode.md) に書く。

### 画面幅による違い

なし。どの幅でも中央の1列に置く。

### 仮説

なし。することが1つだけで、外れても配置は変わらない。

## 状態: 文書

### 優先度

| 順位 | ID                  | 要素                                                            | 見せる目的                                 | 目立ち方                      |
| :--- | :------------------ | :-------------------------------------------------------------- | :----------------------------------------- | :---------------------------- |
| 1    | `Folder_List`       | 子フォルダと文書。空、0件、失敗、続きの読み込みも、ここで伝える | 読みたい文書を選ばせる                     | 中 (太字のタイトルが並ぶ)     |
| 2    | `Folder_Heading`    | パンくず、名前、リンクのコピー、説明、公開範囲と件数            | どのフォルダにいるかを分からせる           | 強 (名前の大きさ)             |
| 3    | `Folder_Toolbar`    | タイトルの検索と、範囲の切り替え                                | 見当たらないときに、下の階層まで探させる   | 中                            |
| 4    | `Shared_FolderTree` | フォルダのツリー                                                | 別の階層へ移らせる                         | 中。900px未満は弱 (閉じた1行) |
| 5    | `Shared_TagFilter`  | タグの絞り込み                                                  | 話題で絞りたい人にだけ使わせる             | 弱。絞り込み中は中 (青)       |
| 6    | `Folder_Submission` | 投稿の案内と、公開の画面へのリンク (受け付けている場合)         | 投稿できることと、整理されうることを伝える | 強 (緑の面)                   |
| 7    | `Folder_Tabs`       | 「文書」と「設定」 (所有者)                                     | 設定の場所を示す                           | 中 (選んだタブの青の線)       |
| 8    | `Folder_Manage`     | 「子フォルダを作成」と「移動」 (所有者)                         | 整理を始めさせる                           | 弱                            |

### 全体の流れ

#### 900px以上 (2列)

```mermaid
flowchart TD
  Start(["画面を開く"])
  Shared_Header["共通: ヘッダー"]
  Folder_Heading["パンくず、名前、説明"]
  Folder_Manage["子フォルダの作成と移動<br>（所有者だけ）"]
  Shared_FolderTree["共通: フォルダのツリー"]
  Folder_Submission["投稿の案内<br>（受け付けている場合）"]
  Folder_Tabs["文書と設定のタブ<br>（所有者だけ）"]
  Folder_Toolbar["検索と範囲"]
  Shared_TagFilter["共通: タグの絞り込み"]
  Folder_List["子フォルダと文書の一覧"]
  Folder_StateSettings["状態: 設定"]
  Publish["公開の画面"]
  Viewer["閲覧ページ"]
  subgraph Independent["独立（流れの中では見られない）"]
    Shared_Footer["共通: フッター"]
  end

  Start -->|"名前の大きさに引かれる"| Folder_Heading
  Folder_Heading -->|"合っている: タイトルの並ぶ右の列に移る"| Folder_List
  Folder_Heading -->|"別の階層が目的: 左の列に移る"| Shared_FolderTree
  Folder_Heading -.->|"別の画面が目的: 上端を見る"| Shared_Header
  Folder_Heading -->|"所有者で、整理が目的: 名前のすぐ下を見る"| Folder_Manage
  Folder_Manage ==>|"作成か移動を終える"| Folder_Heading
  Shared_FolderTree ==>|"フォルダを選ぶ"| Folder_List
  Shared_FolderTree ==>|"文書を選ぶ"| Viewer
  Shared_FolderTree -->|"投稿したい: ツリーのすぐ下を見る"| Folder_Submission
  Folder_Submission ==>|"このフォルダへ投稿"| Publish
  Folder_List -->|"見当たらない: 上の検索の欄に移る"| Folder_Toolbar
  Folder_List -->|"話題で絞りたい: 上のボタンに移る"| Shared_TagFilter
  Folder_Toolbar ==>|"検索する、範囲を変える"| Folder_List
  Shared_TagFilter ==>|"絞り込む"| Folder_List
  Folder_List -->|"設定が目的: 一覧の上のタブに移る"| Folder_Tabs
  Folder_Tabs ==>|"「設定」"| Folder_StateSettings
  Folder_List ==>|"文書を開く"| Viewer

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  class Folder_List primary
  class Shared_Header,Shared_FolderTree,Shared_TagFilter,Shared_Footer shared
```

#### 900px未満 (1列)

一覧の前に置くものは、ツリーを含めて1行ずつに抑え、最初の画面にタイトルを見せる。

```mermaid
flowchart TD
  Start(["画面を開く"])
  Shared_Header["共通: ヘッダー"]
  Folder_Heading["パンくず、名前、説明"]
  Folder_Manage["子フォルダの作成と移動<br>（所有者だけ）"]
  Shared_FolderTree["共通: フォルダのツリー<br>（閉じた1行）"]
  Folder_Submission["投稿の案内<br>（受け付けている場合）"]
  Folder_Tabs["文書と設定のタブ<br>（所有者だけ）"]
  Folder_Toolbar["検索と範囲"]
  Shared_TagFilter["共通: タグの絞り込み"]
  Folder_List["子フォルダと文書の一覧"]
  Folder_StateSettings["状態: 設定"]
  Publish["公開の画面"]
  Viewer["閲覧ページ"]
  subgraph Independent["独立（流れの中では見られない）"]
    Shared_Footer["共通: フッター"]
  end

  Start -->|"名前の大きさに引かれる"| Folder_Heading
  Folder_Heading -->|"所有者で、整理が目的: 名前のすぐ下を見る"| Folder_Manage
  Folder_Manage ==>|"作成か移動を終える"| Folder_Heading
  Folder_Heading -->|"合っている: 間の行を飛ばし、一覧に移る"| Folder_List
  Folder_Heading -->|"別の階層が目的: 下へ読み進める"| Shared_FolderTree
  Folder_Heading -.->|"別の画面が目的: 上端を見る"| Shared_Header
  Shared_FolderTree ==>|"開いてフォルダを選ぶ（自動で閉じる）"| Folder_List
  Shared_FolderTree ==>|"開いて文書を選ぶ"| Viewer
  Shared_FolderTree -->|"投稿したい: すぐ下を見る"| Folder_Submission
  Folder_Submission ==>|"このフォルダへ投稿"| Publish
  Folder_List -->|"見当たらない: 上の検索の欄に戻る"| Folder_Toolbar
  Folder_List -->|"話題で絞りたい: 上のボタンに戻る"| Shared_TagFilter
  Folder_Toolbar ==>|"検索する、範囲を変える"| Folder_List
  Shared_TagFilter ==>|"絞り込む"| Folder_List
  Folder_List -->|"設定が目的: 一覧の上のタブに戻る"| Folder_Tabs
  Folder_Tabs ==>|"「設定」"| Folder_StateSettings
  Folder_List ==>|"文書を開く"| Viewer

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  class Folder_List primary
  class Shared_Header,Shared_FolderTree,Shared_TagFilter,Shared_Footer shared
```

### 重要な領域

#### 階層の移動 (`Folder_Heading` のパンくず)

- パンくずには、選んでいるフォルダの上の階層だけを並べ、今の名前は見出しで見せる。所有者には、同じ行に `/documents?mine=1` へ戻るリンクも出す
- 開いたフォルダより上は、別のページへ移る。開いたフォルダから下は、同じページのまま選び直し、URLは変わらない。人に渡すときは、名前の隣の「リンクをコピー」を使う

#### 一覧 (`Folder_List`)

子フォルダを名前の順に並べ、その後に文書を新しい順に並べる。行は2段にする。

- 子フォルダの1段目は名前と説明、2段目は文書と子フォルダの件数、投稿を受け付けているか。文書の1段目はタイトルと抜粋、2段目は期限、公開範囲、タグ、選んでいるフォルダ以外にある場合はその名前、作成日時
- 列の見出しは置かない。期限と公開範囲に枠を付けるのは、注意が要る状態だけにする。行のどこを押しても開く。2段目のフォルダの名前だけは、そのフォルダのページへ移る

```mermaid
flowchart TD
  Folder_Toolbar["検索と範囲"]
  Rows["子フォルダと文書の行"]
  Chips["検索語とタグのチップ"]
  NoMatch["一致する文書が無い"]
  Failure["読み込みの失敗"]
  More["さらに読み込む"]

  Folder_Toolbar ==>|"自動: 0件"| NoMatch
  NoMatch -->|"条件を変えたい: 上の青い色に引かれる"| Chips
  Chips ==>|"外す"| Rows
  Rows ==>|"自動: 取得に失敗"| Failure
  Failure ==>|"再試行"| Rows
  Rows -->|"続きがある: 下へ読み進める"| More
  More ==>|"押す（失敗したら、理由を添えて再試行に変える）"| Rows

  classDef alert fill:#fdf1d3,stroke:#b7791f,color:#3b2a06
  class Failure alert
```

- 検索はタイトルだけを引き、EnterかボタンでURLを変えずに実行する。検索かタグの絞り込みを始めると、範囲を「下の階層もまとめて」にする。解除すると、始める前の範囲へ戻す
- 検索中と「下の階層もまとめて」の間は、子フォルダの行を出さず、文書だけを1本に並べる
- 空のフォルダと、一致する文書が無い場合は、文を分ける。空のフォルダでも、ツリーと `Folder_Submission` は残す。文書の取得だけに失敗した場合は、取得できた子フォルダの行を残す

#### 移動 (`Folder_MoveModal`)

```mermaid
flowchart LR
  Folder_MoveModal["共通: モーダル<br>移動先の親を選ぶ"]
  Impact["公開範囲とパスコードの変化"]
  Agree["影響を確認しました"]
  Submit["移動"]

  Folder_MoveModal -->|"移動先を選び、すぐ下を見る"| Impact
  Impact -->|"公開範囲が緩むか、パスコードが変わる:<br>注意の色に引かれる"| Agree
  Agree ==>|"チェックを入れる"| Submit
  Impact -->|"影響が無いと分かり、下のボタンに移る"| Submit
  Impact -->|"今と同じ場所、困る影響: 移動先の選択に戻る"| Folder_MoveModal

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  classDef alert fill:#fdf1d3,stroke:#b7791f,color:#3b2a06
  class Submit primary
  class Folder_MoveModal shared
  class Agree alert
```

- `Folder_Manage` の「移動」と、設定の「別のフォルダへ移す」のどちらからも開く
- 移動先に選べないフォルダ (自分、下の階層、深さの上限) は、一覧に残して理由を添える
- 「子フォルダを作成」のモーダルで必須なのは、名前と、パスコード保護を選んだときのパスコードである。URLは空のままなら自動で決める

### 画面幅による違い

900pxを境に、2列と1列を切り替える。IDの並びは、読む順とTabの順に一致させる。

| 幅                 | 並び                                                                                                |
| :----------------- | :-------------------------------------------------------------------------------------------------- |
| 900px以上、2列の上 | `Folder_Heading`、`Folder_Manage` (`Folder_Heading` のうち公開範囲と件数は、この下)                 |
| 900px以上、左の列  | `Shared_FolderTree`、`Folder_Submission`                                                            |
| 900px以上、右の列  | `Folder_Tabs`、`Shared_TagFilter`、`Folder_Toolbar`、`Folder_List`                                  |
| 900px未満          | 同じ順で1列。`Shared_FolderTree` は閉じ、範囲の切り替えは、収まらなければ検索の欄の次の行へ折り返す |

### 仮説

| 流れ                                      | 種類 | 仮説                                               | もとにした傾向 | 外れると見直すもの                   |
| :---------------------------------------- | :--- | :------------------------------------------------- | :------------- | :----------------------------------- |
| `Folder_Heading` → `Folder_List` (2列)    | 狙い | 名前を確かめた後、左のツリーより先に右の一覧を見る | 次の作業       | ツリーの位置と、一覧のタイトルの強さ |
| `Folder_Heading` → `Folder_List` (1列)    | 狙い | 間の行を読まずに、一覧のタイトルへ移る             | 次の作業       | 一覧の前に置くものの数と高さ         |
| `Shared_FolderTree` → `Folder_Submission` | 予想 | 投稿したい人だけが見て、読む人は飛ばす             | 近さ           | 案内の位置、色、長さ                 |

## 状態: 設定

### 優先度

| 順位 | ID                                | 要素                                                        | 見せる目的                                         | 目立ち方                      |
| :--- | :-------------------------------- | :---------------------------------------------------------- | :------------------------------------------------- | :---------------------------- |
| 1    | `Folder_SaveBar`                  | 変更の有無、失敗の理由、「元に戻す」、「変更を保存」        | 保存していないと気付かせ、保存させる               | 強 (変更が無い間は中)         |
| 2    | `Folder_Form`                     | 名前、説明、URL、公開範囲、投稿の受け付け、タグの種類の上限 | 保存でまとめて変わる項目を直させる                 | 中                            |
| 3    | `Folder_Location`                 | 親のフォルダと、別のフォルダへ移すボタン                    | 今の場所と、公開範囲が親に縛られることを分からせる | 中                            |
| 4    | `Folder_Immediate`                | 別名とタグの管理                                            | 押すとすぐ変わる項目を、保存する項目と区別させる   | 弱                            |
| 5    | `Folder_Delete`                   | フォルダの削除                                              | 戻せない操作だと分からせ、ほかと取り違えさせない   | 強 (赤い面。最後に置く)       |
| 6    | `Folder_Tabs`                     | 「文書」と「設定」                                          | 文書へ戻らせる                                     | 中                            |
| 7    | `Folder_Heading`、`Folder_Manage` | 名前などと、「子フォルダを作成」と「移動」                  | どのフォルダの設定かを分からせる                   | 強 (名前)、弱 (ボタン)        |
| 8    | `Shared_FolderTree`               | フォルダのツリー                                            | 別のフォルダの設定へ移らせる                       | 中。900px未満は弱 (閉じた1行) |
| 9    | `Folder_Submission`               | 投稿の案内 (受け付けている場合)                             | 読む人に見えている案内を、確かめさせる             | 強 (緑の面)                   |

### 全体の流れ

設定の欄は、どの幅でも同じ順の1列に並び、保存のボタンは下端に固定する。流れが変わらないため、図は1つにする。

```mermaid
flowchart TD
  Start(["「設定」のタブを開く"])
  Shared_Header["共通: ヘッダー"]
  Folder_Heading["パンくず、名前、説明"]
  Folder_Manage["子フォルダの作成と移動"]
  Folder_Tabs["文書と設定のタブ"]
  Shared_FolderTree["共通: フォルダのツリー"]
  Folder_Submission["投稿の案内<br>（受け付けている場合）"]
  Folder_Location["場所（親のフォルダ）"]
  Folder_Form["保存する項目"]
  Folder_Immediate["すぐ変わる項目<br>（別名とタグの管理）"]
  Folder_SaveBar["変更の有無と保存ボタン"]
  Folder_Delete["フォルダの削除"]
  Folder_StateDocuments["状態: 文書"]
  subgraph Independent["独立（流れの中では見られない）"]
    Shared_Footer["共通: フッター"]
  end

  Start -->|"タブのすぐ下を見る"| Folder_Location
  Folder_Location -->|"直す項目を探し、下へ読み進める"| Folder_Form
  Folder_Form -->|"直し終え、下端に固定されたボタンに気付く"| Folder_SaveBar
  Folder_SaveBar -->|"項目に誤りがある: 誤りの欄に戻る"| Folder_Form
  Folder_SaveBar ==>|"変更を保存（同じ設定を開き直す）"| Folder_Heading
  Folder_Form -->|"別名かタグが目的: 下へ読み進める"| Folder_Immediate
  Folder_Immediate -->|"片付け終え、ほかの項目の作業に戻る"| Folder_Form
  Folder_Form -->|"削除が目的: 終わりまで下へ読み進める"| Folder_Delete
  Folder_Delete -->|"文書か子フォルダが残る: 理由を読み、<br>片付けるため上のタブに戻る"| Folder_Tabs
  Folder_Heading -->|"違うフォルダと気付く: ツリーに移る"| Shared_FolderTree
  Folder_Heading -.->|"別の画面が目的: 上端を見る"| Shared_Header
  Folder_Heading -->|"移動が目的: 名前のすぐ下を見る"| Folder_Manage
  Shared_FolderTree -.->|"投稿の案内が出ているか不安: すぐ下を見る"| Folder_Submission
  Folder_Submission -->|"出し方を変えたい: 投稿の項目に移る"| Folder_Form
  Shared_FolderTree ==>|"別のフォルダを選ぶ"| Folder_Location
  Folder_Tabs ==>|"「文書」（保存していない変更があれば、<br>破棄してよいかを確かめる）"| Folder_StateDocuments

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  classDef alert fill:#fdf1d3,stroke:#b7791f,color:#3b2a06
  class Folder_SaveBar primary
  class Shared_Header,Shared_FolderTree,Shared_Footer shared
  class Folder_Delete alert
```

### 重要な領域

#### 保存 (`Folder_SaveBar`)

- 保存していない変更は、離れる前に破棄してよいかを確かめる。タブ、ツリー、パンくず、ブラウザの「戻る」、ページを閉じる操作のどれでも同じにする
- 項目の誤りは欄の下に、保存の失敗は `Folder_SaveBar` に理由を出す。どちらも入力を残す。URLを変えると、前のURLは別名として残る。このことを欄の下に添える
- 公開範囲は、親のほうが厳しければ親に合わせる。実際に効く公開範囲と、その理由を選択肢の下に出す
- 移動だけは、保存していない変更を確認なしで捨てる。そのことを `Folder_Location` に先に書く

#### 削除とすぐ変わる項目 (`Folder_Delete`、`Folder_Immediate`)

- 文書か子フォルダが残るフォルダは削除できない。確認の前から、この条件と、元に戻せないことを書く。断られたら、何が残っているかを確認の下に出す
- 別名は、追加と削除を押した時点で変わる。上限に達したら追加を止め、理由を出す。タグの削除は、選んでいるフォルダと下の階層のすべての文書から外す。対象、範囲、戻せないことを示して確かめる

### 画面幅による違い

| ID                                       | 900px以上                                | 900px未満                                               | 読む順とTabの順                                       |
| :--------------------------------------- | :--------------------------------------- | :------------------------------------------------------ | :---------------------------------------------------- |
| `Folder_Heading`、`Folder_Manage`        | 2列の上                                  | 1列の先頭                                               | 1番目                                                 |
| `Shared_FolderTree`、`Folder_Submission` | 左の列                                   | 設定の欄の前。ツリーは閉じた1行                         | 2番目                                                 |
| `Folder_Tabs`                            | 右の列の先頭                             | ツリーと案内の下                                        | 3番目                                                 |
| 設定の欄                                 | 右の列                                   | 画面の幅いっぱい                                        | 場所、基本情報、URLと別名、公開範囲、投稿、タグ、削除 |
| `Folder_SaveBar`                         | 右の列の下端に固定。最後の欄の後で止まる | 同じ。1行に収まらなければ、状態の文とボタンの行を分ける | 最後                                                  |

### 仮説

| 流れ                               | 種類 | 仮説                                               | もとにした傾向 | 外れると見直すもの                   |
| :--------------------------------- | :--- | :------------------------------------------------- | :------------- | :----------------------------------- |
| `Folder_Form` → `Folder_SaveBar`   | 狙い | 値を変えると、固定されたボタンで保存が要ると気付く | 固定           | 状態の文と、ボタンの固定             |
| `Folder_SaveBar` → `Folder_Form`   | 狙い | 誤りがあると、直す欄へ戻る                         | 元の作業       | 誤りの欄への移り方                   |
| `Folder_Form` → `Folder_Immediate` | 予想 | 別名とタグも、保存するまで変わらないと思い込む     | 読む向き       | すぐ変わることの示し方と、欄の分け方 |

## 操作

| 操作                                                                        | 受け付けない条件                                                                                       | 結果                                                                             | 次に見せるもの               | フォーカス                                                                             |
| :-------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------- | :--------------------------- | :------------------------------------------------------------------------------------- |
| `Shared_Passcode` で解錠する                                                | [passcode.md](../shared/passcode.md) に従う                                                            | 文書の状態へ移る                                                                 | `Folder_Heading`             | `Folder_Heading` の名前                                                                |
| 一覧の文書を押す                                                            | -                                                                                                      | 閲覧ページへ移る                                                                 | 閲覧ページのタイトル         | 移動先の初期値                                                                         |
| 一覧の子フォルダか、パンくずの同じページのフォルダを押す                    | 保存していない変更の確認を取り消したとき                                                               | 名前、ツリー、一覧を選んだフォルダに替える。検索とタグの条件は残す               | `Folder_Heading`             | `Folder_Heading` の名前                                                                |
| 「リンクをコピー」を押す                                                    | -                                                                                                      | 選んでいるフォルダのURLをコピーし、結果を隣に出す                                | コピーの結果                 | 押したボタン                                                                           |
| `Folder_Toolbar` で検索する。Enterかボタン                                  | -                                                                                                      | 範囲を下の階層まで広げて引く。空なら解除する                                     | `Folder_List`                | 押した欄かボタン                                                                       |
| 検索語のチップを押す                                                        | -                                                                                                      | 検索を解除し、前の範囲へ戻す                                                     | `Folder_List`                | 検索の欄                                                                               |
| 範囲を切り替える                                                            | -                                                                                                      | 今のフォルダだけか、下の階層もまとめるかを変える                                 | `Folder_List`                | 押したボタン                                                                           |
| 一覧の「再試行」か「さらに読み込む」、`Folder_LoadError` の「再試行」を押す | 読み込み中                                                                                             | 取り直すか、続きを足す。続きの失敗では、読み込んだ行を残す                       | 足した最初の行か、失敗の理由 | 足した最初の行。フォルダを取り直した場合は `Folder_Heading` の名前、失敗なら「再試行」 |
| `Folder_Submission` の「このフォルダへ投稿」を押す                          | -                                                                                                      | 投稿先を選んだ状態で、公開の画面を開く                                           | [home.md](home.md) の選択前  | 移動先の初期値                                                                         |
| `Folder_Tabs` を押す、左右のキー                                            | 保存していない変更の確認を取り消したとき                                                               | 文書と設定を切り替え、URLの `view` を変える                                      | 切り替えた中身               | 選んだタブ                                                                             |
| 作成のモーダルで「作成」、移動のモーダルで「移動」を押す (成功)             | 作成は、親の一覧を読み込めていないか、親が深さの上限。移動は、今と同じ場所か、影響の確認が済んでいない | 作ったか移したフォルダのページへ移る。移してもURLは変わらない                    | そのフォルダのパンくずと名前 | 移動先の初期値                                                                         |
| 作成か移動に失敗                                                            | -                                                                                                      | モーダルを残し、入力の誤りは欄の下、ほかの理由はボタンの上に出す                 | 失敗の理由                   | 誤りのある欄。無ければ押したボタン                                                     |
| 「変更を保存」を押す (成功)                                                 | 変更が無い、保存中、削除中                                                                             | 変えた項目だけを保存し、同じ設定を開き直す                                       | 保存の完了                   | 「設定」のタブ                                                                         |
| 「変更を保存」を押す (項目の誤り、失敗)                                     | 同上                                                                                                   | 理由を出し、入力を残す                                                           | 誤りのある欄か、失敗の理由   | 最初の誤りの欄。失敗なら「変更を保存」                                                 |
| 「元に戻す」を押す                                                          | 同上                                                                                                   | 入力を、保存済みの値へ戻す                                                       | `Folder_Form`                | 「設定」のタブ                                                                         |
| 別名を追加する (Enterか「追加」)、削除する                                  | 空、上限に達した、送信中                                                                               | その場で反映する。失敗したら欄の下に理由を出す                                   | 別名の一覧                   | 別名の欄                                                                               |
| タグの管理でタグを削除する                                                  | 削除中                                                                                                 | 確認の後に外し、外した文書の件数を出す                                           | 件数の文                     | 「タグを探す」の欄                                                                     |
| 「このフォルダを削除」を押す                                                | 保存中                                                                                                 | 確認を出す                                                                       | 確認の文                     | 「削除しない」                                                                         |
| 「削除しない」を押す                                                        | 削除中                                                                                                 | 確認と失敗の理由を消す                                                           | `Folder_Delete`              | 「このフォルダを削除」                                                                 |
| 「削除する」を押す (成功)                                                   | 保存中、削除中                                                                                         | 親のフォルダへ移る。最上位なら公開の画面へ移る。「戻る」で消したページに戻さない | 移った先の見出し             | 移動先の初期値                                                                         |
| 「削除する」を押す (失敗)                                                   | 同上                                                                                                   | 理由と、先に片付けるものを出す                                                   | 失敗の理由                   | 「削除する」                                                                           |

ツリーとタグの絞り込みの操作は、それぞれの共通部分に書く。

## 未対応

幅1280px、900px、899px、390px、320pxの画面で確かめた。失敗の応答は代用した。

| 対象                                 | 目指す形                                             | 今の実装                                                                                                                                                                                   |
| :----------------------------------- | :--------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ブラウザの「戻る」                   | 保存していない変更があれば、破棄してよいかを確かめる | 確認なしで文書へ戻り、入力が消える                                                                                                                                                         |
| 期限切れの文書が残るフォルダの削除   | 何が残っているかと、片付ける場所を示す               | 件数は0で一覧にも出ないのに、「文書が残っています」と断られる                                                                                                                              |
| 操作の後のフォーカス                 | 「操作」の表のとおり                                 | 解錠、一覧の子フォルダ、パンくず、検索語のチップ、「再試行」、「さらに読み込む」、保存の失敗、「元に戻す」、別名の追加と削除、「削除しない」、移動と削除の失敗の後に、どの要素にも残らない |
| 項目の誤り                           | 最初の誤りの欄へ移す                                 | 「変更を保存」に残る。390pxでは、誤りの欄と理由が画面の外にあり、押しても何も起きないように見える                                                                                          |
| `Folder_Submission` の目立ち方       | 一覧のタイトルより弱くする                           | 緑の面で、一覧より先に目を引く。900px未満では一覧の前で場所を取り、390pxの所有者の最初の画面には、子フォルダ2件と文書1件までしか入らない                                                   |
| 所有者の操作が出る時期               | 出るときに、読み始めた一覧を動かさない               | 所有者だと分かった時点で `Folder_Manage` と `Folder_Tabs` が加わり、一覧が下へずれる                                                                                                       |
| 保存と削除の完了                     | 済んだことを文で伝える                               | 保存の後はすぐ開き直すため「変更はありません。」だけが見える。削除の後は、移った先に何も出ない                                                                                             |
| ブラウザで取得してフォルダが無い場合 | 次にできることを添える                               | 「フォルダが見つかりません。」の1文だけで、移る先が無い                                                                                                                                    |
| すぐ変わる項目の示し方               | 別名とタグの管理は、保存を待たずに変わると分かる     | 保存する項目と同じ枠の中に並び、説明が無い                                                                                                                                                 |
| 640px未満の押せる範囲                | 高さ44px以上                                         | `Folder_Manage` が26px、リンクのコピーが28px、投稿のリンクが15px、タブが38px、検索のボタンが30px、範囲が28px、設定のボタンが30〜38px、タグの「削除」が15px                                 |
| 文字の大きさ、色、角丸               | 12px以上。`DESIGN.md` の役割の名前を使う             | タグの管理の補足と「削除」が11px。検索、範囲、設定の欄、投稿の案内に、標準の色と別の角丸が残っている                                                                                       |
