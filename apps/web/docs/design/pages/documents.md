# 公開文書とマイ文書 (`/documents`)

書き方と図の記号は [README.md](../README.md) にある。`/documents` (公開文書) と `/documents?mine=1` (マイ文書) は、同じ部品で描くため、1つにまとめる。

## 概要

- **目的**: 公開文書では、読む文書を見つけて開く。マイ文書では、自分の文書を探し、期限が切れる前に手を打つ
- **最初に見せるもの**: 文書のタイトルと抜粋
- **主な操作**: 文書を開く。マイ文書では、整理、延長、削除も行う
- **実装の入口**: `src/pages/documents/index.astro`、`src/components/documents/DocumentListContainer.tsx`

## 状態

| ID                      | 名前       | 条件                                            |
| :---------------------- | :--------- | :---------------------------------------------- |
| `Documents_StatePublic` | 公開文書   | 全体公開の文書が1件以上ある                     |
| `Documents_StateMine`   | マイ文書   | `mine=1` で、自分の文書が1件以上ある            |
| `Documents_StateNone`   | 一覧が無い | 文書が無い、絞り込みで0件になる、取得に失敗する |

読み込み中は、行と同じ形の骨組みを一覧の位置に出す。先頭の欄は動かさない。選択中は、行の並びが変わらないため、それぞれの状態に含める。

```mermaid
flowchart LR
  Documents_StatePublic["公開文書"]
  Documents_StateMine["マイ文書"]
  Documents_StateNone["一覧が無い"]
  Viewer["閲覧ページ<br>（/p/:id）"]

  Documents_StatePublic ==>|"ヘッダーの「マイ文書」"| Documents_StateMine
  Documents_StateMine ==>|"ヘッダーの「公開文書」"| Documents_StatePublic
  Documents_StatePublic ==>|"行を押す"| Viewer
  Documents_StateMine ==>|"行を押す"| Viewer
  Documents_StatePublic ==>|"自動: 絞り込みで0件、取得に失敗"| Documents_StateNone
  Documents_StateMine ==>|"自動: 絞り込みで0件、取得に失敗"| Documents_StateNone
  Documents_StateNone ==>|"絞り込みを解除、再試行"| Documents_StatePublic
  Documents_StateNone ==>|"絞り込みを解除、再試行"| Documents_StateMine
```

対象、ページ、タグ、フォルダ、期限の絞り込みはURLに残し、ブラウザの「戻る」で同じ一覧を出す。ページ内の検索と選択は残さない。

### 出し分け

| 条件                                               | 出すもの                                                                                                       |
| :------------------------------------------------- | :------------------------------------------------------------------------------------------------------------- |
| 公開文書で、このブラウザから公開した文書           | タイトルの隣に「あなたの投稿」                                                                                 |
| マイ文書で、ログイン中                             | フォルダのツリーと、期限の絞り込み                                                                             |
| マイ文書で、未ログイン                             | このブラウザの記録にある文書だけ。端末を変えると見えないことと、ログインの案内を添え、タグの絞り込みは出さない |
| ログイン中で、アカウントに未保存の文書がある       | 件数とタイトル、まとめてアカウントに保存するボタン                                                             |
| 編集用トークンを持つ文書か、ログイン中の自分の文書 | 「⋯」に整理、延長、削除を足す                                                                                  |

## 共通部分

