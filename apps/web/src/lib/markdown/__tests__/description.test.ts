import { describe, expect, it } from 'vitest';
import { extractDescription } from '../description';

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
