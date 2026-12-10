/**
 * 画像の書き方ごとの事例表。
 *
 * 画像の参照を抽出して置換する経路 (Web、CLI、MCP) が、同じ書き方を同じ結果で扱うことを検査するための資料である。
 * 表を読み込むテストは、`source` から抽出した照合のパスが `paths` と一致し、
 * `IMAGE_NOTATION_ASSET_URLS` で置換した本文が `replaced` と一致することを確かめる。
 * テストからだけ読み込み、製品のコードからは読み込まない。
 */

/** 書き方の事例の 1 件。 */
export interface ImageNotationCase {
  /** 事例の名前。テストの名前に使う。 */
  name: string;
  /** Markdown の本文。本文のファイルはフォルダの最上位に置くものとする。 */
  source: string;
  /**
   * 照合するパス (`cleanPath`)。本文のファイルのあるフォルダからの相対パスで、重複を除き、辞書順に並べる。
   * 外部の URL、公開済みの画像の配信パス、画像の記法にならない書き方は含まない。
   */
  paths: string[];
  /** `IMAGE_NOTATION_ASSET_URLS` で画像の URL を置換した後の本文。 */
  replaced: string;
}

/** 置換先の URL の表。キーは照合のパス (`cleanPath`)。 */
export const IMAGE_NOTATION_ASSET_URLS: ReadonlyMap<string, string> = new Map([
  ['a.png', '/api/assets/k/a.png'],
  ['img/b.png', '/api/assets/k/b.png'],
  ['img/a_b.png', '/api/assets/k/a_b.png'],
  ['a&b.png', '/api/assets/k/a_b.png'],
  ['my img.png', '/api/assets/k/my_img.png'],
  ['first.png', '/api/assets/k/first.png'],
  ['second.png', '/api/assets/k/second.png'],
  ['a(1).png', '/api/assets/k/a_1_.png'],
]);