| ID                       | 設計書                                               | この画面での役割                                                                                                                                                                                                                                                 |
| :----------------------- | :--------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Shared_Header`          | [page-frame.md](../shared/page-frame.md)             | 弱いつながり。公開文書とマイ文書を切り替える唯一の場所で、今いるほうに印を付ける                                                                                                                                                                                 |
| `Shared_Footer`          | [page-frame.md](../shared/page-frame.md)             | 独立                                                                                                                                                                                                                                                             |
| `Shared_DocumentActions` | [document-actions.md](../shared/document-actions.md) | 行の右端の「⋯」。URLのコピー、Markdownのコピーとダウンロードを間に足す                                                                                                                                                                                           |
| `Shared_TagFilter`       | [tag-filter.md](../shared/tag-filter.md)             | ページをまたいで探す手段。ボタンは検索の隣に置く。候補と件数は、今の一覧と選んだフォルダの範囲で数える。タグの削除は出さない                                                                                                                                     |
| `Shared_FolderTree`      | [folder-tree.md](../shared/folder-tree.md)           | マイ文書でログイン中だけ。先頭に「すべての自分の文書」、続けて自分のフォルダを件数付きで並べ、最後に「新しいフォルダ」を置く (作るとそのページへ移る)。名前を押すと一覧を絞り込み、下の階層は矢印で開く。行はTabで移る。閉じている間の失敗は、開閉のボタンに出す |
| `Shared_Destination`     | [destination.md](../shared/destination.md)           | 一括の整理のモーダルで使う。最初から開き、誤りがある間は保存を止め、理由を欄の中に出す                                                                                                                                                                           |
| `Shared_Modal`           | [modal.md](../shared/modal.md)                       | 一括の整理、延長、削除に使う                                                                                                                                                                                                                                     |

`Shared_DocumentActions` で、この画面が決めることは次のとおりとする。

- コピーとダウンロードの成功は「⋯」の印をチェックに変えて示し、失敗はその行の下に理由を出す
- 整理、延長、削除に成功したら、ページを読み直さずに一覧だけを取り直し、`Documents_Result` に「「タイトル」を延長しました。」のように出す
- フォーカスは、同じ文書の「⋯」へ移す。文書が一覧から消えた場合は、同じ位置に来た行の「⋯」、行が残らない場合は `Documents_Reason` へ移す。ページの最後の1件を削除したら、1つ前のページへ戻る

## 状態: 公開文書

### 優先度

| 順位 | ID                       | 要素                                     | 見せる目的                                 | 目立ち方                                  |
| :--- | :----------------------- | :--------------------------------------- | :----------------------------------------- | :---------------------------------------- |
| 1    | `Documents_List`         | 行のタイトルと抜粋                       | 読みたい文書を見つけさせる                 | 強 (白い太字)。抜粋は中                   |
| 2    | `Documents_ExpiryAlert`  | 残り3日以内の印 (該当する行だけ)         | 読めなくなる前に開かせる                   | 強 (黄の枠と文字。ほかの行は、ほぼ無彩色) |
| 3    | `Documents_Meta`         | 期限、公開範囲、タグ、フォルダ、作成日時 | 似たタイトルの文書を見分けさせる           | 弱                                        |
| 4    | `Documents_Filters`      | このページ内の検索                       | 見えている文書から、早く探させる           | 弱                                        |
| 5    | `Shared_TagFilter`       | タグの絞り込み                           | ほかのページの文書も含めて探させる         | 弱。絞り込み中は中 (青)                   |
| 6    | `Documents_Pager`        | ページの番号と前後のボタン               | 続きがあると気付かせる                     | 弱                                        |
| 7    | `Shared_DocumentActions` | 行の「⋯」                                | 開かずにコピーかダウンロードをさせる       | 弱                                        |
| 8    | `Documents_Bulk`         | 選択の欄と、一括の操作                   | 複数の文書をまとめて扱わせる               | 弱。選択中は中 (緑の件数と行の地)         |
| 9    | `Documents_Publish`      | 「＋ 文書を公開」                        | 自分の文書を足したい人を、公開へ向かわせる | 強 (青の主要ボタン。「未対応」を参照)     |

`Documents_ExpiryAlert` は、タイトルより下の順位でも色で目を引く。見落とすと文書を読めなくなるため、意図して目立たせる。どの行にも色が付くと順位が崩れるので、枠と色は注意が要る状態だけに使い、「無期限」や残り日数は文字だけにする。

### 全体の流れ

```mermaid
flowchart TD
  Start(["画面を開く"])
  Shared_Header["共通: ヘッダー"]
  Documents_Publish["文書を公開"]
  Documents_Filters["ページ内の検索"]
  Shared_TagFilter["共通: タグの絞り込み"]
  Documents_List["行のタイトルと抜粋"]
  Documents_ExpiryAlert["残り3日以内の印"]
  Documents_Meta["期限、タグ、作成日時など"]
  Shared_DocumentActions["共通: 行の「⋯」"]
  Documents_Bulk["選択と一括の操作"]
  Documents_Pager["ページの送り"]
  Viewer["閲覧ページ"]
  subgraph Independent["独立（流れの中では見られない）"]
    Shared_Footer["共通: フッター"]
  end

  Start -->|"眺めている: 1件目のタイトルから読み始める"| Documents_List
  Start -->|"探すものがある: 一覧の上の入力欄の、<br>押せそうな見た目に引かれる"| Documents_Filters
  Start -.->|"自分の文書が目的: 上端を見る"| Shared_Header
  Start -.->|"公開が目的: 見出しの隣のボタンの、<br>押せそうな見た目に引かれる"| Documents_Publish
  Documents_List -->|"期限の近い行がある: 黄の色に引かれる"| Documents_ExpiryAlert
  Documents_ExpiryAlert -->|"どの文書かを確かめに、<br>同じ行のタイトルに戻る"| Documents_List
  Documents_List -->|"似たタイトルが並ぶ: 見分けるために、<br>すぐ下を見る"| Documents_Meta
  Documents_Meta -->|"違う文書と分かり、次のタイトルに移る"| Documents_List
  Documents_Filters ==>|"文字を入れ、行を絞る"| Documents_List
  Documents_Filters -->|"このページに無い: 隣のボタンに移る"| Shared_TagFilter
  Shared_TagFilter ==>|"絞り込み、1ページ目を出す"| Documents_List
  Documents_List -->|"見つからない: 下へ読み進める"| Documents_Pager
  Documents_Pager ==>|"次へ、前へ"| Documents_List
  Documents_List -.->|"開かずに使いたい: 行の右端に移る"| Shared_DocumentActions
  Documents_List -.->|"まとめて保存したい: 行の左端の、<br>押せそうな見た目に引かれる"| Documents_Bulk
  Documents_List ==>|"行を押す"| Viewer

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  classDef alert fill:#fdf1d3,stroke:#b7791f,color:#3b2a06
  class Documents_List primary
  class Shared_Header,Shared_TagFilter,Shared_DocumentActions,Shared_Footer shared
  class Documents_ExpiryAlert alert
