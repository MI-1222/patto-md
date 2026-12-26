# 利用規約 (`/terms`)

書き方と図の記号は [README.md](../README.md) にある。

## 概要

- **目的**: 利用の条件を、公開の前後に確かめられるようにする
- **最初に見せるもの**: 規約のタイトルと制定日
- **主な操作**: 読む
- **実装の入口**: `src/pages/terms.astro`

## 状態

| ID                | 名前 | 条件 |
| :---------------- | :--- | :--- |
| `Terms_StateRead` | 閲覧 | 常に |

状態が1つのため、移り変わりの図と出し分けは無い。

## 共通部分

| ID              | 設計書                                   | この画面での役割                                                   |
| :-------------- | :--------------------------------------- | :----------------------------------------------------------------- |
| `Shared_Header` | [page-frame.md](../shared/page-frame.md) | 弱いつながり。読み終えた人が元の作業へ戻る                         |
| `Shared_Footer` | [page-frame.md](../shared/page-frame.md) | 弱いつながり。末尾まで読んだ人が、情報の取り扱いと問い合わせへ移る |

## 状態: 閲覧

### 優先度

| 順位 | ID               | 要素             | 見せる目的                               | 目立ち方 |
| :--- | :--------------- | :--------------- | :--------------------------------------- | :------- |
| 1    | `Terms_Title`    | タイトルと制定日 | 規約であることと、いつの版かを示す       | 強       |
| 2    | `Terms_Headings` | 節の見出し       | 知りたい項目を、読まずに探せるようにする | 中       |
| 3    | `Terms_Body`     | 節ごとの短い本文 | 条件を読ませる                           | 中       |

### 全体の流れ

```mermaid
flowchart TD
  Start(["フッターのリンクから開く"])
  Shared_Header["共通: ヘッダー"]
  Terms_Title["タイトルと制定日"]
  Terms_Headings["節の見出し"]
  Terms_Body["節の本文"]
  Shared_Footer["共通: フッター"]

  Start -->|"タイトルから読み始める"| Terms_Title
  Terms_Title -->|"知りたい項目を探し、見出しを<br>下へ読み進める"| Terms_Headings
  Terms_Headings -->|"目的の項目を見つけ、すぐ下を見る"| Terms_Body
  Terms_Body -->|"ほかの項目も気になり、見出しに戻る"| Terms_Headings
  Terms_Body -.->|"確かめ終え、上端を見る"| Shared_Header
  Terms_Body -.->|"問い合わせたい: 下へ読み進める"| Shared_Footer

  classDef primary fill:#dbe7f7,stroke:#3f6aa8,stroke-width:3px,color:#1b2430
  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  class Terms_Title primary
  class Shared_Header,Shared_Footer shared
```

### 重要な領域

なし。文章だけの画面で、割り込むものが無い。

### 画面幅による違い

なし。どの幅でも1列で、上から順に読む。本文にTabで止まる要素は無い。

### 仮説

なし。節が少なく、見出しを拾っても通して読んでも、配置を変える理由にならない。

## 操作

なし。読むだけの画面で、本文に押せるものが無い。

## 未対応

なし。目指す形との差は残っていない。