/** 書き方の事例の一覧。 */
export const IMAGE_NOTATION_CASES: readonly ImageNotationCase[] = [
  {
    name: 'インラインの画像',
    source: '![図](a.png)\n',
    paths: ['a.png'],
    replaced: '![図](/api/assets/k/a.png)\n',
  },
  {
    name: './ で始まるパス',
    source: '![図](./a.png)\n',
    paths: ['a.png'],
    replaced: '![図](/api/assets/k/a.png)\n',
  },
  {
    name: 'フォルダの中の画像',
    source: '![図](img/b.png)\n',
    paths: ['img/b.png'],
    replaced: '![図](/api/assets/k/b.png)\n',
  },
  {
    name: '同じ画像の、書き方の違う複数の参照',
    source: '![図](a.png)\n\n![図](./a.png)\n',
    paths: ['a.png'],
    replaced: '![図](/api/assets/k/a.png)\n\n![図](/api/assets/k/a.png)\n',
  },
  {
    name: 'alt に角括弧を含む画像',
    source: '![図 [1]](a.png)\n',
    paths: ['a.png'],
    replaced: '![図 [1]](/api/assets/k/a.png)\n',
  },
  {
    name: 'alt にパスと同じ文字列を含む画像',
    source: '![a.png](a.png "a.png")\n',
    paths: ['a.png'],
    replaced: '![a.png](/api/assets/k/a.png "a.png")\n',
  },
  {
    name: 'エスケープを含むパス',
    source: '![図](img/a\\_b.png)\n',
    paths: ['img/a_b.png'],
    replaced: '![図](/api/assets/k/a_b.png)\n',
  },
  {
    name: '文字参照を含むパス',
    source: '![図](a&amp;b.png)\n',
    paths: ['a&b.png'],
    replaced: '![図](/api/assets/k/a_b.png)\n',
  },
  {
    name: 'パーセントエンコードした空白を含むパス',
    source: '![図](my%20img.png)\n',
    paths: ['my img.png'],
    replaced: '![図](/api/assets/k/my_img.png)\n',
  },
  {
    name: '山括弧で囲んだ空白を含むパス',
    source: '![図](<my img.png>)\n',
    paths: ['my img.png'],
    replaced: '![図](/api/assets/k/my_img.png)\n',
  },
  {
    name: '山括弧と title',
    source: "![図](<my img.png> 'タイトル')\n",
    paths: ['my img.png'],
    replaced: "![図](/api/assets/k/my_img.png 'タイトル')\n",
  },
  {
    name: 'title 付きの画像',
    source: '![図](a.png "a.png の図")\n',
    paths: ['a.png'],
    replaced: '![図](/api/assets/k/a.png "a.png の図")\n',
  },
  {
    name: 'エスケープした丸括弧を含むパス',
    source: '![図](a\\(1\\).png)\n',
    paths: ['a(1).png'],
    replaced: '![図](/api/assets/k/a_1_.png)\n',
  },
  {
    name: '対になる丸括弧を含むパス',
    source: '![図](a(1).png)\n',
    paths: ['a(1).png'],
    replaced: '![図](/api/assets/k/a_1_.png)\n',
  },
  {
    name: '丸括弧で囲んだ title',
    source: '![図](a.png (図))\n',
    paths: ['a.png'],
    replaced: '![図](/api/assets/k/a.png (図))\n',
  },
  {
    name: '区切りに \\ を使ったパス',
    source: '![図](.\\img\\b.png)\n',
    paths: ['img/b.png'],
    replaced: '![図](/api/assets/k/b.png)\n',
  },
  {
    name: '引用とリストの中の画像と参照の定義',
    source:
      '> ![図](a.png)\n>\n> ![図][r]\n>\n> [r]: img/b.png\n\n- ![図](a.png)\n',
    paths: ['a.png', 'img/b.png'],
    replaced:
      '> ![図](/api/assets/k/a.png)\n>\n> ![図][r]\n>\n> [r]: /api/assets/k/b.png\n\n- ![図](/api/assets/k/a.png)\n',
  },
  {
    name: 'クエリとハッシュの保持',
    source: '![図](a.png?v=1#top)\n',
    paths: ['a.png'],
    replaced: '![図](/api/assets/k/a.png?v=1#top)\n',
  },
  {
    name: '参照形式の画像',
    source: '![図][r]\n\n[r]: a.png "図"\n',
    paths: ['a.png'],
    replaced: '![図][r]\n\n[r]: /api/assets/k/a.png "図"\n',
  },
  {
    name: '参照の定義のラベルがパスと同じ参照形式の画像',
    source: '![図][a.png]\n\n[a.png]: a.png\n',
    paths: ['a.png'],
    replaced: '![図][a.png]\n\n[a.png]: /api/assets/k/a.png\n',
  },
  {
    name: '省略した形の参照形式の画像',
    source: '![図][]\n\n![r]\n\n[図]: a.png\n[r]: img/b.png\n',
    paths: ['a.png', 'img/b.png'],
    replaced:
      '![図][]\n\n![r]\n\n[図]: /api/assets/k/a.png\n[r]: /api/assets/k/b.png\n',
  },
  {
    name: '山括弧で囲んだ参照の定義の URL',
    source: '![図][r]\n\n[r]: <my img.png>\n',
    paths: ['my img.png'],
    replaced: '![図][r]\n\n[r]: /api/assets/k/my_img.png\n',
  },
  {
    name: '次の行に書いた参照の定義の URL',
    source: '![図][r]\n\n[r]:\n  <my img.png>\n',
    paths: ['my img.png'],
    replaced: '![図][r]\n\n[r]:\n  /api/assets/k/my_img.png\n',
  },
  {
    name: '同じラベルの定義の重複 (先の定義を使う)',
    source: '![図][r]\n\n[r]: first.png\n[r]: second.png\n',
    paths: ['first.png'],
    replaced: '![図][r]\n\n[r]: /api/assets/k/first.png\n[r]: second.png\n',
  },
  {
    name: 'リンクの中の画像 (リンク先は置換しない)',
    source: '[![a.png](a.png)](a.png)\n',
    paths: ['a.png'],
    replaced: '[![a.png](/api/assets/k/a.png)](a.png)\n',
  },
  {
    name: '表の中の画像',
    source: '| 図 |\n| :-- |\n| ![a](a.png) |\n',
    paths: ['a.png'],
    replaced: '| 図 |\n| :-- |\n| ![a](/api/assets/k/a.png) |\n',
  },
  {
    name: '表の中で `|` を含むクエリ',
    source: '| 図 |\n| :-- |\n| ![a](a.png?q=1\\|2) |\n',
    paths: ['a.png'],
    replaced: '| 図 |\n| :-- |\n| ![a](/api/assets/k/a.png?q=1\\|2) |\n',
  },
  {
    name: '改行が CRLF の参照の定義',
    source: '![図][r]\r\n\r\n[r]:\r\n  a.png "図"\r\n',
    paths: ['a.png'],
    replaced: '![図][r]\r\n\r\n[r]:\r\n  /api/assets/k/a.png "図"\r\n',
  },
  {
    name: 'BOM で始まる本文',
    source: '\uFEFF![図](a.png)\n\n![図][r]\n\n[r]: a.png\n',
    paths: ['a.png'],
    replaced:
      '\uFEFF![図](/api/assets/k/a.png)\n\n![図][r]\n\n[r]: /api/assets/k/a.png\n',
  },
  {
    name: 'コードブロックとインラインコードの中の例 (抽出も置換もしない)',
    source: '```md\n![図](a.png)\n```\n\n`![図](a.png)` と書く。\n',
    paths: [],
    replaced: '```md\n![図](a.png)\n```\n\n`![図](a.png)` と書く。\n',
  },
  {
    name: 'HTML のコメントの中の例 (抽出も置換もしない)',
    source: '<!-- ![図](a.png) -->\n',
    paths: [],
    replaced: '<!-- ![図](a.png) -->\n',
  },
  {
    name: '画像ではないリンクと、本文の中のパスの文字列 (置換しない)',
    source: '[元の画像](a.png) と (a.png) と "a.png"\n',
    paths: [],
    replaced: '[元の画像](a.png) と (a.png) と "a.png"\n',
  },
  {
    name: '外部の URL と公開済みの画像の配信パス (照合しない)',
    source: '![図](https://example.com/a.png)\n\n![図](/api/assets/k/a.png)\n',
    paths: [],
    replaced:
      '![図](https://example.com/a.png)\n\n![図](/api/assets/k/a.png)\n',
  },
  {
    name: '画像の記法にならない書き方 (照合しない)',
    source: '<img src="a.png">\n\n![[a.png]]\n\n![図](my img.png)\n',
    paths: [],
    replaced: '<img src="a.png">\n\n![[a.png]]\n\n![図](my img.png)\n',
  },
];