```

### 重要な領域

- 行 (`Documents_List`) は、マイ文書でも同じ2段にし、列の見出しは出さない。1段目はタイトルと抜粋、2段目は `Documents_Meta` とする
- 行の全面が閲覧ページへのリンクで、チェックボックス、「⋯」、フォルダの名前 (フォルダのページへ移る) だけが別の操作になる
- タイトルは折り返して全部を見せ、抜粋は1行で切る。公開範囲は、全体公開なら出さない。多いタグは件数にまとめる
- 選択と一括の操作はマイ文書と同じ動きとし、[選択と一括の操作](#選択と一括の操作-documents_bulk)に書く。公開文書ではダウンロードが主になる

### 画面幅による違い

| ID                  | 640px以上             | 640px未満                       | 読む順とTabの順                                                                            |
| :------------------ | :-------------------- | :------------------------------ | :----------------------------------------------------------------------------------------- |
| `Documents_Publish` | 見出しの右            | 見出しの下                      | 1番目                                                                                      |
| `Documents_Filters` | 右に寄せる            | 画面の幅いっぱい                | 2番目。次に `Shared_TagFilter`                                                             |
| `Documents_Bulk`    | 一覧の上。1行に並べる | 一覧の上。折り返す              | 3番目                                                                                      |
| `Documents_List`    | 画面の幅で最大まで    | 抜粋が早く切れ、2段目が折り返す | 4番目。行ごとに、チェックボックス、タイトル、「⋯」、フォルダの順。最後に `Documents_Pager` |

### 仮説

| 流れ                                     | 種類 | 仮説                                                     | もとにした傾向 | 外れると見直すもの                |
| :--------------------------------------- | :--- | :------------------------------------------------------- | :------------- | :-------------------------------- |
| `Start` → `Documents_List`               | 狙い | 検索の欄やボタンより先に、1件目のタイトルを読む          | 読み始め       | 一覧の上に置く欄の数と高さ        |
| `Documents_Filters` → `Shared_TagFilter` | 狙い | ページ内だけの検索だと分かり、足りなければタグで絞り込む | 近さ、次の作業 | 入力欄の文言、2つの絞り込みの位置 |

## 状態: マイ文書

### 優先度

| 順位 | ID                        | 要素                                                             | 見せる目的                                         | 目立ち方                              |
| :--- | :------------------------ | :--------------------------------------------------------------- | :------------------------------------------------- | :------------------------------------ |
| 1    | `Documents_List`          | 行のタイトルと抜粋                                               | 自分の文書を見つけさせる                           | 強 (白い太字)                         |
| 2    | `Documents_ExpiryAlert`   | 残り3日以内、期限切れ、猶予の残り (該当する行だけ)               | 文書を失う前に、延長させる                         | 強 (黄か赤の枠と文字)                 |
| 3    | `Documents_AccountNotice` | 未ログインの注意とログイン、または未保存の文書の案内             | 端末を変えると文書を管理できなくなることを知らせる | 未ログインは中、未保存は強 (青の面)   |
| 4    | `Shared_FolderTree`       | フォルダのツリー                                                 | 件数が多いときに、場所から探させる                 | 中 (選んだ行の青の地)                 |
| 5    | `Documents_Filters`       | 期限の絞り込み (「期限が近い」「猶予中」) と、このページ内の検索 | 手を打つ文書だけを集めさせる                       | 弱。絞り込み中は中 (黄)               |
| 6    | `Shared_DocumentActions`  | 行の「⋯」                                                        | 整理、延長、削除をさせる                           | 弱                                    |
| 7    | `Documents_Bulk`          | 選択の欄と、一括の操作                                           | 同じ手入れを、まとめて済ませる                     | 弱。選択中は中 (緑の件数と行の地)     |
| 8    | `Shared_TagFilter`        | タグの絞り込み                                                   | フォルダをまたいで探させる                         | 弱。絞り込み中は中 (青)               |
| 9    | `Documents_Meta`          | 期限、公開範囲、タグ、フォルダ、作成日時                         | 似た文書を見分け、公開範囲を確かめさせる           | 弱                                    |
| 10   | `Documents_Pager`         | ページの番号と前後のボタン                                       | 続きがあると気付かせる                             | 弱                                    |
| 11   | `Documents_Publish`       | 「＋ 文書を公開」                                                | 次の文書の公開へ向かわせる                         | 強 (青の主要ボタン。「未対応」を参照) |

期限の印は、公開文書より重く扱う。期限切れの文書は、猶予の間に延長しないと回収できない。操作の結果 (`Documents_Result`) は、該当するときだけ一覧の上に出す。

### 全体の流れ

#### 900px以上 (フォルダのツリーを左に出す)

```mermaid
flowchart TD
  Start(["画面を開く"])
  Shared_Header["共通: ヘッダー"]
  Documents_Publish["文書を公開"]
  Shared_FolderTree["共通: フォルダのツリー"]
  Documents_Filters["期限の絞り込みと<br>ページ内の検索"]
  Shared_TagFilter["共通: タグの絞り込み"]
  Documents_AccountNotice["アカウントの案内"]
  Documents_List["行のタイトルと抜粋"]
  Documents_ExpiryAlert["期限の印"]
  Shared_DocumentActions["共通: 行の「⋯」"]
  Documents_Bulk["選択と一括の操作"]
  Documents_Pager["ページの送り"]
  Viewer["閲覧ページ"]
  subgraph Independent["独立（流れの中では見られない）"]
    Shared_Footer["共通: フッター"]
  end

  Start -->|"最近の文書が目的: 1件目から読み始める"| Documents_List
  Start -->|"場所を覚えている: 左上から読み始める"| Shared_FolderTree
  Start -->|"案内がある: 一覧の上の面の色に引かれる"| Documents_AccountNotice
  Start -.->|"公開文書が目的: 上端を見る"| Shared_Header
  Start -.->|"公開が目的: 見出しの隣のボタンの、<br>押せそうな見た目に引かれる"| Documents_Publish
  Documents_AccountNotice -->|"後でよいと判断し、下の一覧に移る"| Documents_List
  Shared_FolderTree ==>|"フォルダを選ぶ"| Documents_List
  Documents_Filters ==>|"絞り込む"| Documents_List
  Shared_TagFilter ==>|"絞り込む"| Documents_List
  Documents_List -->|"期限の近い行や切れた行がある: 色に引かれる"| Documents_ExpiryAlert
  Documents_ExpiryAlert -->|"残したい: 同じ行の右端に移る"| Shared_DocumentActions
  Documents_ExpiryAlert -->|"ほかにも無いか不安: 上の絞り込みに移る"| Documents_Filters
  Documents_ExpiryAlert -->|"消えてよいと分かり、次のタイトルに戻る"| Documents_List
  Documents_List -->|"何件も手入れしたい: 行の左端の、<br>押せそうな見た目に引かれる"| Documents_Bulk
  Documents_List -->|"見つからない: 下へ読み進める"| Documents_Pager
  Documents_List -.->|"ページをまたいで探したい: 上の右端に移る"| Shared_TagFilter
  Documents_Pager ==>|"次へ、前へ"| Documents_List
  Shared_DocumentActions ==>|"自動: 整理、延長、削除に成功"| Documents_List
  Documents_List ==>|"行を押す"| Viewer

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  classDef alert fill:#fdf1d3,stroke:#b7791f,color:#3b2a06
  class Documents_List primary
  class Shared_Header,Shared_FolderTree,Shared_TagFilter,Shared_DocumentActions,Shared_Footer shared
  class Documents_AccountNotice,Documents_ExpiryAlert alert
