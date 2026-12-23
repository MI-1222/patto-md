# lib

画面から使うロジックを、関心事ごとのディレクトリに分けて置きます。ブラウザで動く処理のほか、SSR と Worker の入口から使う処理も含みます。

## ディレクトリ

| ディレクトリ                        | 内容                                                           |
| :---------------------------------- | :------------------------------------------------------------- |
| [`api/`](api/README.md)             | API の呼び出しと、公開と更新のパイプライン                     |
| [`collab/`](collab/README.md)       | 同時編集の接続、同期、参加者と状態の表示                       |
| [`documents/`](documents/README.md) | 文書の一覧、絞り込み、一括の操作、有効期限の表示               |
| [`download/`](download/README.md)   | `.md` と zip のダウンロード                                    |
| [`editor/`](editor/README.md)       | 編集画面の認可と保存の状態遷移、画像の挿入                     |
| [`folders/`](folders/README.md)     | フォルダのツリー、表示、作成と設定の入力                       |
| [`format/`](format/README.md)       | 日時とファイルサイズの整形                                     |
| [`markdown/`](markdown/README.md)   | Markdown の HTML への描画と、画像の参照の照合                  |
| [`math/`](math/README.md)           | 数式の描画 (Temml)                                             |
| [`merge/`](merge/README.md)         | 本文と添付の 3 方向の統合                                      |
| [`mermaid/`](mermaid/README.md)     | Mermaid の図の描画 (pele)                                      |
| [`ogp/`](ogp/README.md)             | OGP のメタデータの決定と、OGP 画像の生成                       |
| [`publish/`](publish/README.md)     | 公開するファイルの走査と、投稿先とタグの入力                   |
| [`revisions/`](revisions/README.md) | リビジョンの差分の計算と折りたたみ                             |
| [`session/`](session/README.md)     | 文書の所有者と編集の権限の判定                                 |
| [`shell/`](shell/README.md)         | 閲覧ページとフォルダのページを静的な HTML で返す Worker の処理 |
| [`site/`](site/README.md)           | 正規のオリジンへの転送と、保存した情報の移行の画面             |
| [`storage/`](storage/README.md)     | ブラウザへの保存と、画像の圧縮とメタデータの除去               |
| [`ui/`](ui/README.md)               | 汎用の React フックと、DOM の操作の関数                        |
| [`viewer/`](viewer/README.md)       | 閲覧ページの本文の機能 (行番号リンク、ブラウザでの描画、印刷)  |

## 関係図

矢印は import の向きで、各要素は下のディレクトリを緑で表します。主なディレクトリと主な矢印に絞っています。`api/` には `api/pipeline/` を含めています。

```mermaid
flowchart LR
  shell["shell/"]
  collab["collab/"]
  session["session/"]
  documents["documents/"]
  api["api/"]
  download["download/"]
  storage["storage/"]
  publish["publish/"]
  editor["editor/"]
  viewer["viewer/"]
  ui["ui/"]
  markdown["markdown/"]
  math["math/"]
  mermaid["mermaid/"]
  ogp["ogp/"]

  shell --> api
  shell --> ogp
  collab --> api
  collab --> storage
  session --> api
  session --> storage
  documents --> api
  documents --> download
  documents --> storage
  api --> storage
  api --> markdown
  api --> ogp
  publish --> storage
  editor --> markdown
  viewer --> markdown
  viewer --> math
  viewer --> mermaid
  viewer --> ui
  ui --> markdown
  ui --> math
  ui --> mermaid
  ogp --> markdown
  markdown --> math

  classDef sub fill:#e6efe3,stroke:#6a8a5f,stroke-width:1px,color:#1b2430
  class shell,collab,session,documents,api,download,storage,publish,editor,viewer,ui,markdown,math,mermaid,ogp sub
```

## 担当する範囲

- 通信、変換、判定、状態遷移など、画面の部品から切り離せる処理
- 部品から使う React のフック (`ui/`、`collab/`、`session/`)

## 担当しない範囲

- 画面の描画と操作は [`components/`](../components/README.md) に置きます。`lib/` は `components/`、`layouts/`、`pages/` を import しません
- API と共有するスキーマ、定数、規則は `packages/shared` に置きます

## 注意

- テストは、各ディレクトリの `__tests__/` に置きます
