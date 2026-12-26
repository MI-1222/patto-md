# 投稿先とタグ

`Shared_Destination`。文書を入れるフォルダと、付けるタグを決める欄。公開の画面と、公開した文書を整理するモーダル (1件ずつと一括) で使う。

- 実装: `src/components/destination/`、`src/components/folders/manage/FolderCreateModal.tsx`

## 優先度

| 順位 | 要素                 | 見せる目的                                            |
| :--- | :------------------- | :---------------------------------------------------- |
| 1    | フォルダの選択       | 自分のフォルダから選ばせる                            |
| 2    | ほかのフォルダの指定 | 投稿を受け付けているフォルダを、URLか名前で加えさせる |
| 3    | タグの入力           | 候補を見せながら、空白かカンマの区切りで入力させる    |

## 流れ

```mermaid
flowchart TD
  Folder["フォルダの選択"]
  Create["共通: モーダル<br>フォルダを作成"]
  Reference["ほかのフォルダの指定"]
  RefError["指定の誤り"]
  Tags["タグの入力と候補"]

  Folder -->|"選び終え、下へ読み進める"| Tags
  Folder -->|"入れたいフォルダが無い: すぐ下を見る"| Reference
  Folder ==>|"新しいフォルダ"| Create
  Create ==>|"自動: 作成に成功（選択済みにする）"| Folder
  Create ==>|"閉じる、Esc"| Folder
  Reference ==>|"加える（成功）"| Folder
  Reference ==>|"加える（失敗）"| RefError
  RefError -->|"理由を読み、入力を直す作業に戻る"| Reference

  classDef shared fill:#f4f4f2,stroke:#9a9a96,stroke-dasharray:4 3,color:#4a4a48
  classDef alert fill:#fdf1d3,stroke:#b7791f,color:#3b2a06
  class Create shared
  class RefError alert
```

- 未ログインでは「新しいフォルダ」を出さず、ログインすると自分のフォルダを選べると示す
- 作成のモーダルの外枠は [modal.md](modal.md) に従う。最初のフォーカスは、フォルダのタイトルの入力欄に置く

## 使う画面で決めること

- 欄を最初から開くか、必要な人にだけ開かせるか
- 指定に誤りがある間、送信を止めるかと、その理由を見せる場所

## 画面幅による違い

項目名と入力欄が1行に収まらない幅では、折り返す。順番は変えない。

## 未対応

なし。