```

#### 900px未満 (フォルダのツリーを閉じる)

一覧に着いた後は900px以上と同じである。閉じたツリーと絞り込みが一覧の上に積まれ、1件目が下がる。

```mermaid
flowchart TD
  Start(["画面を開く"])
  Shared_FolderTree["共通: フォルダのツリー<br>（閉じた1行）"]
  Documents_Filters["期限、ページ内、<br>タグの絞り込み"]
  Documents_AccountNotice["アカウントの案内"]
  Documents_List["行のタイトルと抜粋"]

  Start -->|"最近の文書が目的: 欄を飛ばし、<br>1件目のタイトルに移る"| Documents_List
  Start -->|"今の範囲を確かめたい: 見出しの<br>すぐ下を見る"| Shared_FolderTree
  Start -->|"案内がある: 面の色に引かれる"| Documents_AccountNotice
  Shared_FolderTree ==>|"開いてフォルダを選ぶ（自動で閉じる）"| Documents_List
  Shared_FolderTree -->|"範囲が分かり、すぐ下を見る"| Documents_Filters
  Documents_Filters ==>|"絞り込む"| Documents_List
  Documents_AccountNotice -->|"後でよいと判断し、下へ読み進める"| Documents_List

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  classDef alert fill:#fdf1d3,stroke:#b7791f,color:#3b2a06
  class Documents_List primary
  class Shared_FolderTree shared
  class Documents_AccountNotice alert
