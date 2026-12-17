import { describe, expect, it } from 'vitest';
import { extractDescription, renderMarkdown } from '../renderer';
import { trimMath } from '../pandocMath';

describe('Markdownレンダリングパイプライン(renderMarkdown)', () => {
  it('GFM拡張構文(テーブル、打ち消し線、タスクリスト)を正常にHTML変換する。', async () => {
    const markdown = `
| 項目 | 値 |
| :--- | :--- |
| 言語 | TypeScript |

これは ~~取り消し線~~ です。

- [x] 完了タスク
- [ ] 未完了タスク
`;

    const { html } = await renderMarkdown(markdown);

    expect(html).toContain('<table');
    expect(html).toContain('項目</th>');
    expect(html).toContain('TypeScript</td>');
    expect(html).toContain('<del>取り消し線</del>');
    expect(html).toContain('type="checkbox"');
  });

  it('テーブル要素にtable-containerラッパーと左側アンカーリンクを付与する。', async () => {
    const markdown = `
| 列1 | 列2 |
|---|---|
| A | B |
`;

    const { html } = await renderMarkdown(markdown);

    expect(html).toContain('class="table-container line-block"');
    expect(html).toContain('class="table-scroll"');
    expect(html).toContain('class="line-anchor"');
    expect(html).toContain('data-line="2"');
    expect(html).toContain('id="L2"');
    expect(html).toContain('<table');
    // 内部の `table` 要素には重複して `data-line` が付与されていないこと。
    expect(html).not.toMatch(/<table[^>]*data-line=/);
  });

  it('箇条書き項目(li)にアンカーを付与し、内部段落(p)との二重化を防止する。', async () => {
    const markdown = `
- 箇条書き1

- 箇条書き2
`;

    const { html } = await renderMarkdown(markdown);
    // `line-anchor` ボタンの出現回数が箇条書き項目数(2個)と一致すること(p要素への二重付与防止)。
    const anchorMatches =
      html.match(/role="button"[^>]*class="[^"]*line-anchor[^"]*"/g) || [];
    expect(anchorMatches).toHaveLength(2);

    // p要素には `line-block` が付与されていないこと。
    expect(html).not.toMatch(/<p[^>]*class="[^"]*line-block/);
  });

  it('見出し要素に推測可能なidおよびアンカーリンクを自動付与する。', async () => {
    const markdown = `
# システム概要
## アーキテクチャ設計
`;

    const { html } = await renderMarkdown(markdown);

    expect(html).toContain('<h1 id="システム概要"');
    expect(html).toContain('data-heading-id="システム概要"');
    expect(html).toContain('class="line-block"');
    expect(html).toContain('<h2 id="アーキテクチャ設計"');
    expect(html).toContain('data-heading-id="アーキテクチャ設計"');
    expect(html).toContain('heading-anchor');
    expect(html).toContain('role="button"');
  });

  it('コードブロックのシンタックスハイライトクラスを付与する。', async () => {
    const markdown = `
\`\`\`typescript
const greeting: string = "hello";
\`\`\`
`;

    const { html } = await renderMarkdown(markdown);

    expect(html).toContain('class="language-typescript line-block"');
    expect(html).toContain('class="language-typescript code-highlight"');
    expect(html).toContain('token keyword');
    expect(html).toContain('token string');
  });

  it('ブロック要素およびコード行に原本行番号属性(data-line)を付与する。', async () => {
    const markdown = `
# タイトル

段落テキストです。

\`\`\`typescript
const a = 1;
const b = 2;
\`\`\`
`;

    const { html } = await renderMarkdown(markdown);

    // 見出しの行番号と左側アンカー。
    expect(html).toContain('id="タイトル"');
    expect(html).toContain('data-line-start="2"');
    expect(html).toContain('data-line="2"');
    expect(html).toContain('heading-anchor');
    expect(html).toContain('data-heading-id="タイトル"');

    // 段落の行番号と左側アンカー。
    expect(html).toContain('data-line-start="4"');
    expect(html).toContain('id="L4"');
    expect(html).toContain('line-anchor');
    expect(html).toContain('data-line="4"');
    expect(html).toContain('段落テキストです。');
    // コードブロック親要素の行番号。
    expect(html).toContain('data-line-start="6"');
    expect(html).toContain('data-line-end="9"');
    expect(html).toContain('data-line="6"');
    expect(html).toContain('id="L6"');
    // コードブロック各行の原本行番号(フェンスの次行である7, 8)。
    expect(html).toContain('data-line="7"');
    expect(html).toContain('id="L7"');
    expect(html).toContain('data-line="8"');
    expect(html).toContain('id="L8"');
    expect(html).toContain('class="code-line"');
    expect(html).toContain('class="line-number"');
    expect(html).toContain('data-line="7"');
    expect(html).toContain('data-line="8"');
  });

  it('4スペースインデントコードブロックで1行目から正確に原本行番号を採番する。', async () => {
    const markdown = [
      '# タイトル', // 1行目
      '', // 2行目
      '    const a = 1;', // 3行目 (インデントコードブロック開始)
      '    const b = 2;', // 4行目
    ].join('\n');

    const { html } = await renderMarkdown(markdown);

    // インデントコードブロックではフェンス行が存在しないため、コード行が開始行(3行目)から採番される。
    expect(html).toContain('data-line="3"');
    expect(html).toContain('id="L3"');
    expect(html).toContain('data-line="4"');
    expect(html).toContain('id="L4"');
  });

  it('チルダフェンス(~~~)コードブロックでフェンス次行から正確に原本行番号を採番する。', async () => {
    const markdown = [
      '~~~python', // 1行目
      'print("hello")', // 2行目
      'print("world")', // 3行目
      '~~~', // 4行目
    ].join('\n');

    const { html } = await renderMarkdown(markdown);

    // チルダフェンスの場合もフェンス次行(2行目)から正しく採番される。
    expect(html).toContain('data-line="2"');
    expect(html).toContain('id="L2"');
    expect(html).toContain('data-line="3"');
    expect(html).toContain('id="L3"');
  });

  it('悪意あるスクリプトや不正属性をサニタイズして除去する。', async () => {
    const maliciousMarkdown = `
# タイトル
<script>alert("XSS")</script>
<img src="x" onerror="alert(1)" />
<a href="javascript:alert(1)">危険なリンク</a>
`;

    const { html } = await renderMarkdown(maliciousMarkdown);

    expect(html).not.toContain('<script>');
    expect(html).not.toContain('alert("XSS")');
    expect(html).not.toContain('onerror');
    expect(html).not.toContain('javascript:alert(1)');
    expect(html).toContain('<h1 id="タイトル"');
  });

  it('assetBaseUrlが指定された場合、/api/assets/の画像パスを絶対URLへ解決する。', async () => {
    const markdown = `
![サンプル画像](/api/assets/temp/uploads/123/image.png)
![外部画像](https://example.com/external.png)
`;

    const { html } = await renderMarkdown(markdown, {
      assetBaseUrl: 'https://api.patto-md.local',
    });

    expect(html).toContain(
      'src="https://api.patto-md.local/api/assets/temp/uploads/123/image.png"',
    );
    expect(html).toContain('src="https://example.com/external.png"');
  });

  it('assetBaseUrlが未指定の場合、元の相対パスを維持する。', async () => {
    const markdown = `
![サンプル画像](/api/assets/temp/uploads/123/image.png)
`;

    const { html } = await renderMarkdown(markdown);

    expect(html).toContain('src="/api/assets/temp/uploads/123/image.png"');
  });

  it('Mermaidコードブロックをシンタックスハイライトから除外し、プレースホルダーとして出力する。', async () => {
    const markdown = `
\`\`\`mermaid
flowchart TD
    A[開始] --> B{判定}
    B -->|Yes| C[完了]
    B -->|No| D[終了]
\`\`\`
`;

    const { html } = await renderMarkdown(markdown);

    expect(html).toContain('class="mermaid-block"');
    expect(html).toContain('data-mermaid-code="flowchart TD');
    expect(html).toContain('<pre class="mermaid"');
    expect(html).not.toContain('class="language-mermaid');
    expect(html).not.toContain('token keyword');
    expect(html).toContain('A[開始] --> B{判定}');
  });
});

