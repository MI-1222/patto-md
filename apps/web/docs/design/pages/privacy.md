# 情報の取り扱い (`/privacy`)

書き方と図の記号は [README.md](../README.md) にある。

## 概要

- **目的**: 保存する情報と、その扱いを確かめられるようにする
- **最初に見せるもの**: タイトルと制定日
- **主な操作**: 読む。削除や開示を頼む人は、問い合わせのフォームを開く
- **実装の入口**: `src/pages/privacy.astro`

保存する情報、外部のサービス、削除の動作を変えるときは、同じ変更の中で本文も直す。

## 状態

| ID                  | 名前 | 条件 |
| :------------------ | :--- | :--- |
| `Privacy_StateRead` | 閲覧 | 常に |

状態が1つのため、移り変わりの図と出し分けは無い。

## 共通部分

| ID              | 設計書                                   | この画面での役割                               |
| :-------------- | :--------------------------------------- | :--------------------------------------------- |
| `Shared_Header` | [page-frame.md](../shared/page-frame.md) | 弱いつながり。読み終えた人が元の作業へ戻る     |
| `Shared_Footer` | [page-frame.md](../shared/page-frame.md) | 独立。問い合わせは、本文の末尾のリンクで足りる |

## 状態: 閲覧

### 優先度

| 順位 | ID                 | 要素                           | 見せる目的                               | 目立ち方      |
| :--- | :----------------- | :----------------------------- | :--------------------------------------- | :------------ |
| 1    | `Privacy_Title`    | タイトルと制定日               | 何の文章かと、いつの版かを示す           | 強            |
| 2    | `Privacy_Headings` | 節の見出し                     | 知りたい項目を、読まずに探せるようにする | 中            |
| 3    | `Privacy_Body`     | 節ごとの一覧と短い本文         | 保存する情報と注意を読ませる             | 中            |
| 4    | `Privacy_Contact`  | 問い合わせのフォームへのリンク | 削除や開示を頼む人に、窓口を示す         | 中 (太い下線) |

### 全体の流れ

```mermaid
flowchart TD
  Start(["フッターのリンクから開く"])
  Shared_Header["共通: ヘッダー"]
  Privacy_Title["タイトルと制定日"]
  Privacy_Headings["節の見出し"]
  Privacy_Body["節の一覧と本文"]
  Privacy_Contact["問い合わせのフォームへのリンク"]
  Form["フォーム<br>（新しいタブ）"]
  subgraph Independent["独立（流れの中では見られない）"]
    Shared_Footer["共通: フッター"]
  end

  Start -->|"タイトルから読み始める"| Privacy_Title
  Privacy_Title -->|"知りたい項目を探し、見出しを<br>下へ読み進める"| Privacy_Headings
  Privacy_Headings -->|"目的の項目を見つけ、すぐ下を見る"| Privacy_Body
  Privacy_Body -->|"ほかの項目も気になり、見出しに戻る"| Privacy_Headings
  Privacy_Headings -->|"削除を頼みたい: 末尾の節に移る"| Privacy_Contact
  Privacy_Contact ==>|"押す"| Form
  Privacy_Body -.->|"確かめ終え、上端を見る"| Shared_Header

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  class Privacy_Title primary
  class Shared_Header,Shared_Footer shared
```

### 重要な領域

なし。文章だけの画面で、割り込むものが無い。

### 画面幅による違い

なし。どの幅でも1列で、上から順に読む。Tabは本文の外部サービスのリンク、`Privacy_Contact` の順に止まる。

### 仮説

なし。節が少なく、見出しを拾っても通して読んでも、配置を変える理由にならない。

## 操作

| 操作                                                              | 受け付けない条件 | 結果                             | 次に見せるもの | フォーカス     |
| :---------------------------------------------------------------- | :--------------- | :------------------------------- | :------------- | :------------- |
| `Privacy_Contact` か、`Privacy_Body` の外部サービスのリンクを押す | -                | 新しいタブで開く。この画面は残る | 開いたページ   | 移動先の初期値 |

## 未対応

なし。目指す形との差は残っていない。