```

### 重要な領域

#### 選択と一括の操作 (`Documents_Bulk`)

何も選ばない間は「このページをすべて選択」だけを出す。1件でも選ぶと、件数、選択の解除、ダウンロード、整理、延長、削除を出す。

```mermaid
flowchart TD
  Documents_List["行のチェックボックス"]
  Count["選択の件数"]
  Download["ダウンロード（zip）"]
  Manage["整理、延長、削除"]
  Blocked["管理できない文書を<br>含むという理由"]
  Modal["共通: モーダル<br>対象の件数、入力、確定"]
  Progress["進捗（済んだ件数）"]
  Wait["回数の上限による待ち"]
  Failures["失敗した文書と理由"]
  Documents_Result["操作の結果"]

  Documents_List ==>|"選ぶ、このページをすべて選択"| Count
  Count ==>|"選択を解除"| Documents_List
  Count -->|"手入れしたい: 隣のボタンに移る"| Manage
  Count -->|"手元に残したい: 隣のボタンに移る"| Download
  Download ==>|"自動: 一部か全部に失敗"| Documents_Result
  Manage -->|"押せない: すぐ下を見る"| Blocked
  Blocked -->|"外す文書を探し、選択に戻る"| Documents_List
  Manage ==>|"押す"| Modal
  Modal ==>|"キャンセル、Esc（選択は残る）"| Count
  Modal ==>|"確定する"| Progress
  Progress ==>|"自動: 上限に達する"| Wait
  Wait ==>|"自動: 待ち終える"| Progress
  Wait ==>|"中止する"| Failures
  Progress ==>|"自動: 一部か全部に失敗"| Failures
  Failures ==>|"失敗した分だけを再試行"| Progress
  Failures ==>|"閉じる（済んだ分を反映）"| Documents_List
  Progress ==>|"自動: すべて成功"| Documents_Result
  Documents_Result -->|"結果が分かり、一覧に戻る"| Documents_List

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  classDef alert fill:#fdf1d3,stroke:#b7791f,color:#3b2a06
  class Count primary
  class Modal shared
  class Blocked,Wait,Failures alert