describe('数式の原文の出力(renderMarkdown)', () => {
  it('行内の数式を、エスケープで崩さずに描画前の要素として出力する。', async () => {
    const markdown = '行内の $E = mc^2$ と $a \\, b$ です。';

    const { html } = await renderMarkdown(markdown);

    expect(html).toContain(
      '<code class="math-inline math-source">E = mc^2</code>',
    );
    expect(html).toContain(
      '<code class="math-inline math-source">a \\, b</code>',
    );
  });

  it('別行立ての数式を、ハイライトの分解と行番号の付与から外して出力する。', async () => {
    const markdown = [
      '$$',
      '\\begin{aligned}',
      'a &= b + c \\\\',
      '  &= d',
      '\\end{aligned}',
      '$$',
    ].join('\n');

    const { html } = await renderMarkdown(markdown);

    expect(html).toContain(
      [
        '<div class="math-display math-source">\\begin{aligned}',
        'a &#x26;= b + c \\\\',
        '  &#x26;= d',
        '\\end{aligned}</div>',
      ].join('\n'),
    );
    expect(html).not.toContain('code-line');
    expect(html).not.toContain('line-number');
    expect(html).not.toContain('language-math');
  });

  it('エスケープしたドルとコードの中のドルは、数式にしない。', async () => {
    const markdown = '金額の \\$100 と、コードの `$x$` です。';

    const { html } = await renderMarkdown(markdown);

    expect(html).toContain('金額の $100 と、コードの <code>$x$</code> です。');
    expect(html).not.toContain('math-source');
  });

  it('行の中の二重のドルは、後ろに文字が続いても行内の数式として出力する。', async () => {
    const markdown = ['$$a^2$$。', '', '$$c$$ と $$d$$'].join('\n');

    const { html } = await renderMarkdown(markdown);

    expect(html).toContain(
      '<code class="math-inline math-source">a^2</code>。',
    );
    expect(html).toContain(
      '<code class="math-inline math-source">c</code> と <code class="math-inline math-source">d</code>',
    );
    expect(html).not.toContain('math-display');
  });

  it('箇条書きと引用の中の数式を、それぞれの構造の中に出力する。', async () => {
    const markdown = [
      '- 項目',
      '\t- $$',
      '\t  e = 1',
      '\t  $$',
      '',
      '> $$f$$。',
    ].join('\n');

    const { html } = await renderMarkdown(markdown);

    expect(html).toMatch(
      /<li[^>]*><span[^>]*class="line-anchor"[^>]*><span[^>]*>#<\/span><\/span>\s*<div class="math-container"[^>]*><div class="math-display math-source">e = 1<\/div><\/div>\s*<\/li>/,
    );
    expect(html).toMatch(
      /<blockquote[^>]*>[\s\S]*<code class="math-inline math-source">f<\/code>。[\s\S]*<\/blockquote>/,
    );
  });

  it('箇条書きの項目と引用の直下の別行立ての数式には、親と重なる行のアンカーを付けない。', async () => {
    const markdown = [
      '- $$',
      '  e = 1',
      '  $$',
      '',
      '> $$',
      '> f',
      '> $$',
    ].join('\n');

    const { html } = await renderMarkdown(markdown);

    expect(html).toMatch(
      /<li data-line-start="1"[^>]*class="line-block"[^>]*><span[^>]*class="line-anchor"[^>]*><span[^>]*>#<\/span><\/span>\s*<div class="math-container" data-line-start="1" data-line-end="3" data-line="1"><div class="math-display math-source">e = 1<\/div><\/div>/,
    );
    expect(html).toMatch(
      /<div class="math-container" data-line-start="5" data-line-end="7" data-line="5"><div class="math-display math-source">f<\/div><\/div>\s*<\/blockquote>/,
    );
    // 項目と引用の 2 つだけ。
    expect(html.match(/class="line-anchor"/g)).toHaveLength(2);
  });

  it('閉じていない $$ と $ は、文字のまま残し、後ろの段落を数式にしない。', async () => {
    // Pandoc と同じく、数式は段落の中で閉じる必要がある。
    const markdown = [
      '閉じない $x の行。',
      '',
      '$$',
      'y',
      '',
      '残りの段落。',
    ].join('\n');

    const { html } = await renderMarkdown(markdown);

    expect(html).toContain('閉じない $x の行。</p>');
    expect(html).toMatch(/>\$\$\ny<\/p>/);
    expect(html).toMatch(/>残りの段落。<\/p>/);
    expect(html).not.toContain('math-source');
  });

  it('箇条書きの中で閉じていない $$ は、文字のまま残し、後ろの段落を数式にしない。', async () => {
    const markdown = ['- $$', '  x', '字下げなしの行', '', '最後の段落。'].join(
      '\n',
    );

    const { html } = await renderMarkdown(markdown);

    expect(html).toMatch(
      /<li[^>]*><span[^>]*class="line-anchor"[^>]*><span[^>]*>#<\/span><\/span>\$\$\nx\n字下げなしの行<\/li>\s*<\/ul>\s*<p[^>]*><span[^>]*class="line-anchor"[^>]*><span[^>]*>#<\/span><\/span>最後の段落。<\/p>/,
    );
    expect(html).not.toContain('math-source');
  });

  it('別行立ての数式は、表と同じく行番号と行のアンカーを持つ外側の要素で包む。', async () => {
    const markdown = ['前の段落。', '', '$$', 'x^2', '$$'].join('\n');

    const { html } = await renderMarkdown(markdown);

    expect(html).toContain(
      [
        '<div class="math-container line-block" data-line-start="3" data-line-end="5" data-line="3" id="L3">',
        '<span role="button" tabindex="0" class="line-anchor" data-line="3" aria-label="L3へのパーマリンク" title="クリックで行リンクをコピー (Shift+クリックで範囲選択)">',
        '<span class="line-anchor-icon" aria-hidden="true">#</span></span>',
        '<div class="math-display math-source">x^2</div></div>',
      ].join(''),
    );
  });

  it('描画に失敗する数式も、原文のまま出力する。', async () => {
    const markdown = ['$$', '\\frac{1}', '$$'].join('\n');

    const { html } = await renderMarkdown(markdown);

    expect(html).toContain(
      '<div class="math-display math-source">\\frac{1}</div>',
    );
  });

  it('中括弧が閉じていない数式は、Pandoc と同じく数式にせず文字のまま残す。', async () => {
    // 中括弧の中の $ は区切りとみなさないため、閉じの $$ が中括弧の中に入り、数式が閉じない。
    const markdown = ['$$', '\\frac{1}{', '$$'].join('\n');

    const { html } = await renderMarkdown(markdown);

    expect(html).toMatch(/>\$\$\n\\frac\{1\}\{\n\$\$<\/p>/);
    expect(html).not.toContain('math-source');
  });

  it('数式の中のタグを、要素にせず文字として出力する。', async () => {
    const markdown = '$<script>alert(1)</script>$';

    const { html } = await renderMarkdown(markdown);

    expect(html).not.toContain('<script>');
    expect(html).toContain(
      '<code class="math-inline math-source">&#x3C;script>alert(1)&#x3C;/script></code>',
    );
  });
});

describe('数式の区切り (Pandoc の規則、renderMarkdown)', () => {
  /** 出力した HTML から、行内の数式の原文を出現順に取り出す。 */
  async function extractInlineMath(markdown: string): Promise<string[]> {
    const { html } = await renderMarkdown(markdown);
    return Array.from(
      html.matchAll(
        /<code class="math-inline math-source">([\s\S]*?)<\/code>/g,
      ),
      (match) => match[1],
    );
  }

  it.each([
    ['閉じの $ の直前が空白', '$5から $ 10'],
    ['金額を空白で区切った表記', '価格は $5 と $10 です。'],
    ['閉じの $ の直後が数字', '$5と$10'],
    ['桁区切りのある金額', '$20,000 and $30,000'],
    ['開きの $ の直後が空白', '$ x $'],
    ['開きの $ の直後が全角の空白', '$\u3000x$'],
    ['閉じの $ の直前が改行', '$a\n$'],
    ['閉じる前に % のコメントが行末まで続く', '$x%c$ の後ろ'],
  ])(
    '%s の場合は数式にせず、$ を文字のまま残す。',
    async (_label, markdown) => {
      const { html } = await renderMarkdown(markdown);

      expect(await extractInlineMath(markdown)).toEqual([]);
      expect(html).toContain(markdown.split('\n')[0]);
    },
  );

  it.each([
    ['前後に句読点が続く', '$x$。', ['x']],
    ['前後に空白の無い文字が続く', 'a$b$c', ['b']],
    ['本文の中の空白と改行', '$a + b\nc$', ['a + b\nc']],
    ['\\ でエスケープした $', '$a\\$b$', ['a\\$b']],
    ['中括弧の中の $', '$\\text{cost $5}$', ['\\text{cost $5}']],
    ['$$ の数式の中の $ 1 つ', '前 $$a$b$$ 後', ['a$b']],
    [
      '閉じの $ の直前が全角の空白 (Pandoc は半角の空白とタブと改行だけを見る)',
      '$x\u3000$',
      ['x\u3000'],
    ],
  ])('%s は、数式として区切る。', async (_label, markdown, expected) => {
    expect(await extractInlineMath(markdown)).toEqual(expected);
  });

  it('区切れなかった $ は、後ろの別の $ と組み直さない。', async () => {
    // 1 つ目の $ は閉じの直前が空白で失敗し、2 つ目の $ は開きの直後が空白で失敗する。3 つ目と 4 つ目だけが数式になる。
    expect(await extractInlineMath('$x $ と $y$')).toEqual(['y']);
  });

  it('二重のドル ($$) の行内の数式は、空白や数字の規則によらず数式にする。', async () => {
    expect(await extractInlineMath('$$ a $$5')).toEqual(['a']);
  });

  /** 出力した HTML から、別行立ての数式の原文を出現順に取り出す。 */
  async function extractDisplayMath(markdown: string): Promise<string[]> {
    const { html } = await renderMarkdown(markdown);
    return Array.from(
      html.matchAll(/<div class="math-display math-source">([\s\S]*?)<\/div>/g),
      (match) => match[1],
    );
  }

  it.each([
    ['開きの $$ と同じ行に書いた式', ['$$ x^2', '$$'], ['x^2']],
    [
      '閉じの $$ を式と同じ行に書いた式',
      ['$$', '\\begin{aligned}', 'a', '\\end{aligned}$$'],
      ['\\begin{aligned}\na\n\\end{aligned}'],
    ],
    ['1 行に書いた式', ['$$x^2$$'], ['x^2']],
    ['前後に空白のある行の式', ['  $$x$$  '], ['x']],
  ])('%s を、別行立ての数式にする。', async (_label, lines, expected) => {
    expect(await extractDisplayMath(lines.join('\n'))).toEqual(expected);
  });

  it('段落の行の間にある $$ の数式は、段落を分けて別行立てにし、それぞれの行番号を保つ。', async () => {
    const markdown = ['前の段落', '$$', 'x', '$$', '後の段落'].join('\n');

    const { html } = await renderMarkdown(markdown);

    expect(html).toMatch(
      /<p data-line-start="1" data-line-end="1"[^>]*>(?:<span[^>]*><span[^>]*>#<\/span><\/span>)前の段落<\/p>/,
    );
    expect(html).toContain(
      '<div class="math-container line-block" data-line-start="2" data-line-end="4"',
    );
    expect(html).toContain('<div class="math-display math-source">x</div>');
    expect(html).toMatch(
      /<p data-line-start="5" data-line-end="5"[^>]*>(?:<span[^>]*><span[^>]*>#<\/span><\/span>)後の段落<\/p>/,
    );
  });

  it('行の中に書いた $$ の数式と、閉じの直後に文字が続く数式は、行内の数式にする。', async () => {
    const markdown = ['前の文 $$x$$ 後ろ', '', '$$', 'y', '$$。'].join('\n');

    expect(await extractDisplayMath(markdown)).toEqual([]);
    expect(await extractInlineMath(markdown)).toEqual(['x', 'y']);
  });

  it('空行を挟んだ $$ は、Pandoc と同じく数式にしない。', async () => {
    const markdown = ['$$', 'a', '', 'b', '$$'].join('\n');

    expect(await extractDisplayMath(markdown)).toEqual([]);
    expect(await extractInlineMath(markdown)).toEqual([]);
  });
});

describe('数式の原文の前後の空白 (trimMath)', () => {
  it('前後の空白と改行を除く。', () => {
    expect(trimMath('\n  x + y \t\n')).toBe('x + y');
  });

  it('末尾の空白が \\ の直後にある場合は、空白のコマンドを崩さないよう 1 文字だけ残す。', () => {
    expect(trimMath('a\\ \t\n')).toBe('a\\ ');
    expect(trimMath('a\\ ')).toBe('a\\ ');
  });
});

describe('プレーンテキスト抽出(extractDescription)', () => {
  it('各種Markdown記号を除去してプレーンテキストを抽出する。', () => {
    const markdown = `
# 見出し1
## 見出し2

これは **太字** と *斜体* と ~~取り消し~~ のテストです。

> これは引用文です。

- リスト1
- [リンクテキスト](https://example.com)
- ![画像代替テキスト](/path/to/img.png)

\`\`\`typescript
const code = 123;
\`\`\`

インラインの \`code\` も含まれます。
`;

    const description = extractDescription(markdown, 100);

    expect(description).not.toContain('#');
    expect(description).not.toContain('**');
    expect(description).not.toContain('const code = 123');
    expect(description).toContain('太字 と 斜体 と 取り消し のテストです');
    expect(description).toContain('リンクテキスト');
    expect(description).not.toContain('https://example.com');
    expect(description).toContain('インラインの code も含まれます');
  });

  it('バッククォートを含む行内コードを、区切りの長さに沿って内容だけに置き換える。', () => {
    // 3 個で囲んだ行内コードは、コードブロックとして丸ごと消えてはならない。
    expect(extractDescription('``` `code-a` と `code-b` について ```')).toBe(
      '`code-a` と `code-b` について',
    );
    // 2 個で囲んだ行内コードは、区切りのバッククォートを残してはならない。
    expect(
      extractDescription('# 題\n\n`` `code-a` と `code-b` について ``'),
    ).toBe('題 `code-a` と `code-b` について');
  });

  it('行内コードの内容は、Markdown の記法に見えても、除去せずそのまま残す。', () => {
    // 画像の記法を行内コードで囲んだ本文は、概要が「から」だけにならない。
    expect(
      extractDescription('`![](/photo1.jpg)` から `![](/photo4.jpg)`'),
    ).toBe('![](/photo1.jpg) から ![](/photo4.jpg)');
    // リンク、強調、見出しの記法も、行内コードの中では除去しない。
    expect(
      extractDescription('`[a](https://example.com)` と `**b**` と `# c`'),
    ).toBe('[a](https://example.com) と **b** と # c');
  });

  it('maxLengthを超える場合は省略記号(...)を付加する。', () => {
    const markdown = 'あ'.repeat(150);
    const result = extractDescription(markdown, 100);

    expect(result.length).toBe(103);
    expect(result.endsWith('...')).toBe(true);
  });

  it('空文字や無効な入力に対して空文字を返却する。', () => {
    expect(extractDescription('')).toBe('');
    expect(extractDescription(null as unknown as string)).toBe('');
  });
});
