# layouts

全ページ共通の HTML の骨格を置くディレクトリです。メタタグ (OGP、Twitter Card、canonical、robots)、ヘッダー、フッター、全体のスタイルの読み込みをまとめます。

## ファイル

| ファイル           | 内容                                                                                   |
| :----------------- | :------------------------------------------------------------------------------------- |
| `BaseLayout.astro` | 共通のレイアウト。タイトルや OGP の値を props で受け取り、API の接続先をブラウザへ渡す |

## 担当する範囲

- `<head>` のメタタグと、Turnstile のスクリプトの読み込み (`includeTurnstile`)
- API の接続先の `window.__PATTO_API_URL__` への設定
- 静的なページを `workers.dev` で開いた場合の、ブラウザでの転送

## 担当しない範囲

- ヘッダーとフッターの中身は [`components/common`](../components/common/README.md) に置きます
- 文書ごとの OGP の値の決定は [`lib/ogp`](../lib/ogp/README.md)、静的な HTML への差し込みは [`lib/shell`](../lib/shell/README.md) が担当します

## 注意

- `lib/shell/shellTemplate.ts` は、このレイアウトが出力するタグ (robots の `noindex`、公開と更新の日時、`</head>`) を文字列で置き換えます。タグの書き方を変えると、置き換えが効かなくなります
- このディレクトリ単独のテストはありません