```

- 選べるのは、画面に出ている文書だけとする。検索で隠れた文書は操作の対象に含めず、ページや絞り込みを変えて一覧から外れた文書は選択からも外す
- 続けて選ぶときに押し間違えないよう、選んでも行の位置を動かさない。整理、延長、削除は、選んだ文書をすべて管理できる場合だけ受け付ける
- 失敗しても、済んだ分は元に戻さない。上限を超える件数の延長と削除では、待ちが入ることと時間の目安を、確定の前に示す。処理中は閉じられず、待っている間だけ中止できる。処理していない間は、背景を押しても閉じる
- `Documents_BulkOrganizeModal`: 移すフォルダ (初めは「今のまま」)、付けるタグ、外すタグを入れる。文書ごとの今のタグは残す。変更が無い間と、同じタグが両方にある間は保存を止める。最初のフォーカスはフォルダの選択
- `Documents_BulkRenewModal`: 全件に同じ期間を選ぶ。どの文書の期限も縮めない期間を選んでおき、縮む文書があれば件数を黄色で示す。最初のフォーカスは選択中の期間
- `Documents_BulkDeleteModal`: 元に戻せないことと対象のタイトルを示し、多い場合は残りを件数で示す。最初のフォーカスは「キャンセル」

#### 絞り込みの重なり

- 期限、フォルダ、タグは重ねて効き、サーバーの全ページが対象になる。ページ内の検索は、その結果のうち見えているページだけを絞る。入力欄の文言で、範囲の違いを示す。期限の絞り込みは、もう一度押すと外れる
- フォルダで絞り込む間は、一覧の上に帯 (`Documents_FolderScope`) を出す。フォルダの名前と解除、「下の階層も含める」、フォルダのページへのリンクを置く。900px未満ではツリーを閉じるため、この帯が今の範囲を示す

#### アカウントの案内 (`Documents_AccountNotice`)

- 未ログインでは、この端末の記録だけだという注意の隣に、ログインのボタンを置く。ログインすると同じ一覧へ戻り、未保存の文書の案内に変わる
- 未保存の文書の案内は、件数とタイトルで自分の文書だと確かめさせてから、「すべてアカウントに保存」を押させる。保存すると、所有者がログイン中のアカウントになる。編集用トークンの無い文書は保存できない。一部だけ成功した場合は、保存した件数と失敗した件数を1つの文で示し、残りの案内を続けて出す

### 画面幅による違い

| 幅 (並びは、読む順とTabの順に一致させる) | 並び                                                                                                                                                                                                     |
| :--------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 900px以上、左の列                        | `Documents_Publish` (見出しの右)、`Shared_FolderTree`                                                                                                                                                    |
| 900px以上、右の列                        | `Documents_Filters`、`Shared_TagFilter`、`Documents_FolderScope`、`Documents_Result`、`Documents_AccountNotice`、`Documents_Bulk`、`Documents_List`、`Documents_Pager`                                   |
| 900px未満                                | 同じ順で1列。`Shared_FolderTree` は、選んだフォルダの名前を出した1行に閉じる                                                                                                                             |
| 640px未満                                | 同じ順で、検索を期限のボタンの下に、アカウントの案内のボタンを文の下に置く。1件目が下がるため、案内の文は短くする。一括の操作は折り返して3行になるため、下の行を選んだときも件数と操作が見える位置に置く |

### 仮説

| 流れ                                               | 種類 | 仮説                                               | もとにした傾向 | 外れると見直すもの                   |
| :------------------------------------------------- | :--- | :------------------------------------------------- | :------------- | :----------------------------------- |
| `Documents_List` → `Documents_ExpiryAlert`         | 狙い | タイトルを順に読む前に、手を打つ行に気付く         | 色             | 印の色と位置、近い期限を先に並べるか |
| `Documents_ExpiryAlert` → `Shared_DocumentActions` | 狙い | 印を見た後、同じ行の「⋯」から延長できると気付く    | 次の作業       | 延長を「⋯」の外に出すか              |
| `Start` → `Documents_AccountNotice`                | 予想 | 未保存の文書があると、一覧より先に青の面を見る     | 色             | 面の色と高さ、一覧の上に置くか       |
| `Documents_List` → `Documents_Bulk`                | 予想 | 下のほうの行を選んだ人は、上に出た操作に気付かない | 次の作業       | 一括の操作の位置                     |

## 状態: 一覧が無い

### 優先度

| 順位 | ID                                      | 要素                                    | 見せる目的                              | 目立ち方                              |
| :--- | :-------------------------------------- | :-------------------------------------- | :-------------------------------------- | :------------------------------------ |
| 1    | `Documents_Reason`                      | 文書が出ない理由と、次の操作            | なぜ空かを伝え、次にすることを1つに絞る | 0件は中 (点線の枠)、失敗は強 (赤の面) |
| 2    | `Documents_Filters`、`Shared_TagFilter` | 効いている期限、検索、タグ              | どの条件で0件になったかを確かめさせる   | 中 (絞り込み中は黄か青)               |
| 3    | `Documents_FolderScope`                 | 効いているフォルダ                      | 下の階層も探させるか、範囲を広げさせる  | 中 (青の枠)                           |
| 4    | `Shared_FolderTree`                     | フォルダのツリー (マイ文書でログイン中) | 別のフォルダを選ばせる                  | 中                                    |
| 5    | `Documents_AccountNotice`               | 未保存の文書の案内 (該当する場合だけ)   | 文書が別の場所に残っていると気付かせる  | 強 (青の面)                           |
| 6    | `Documents_Publish`                     | 「＋ 文書を公開」                       | 最初の文書の公開へ向かわせる            | 強 (青の主要ボタン。「未対応」を参照) |

### 全体の流れ

```mermaid
flowchart TD
  Start(["画面を開くか、絞り込む"])
  Shared_Header["共通: ヘッダー"]
  Documents_Reason["理由と次の操作"]
  Documents_Filters["期限の絞り込みと<br>ページ内の検索"]
  Shared_TagFilter["共通: タグの絞り込み"]
  Documents_FolderScope["フォルダの範囲の帯"]
  Shared_FolderTree["共通: フォルダのツリー"]
  Documents_AccountNotice["未保存の文書の案内"]
  Documents_Publish["文書を公開"]
  Lists["状態: 公開文書か<br>マイ文書"]
  Home["公開（/）"]
  subgraph Independent["独立（流れの中では見られない）"]
    Shared_Footer["共通: フッター"]
  end

  Start -->|"行が無い: 一覧の位置の枠の、<br>大きさに引かれる"| Documents_Reason
  Start -.->|"未保存の文書がある: 青の色に引かれる"| Documents_AccountNotice
  Start -.->|"一覧を間違えたと気付く: 上端を見る"| Shared_Header
  Documents_Reason -->|"条件を直したい: 上の欄に戻る"| Documents_Filters
  Documents_Reason -->|"タグを直したい: 上の欄に戻る"| Shared_TagFilter
  Documents_Reason -->|"フォルダが空: 上の帯に戻る"| Documents_FolderScope
  Documents_Reason -->|"別のフォルダを見たい: 左か上のツリーに移る"| Shared_FolderTree
  Documents_Publish ==>|"押す"| Home
  Start -.->|"公開が目的: 見出しの隣のボタンの、<br>押せそうな見た目に引かれる"| Documents_Publish
  Documents_AccountNotice ==>|"すべてアカウントに保存"| Lists
  Documents_Reason ==>|"絞り込みを解除、再試行"| Lists
  Documents_FolderScope ==>|"下の階層も含める、解除"| Lists
  Documents_Reason ==>|"文書を公開"| Home

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  classDef alert fill:#fdf1d3,stroke:#b7791f,color:#3b2a06
  class Documents_Reason primary
  class Shared_Header,Shared_TagFilter,Shared_FolderTree,Shared_Footer shared
  class Documents_AccountNotice alert
```

### 重要な領域

`Documents_Reason` は、当てはまる理由のうち、次の表の上にあるものを1つだけ出す。0件は失敗ではないため、赤や黄を使わない。

| 理由                         | 次の操作                                                                     |
| :--------------------------- | :--------------------------------------------------------------------------- |
| 取得に失敗した               | 「再試行」。前に出ていた行は残さない                                         |
| タグの条件に一致しない       | 「絞り込みを解除」。タグだけを外し、期限とフォルダは残す                     |
| 期限の条件に一致しない       | 「絞り込みを解除」。期限だけを外す                                           |
| フォルダが空                 | 下の階層を含めていなければ、「下の階層も含める」を案内する                   |
| 文書が1件も無い (ログイン中) | 「文書を公開」                                                               |
| 文書が1件も無い (未ログイン) | この端末の記録だけを探したことを示し、ログインのボタンと「文書を公開」を出す |
| ページ内の検索に一致しない   | 「絞り込みを解除」。見えているページだけが対象だと添え、ページの送りも残す   |

### 画面幅による違い

`Documents_Reason` は、一覧と同じ位置に、一覧と同じ幅で出す。ほかの要素の並びは「マイ文書」と同じである。640px未満では、ログインのボタンが縦に並ぶ。

### 仮説

| 流れ                         | 種類 | 仮説                                       | もとにした傾向 | 外れると見直すもの         |
| :--------------------------- | :--- | :----------------------------------------- | :------------- | :------------------------- |
| `Start` → `Documents_Reason` | 狙い | 行が無いことに戸惑わず、枠の中の理由を読む | 大きさ         | 枠の位置と、理由の文の長さ |

## 操作

1件の整理、延長、削除と「⋯」の開閉は [document-actions.md](../shared/document-actions.md) に、タグとフォルダの選び方は各共通部分に書く。「一覧の見出し」は、画面の先頭の「公開文書」「マイ文書」を指す。

| 操作                                                                               | 受け付けない条件                                            | 結果                                                                     | 次に見せるもの                           | フォーカス                                                  |
| :--------------------------------------------------------------------------------- | :---------------------------------------------------------- | :----------------------------------------------------------------------- | :--------------------------------------- | :---------------------------------------------------------- |
| `Documents_List` の行を押す、タイトルでEnter                                       | -                                                           | 閲覧ページへ移る                                                         | 閲覧ページのタイトル                     | 移動先の初期値                                              |
| 行のチェックボックスを押す (Space)、「このページをすべて選択」「選択を解除」を押す | -                                                           | 選択を変え、件数と一括の操作を出すか隠す                                 | `Documents_Bulk`                         | 押した要素。「選択を解除」は「このページをすべて選択」      |
| 一括の「ダウンロード (zip)」を押す                                                 | ダウンロード中。進捗をボタンに出す                          | 選んだ文書を1つのzipで保存する。選択は残る                               | 選択の件数。失敗があれば、その文書と理由 | 押したボタン                                                |
| 一括の整理、延長、削除を押す                                                       | 管理できない文書を含む (理由をすぐ下に出す)。ダウンロード中 | モーダルを開く                                                           | 対象の件数                               | モーダルごとの最初の要素                                    |
| 一括のモーダルで確定する (すべて成功)                                              | 変更が無い、入力の誤り (整理だけ)。処理中                   | 一覧を取り直す。残った文書の選択は保つ                                   | `Documents_Result`                       | 「このページをすべて選択」。行が無ければ `Documents_Reason` |
| 一括のモーダルで確定する (一部か全部に失敗、待ちの間に中止)                        | 同上                                                        | 済んだ件数と、失敗した文書と理由を出す。次の確定は、失敗した分だけになる | 失敗した文書                             | 失敗の理由                                                  |
| 一部が済んだモーダルを閉じる                                                       | 処理中                                                      | 済んだ分を一覧に反映する。失敗した文書の選択は残る                       | `Documents_List`                         | 押した一括の操作のボタン                                    |
| 期限の絞り込み、`Documents_FolderScope` の「下の階層も含める」を押す               | 読み込み中                                                  | 条件を切り替え、1ページ目を出す                                          | `Documents_List`                         | 押したボタン                                                |
| `Documents_Filters` の検索に入力する                                               | -                                                           | 見えているページを、タイトル、抜粋、IDで絞る。通信しない                 | `Documents_List`                         | 入力欄                                                      |
| `Documents_FolderScope` か `Documents_Reason` で絞り込みを解除する                 | -                                                           | その条件だけを外す                                                       | `Documents_List`                         | 一覧の見出し。検索の解除は入力欄                            |
| 「再試行」を押す (成功、失敗)                                                      | 読み込み中                                                  | 同じ条件で取り直す                                                       | 一覧か、失敗の理由                       | 成功は一覧の見出し、失敗は「再試行」                        |
| `Documents_Pager` の前へ、次へを押す                                               | 前か次が無い、読み込み中                                    | ページを替え、画面の先頭へ戻す。検索の文字は残る                         | `Documents_List` の1件目                 | 一覧の見出し                                                |
| `Documents_AccountNotice` でログインする                                           | -                                                           | ログインへ移り、同じURLへ戻る                                            | マイ文書と、未保存の文書の案内           | 移動先の初期値                                              |
| 「すべてアカウントに保存」を押す (1件以上に成功)                                   | 保存中                                                      | 一覧を取り直し、案内を消す。保存できない文書があれば残す                 | `Documents_Result`                       | `Documents_Result`                                          |
| 「すべてアカウントに保存」を押す (全部に失敗)                                      | 同上                                                        | 失敗を出し、案内を残す                                                   | `Documents_Result`                       | 押したボタン                                                |
| `Documents_Result` を閉じる                                                        | -                                                           | 結果の表示を消す                                                         | `Documents_List`                         | 一覧の見出し                                                |

## 未対応

幅1280pxと390pxの画面で確かめ、640pxと900pxの前後で配置を見た。整理、延長、削除、アカウントへの保存、失敗は、APIの応答を代用した。

| 対象                           | 目指す形                                                                                                    | 今の実装                                                                                                                                                                                                                                                                                                                                                         |
| :----------------------------- | :---------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ページの送りの失敗             | 前のページの行を残さず、`Documents_Reason` に失敗だけを出す                                                 | 前のページの行と選択が残り、一括の操作も押せる                                                                                                                                                                                                                                                                                                                   |
| 範囲外のページ                 | そのページに文書が無いことと、前へ戻る操作を示す                                                            | 文書があっても、1件も無い場合と同じ文が出る                                                                                                                                                                                                                                                                                                                      |
| 操作の後のフォーカス           | 「操作」の表と「共通部分」のとおり。失敗と結果は読み上げる                                                  | 整理と延長と削除の成功、一括の操作の成功と失敗、「選択を解除」、期限の絞り込み、絞り込みの解除、ページの送り、再試行、アカウントへの保存、結果を閉じた後に、どの要素にも残らない。取得の失敗と、アカウントへの保存の結果は、読み上げの対象になっていない                                                                                                         |
| `Documents_Publish` の目立ち方 | 順位に合わせ、副ボタンにする。主要の色は、この画面の主な操作に使わない                                      | どの状態でも、一覧のタイトルより先に目を引く青の主要ボタン。未保存の文書の案内があると、主要ボタンが2つ並ぶ                                                                                                                                                                                                                                                      |
| 選択中の `Documents_Bulk`      | 押した行を動かさない。下の行を選んでも、件数と操作が見える                                                  | 一括の操作が折り返して増え、390pxでは約100px、1280pxのマイ文書でも約40px、行が下がる。一覧の上に置いたままで、下の行を選ぶと画面の外にある                                                                                                                                                                                                                       |
| 640px未満の1件目の位置         | 最初の画面で、一覧が主役になる                                                                              | ログイン中のマイ文書では、1件目が画面の高さの6割ほどまで下がる。未保存の文書の案内があると、さらに下がる                                                                                                                                                                                                                                                         |
| 押せる範囲と文字の大きさ       | 640px未満の操作は高さ44px以上、文字は12px以上                                                               | 「⋯」が28px、期限の絞り込みとタグのボタンとページの送りが30px、検索が35px、「＋ 文書を公開」と「すべてアカウントに保存」が32px、「再試行」が24px、フォルダの帯の解除が20px、ほかの帯のボタンが26px、枠の中の「絞り込みを解除」と行のフォルダ名が16px、「中止する」が22px。幅によらず、一括の操作を押せない理由、ダウンロードの結果、未保存の文書のタイトルが11px |
| 期限の言葉と範囲               | 「期限が近い」は、絞り込みも行の印も残り3日以内にそろえる。猶予の言葉もそろえ、猶予の意味をタッチでも読める | 「期限が近い」の絞り込みは残り3日以内、行の黄色は残り24時間未満。「猶予中」と「猶予期間中」の2つの言い方がある。どちらの説明も、マウスを重ねたときにしか出ない                                                                                                                                                                                                   |
| 文言                           | 今の状態に合い、同じ操作は同じ言葉にする。1〜2文字だけの行を作らない                                        | 一部が済んだ一括のモーダルでも、閉じるボタンが「キャンセル」のまま。子の無いフォルダでも「下の階層も含める」を勧める。検索の解除だけ「フィルターをクリア」と書く。390pxでは、0件の理由の最後の1〜2文字だけが次の行に出る                                                                                                                                         |
| 色と角丸                       | `DESIGN.md` の役割の名前を使う                                                                              | 先頭の欄、一括の操作、案内、0件の枠、ページの送りに、標準の色と別の角丸が残っている                                                                                                                                                                                                                                                                              |
