import { describe, it, expect } from 'vitest';
import { parseMarkdown } from '../parser';
import {
  reconcileAssets,
  cloneAstWithPreviewUrls,
  replaceMarkdownImageUrls,
  serializeMarkdownDestination,
} from '../reconcile';
import type { VirtualFile } from '../../../components/dropzone/types';

/** テスト用ダミー `File` オブジェクト生成ヘルパー。 */
function createDummyFile(name: string, content = 'dummy'): File {
  return new File([content], name, { type: 'image/png' });
}

/** テスト用 `VirtualFile` 生成ヘルパー。 */
function createVirtualFile(relativePath: string, file?: File): VirtualFile {
  const fileName = relativePath.split('/').pop() || 'test.png';
  return {
    file: file || createDummyFile(fileName),
    relativePath,
    isSizeExceeded: false,
    isTypeUnsupported: false,
  };
}

describe('reconcileAssets (仮想ファイルマップ突合エンジン)', () => {
  it('完全相対パス一致で正常に解決できること', async () => {
    const md = '![アーキテクチャ](images/arch.png)';
    const parsed = await parseMarkdown(md);

    const assetFiles = new Map<string, VirtualFile>([
      ['images/arch.png', createVirtualFile('images/arch.png')],
    ]);

    const result = reconcileAssets(parsed.imageRefs, assetFiles);

    expect(result.isComplete).toBe(true);
    expect(result.resolved.size).toBe(1);
    expect(result.missing.length).toBe(0);
    expect(result.unused.length).toBe(0);

    const resolved = result.resolved.get('images/arch.png')!;
    expect(resolved).toBeDefined();
    expect(resolved.matchType).toBe('exact');
    expect(resolved.relativePath).toBe('images/arch.png');
  });

  it('末尾サフィックス一致でルートフォルダ名差異を吸収して解決できること', async () => {
    const md = '![図](assets/diagram.png)';
    const parsed = await parseMarkdown(md);

    // ドロップされたファイル側にルートフォルダ名が付いている場合。
    const assetFiles = new Map<string, VirtualFile>([
      [
        'my-project/assets/diagram.png',
        createVirtualFile('my-project/assets/diagram.png'),
      ],
    ]);

    const result = reconcileAssets(parsed.imageRefs, assetFiles);

    expect(result.isComplete).toBe(true);
    expect(result.resolved.size).toBe(1);
    const resolved = result.resolved.get('assets/diagram.png')!;
    expect(resolved.matchType).toBe('suffix');
    expect(resolved.relativePath).toBe('my-project/assets/diagram.png');
  });

  it('大文字・小文字の差異(Case-insensitive)を吸収して解決できること', async () => {
    const md = '![スクリーンショット](images/SCREENSHOT.PNG)';
    const parsed = await parseMarkdown(md);

    const assetFiles = new Map<string, VirtualFile>([
      ['images/screenshot.png', createVirtualFile('images/screenshot.png')],
    ]);

    const result = reconcileAssets(parsed.imageRefs, assetFiles);

    expect(result.isComplete).toBe(true);
    const resolved = result.resolved.get('images/SCREENSHOT.PNG')!;
    expect(resolved.matchType).toBe('case-insensitive');
    expect(resolved.relativePath).toBe('images/screenshot.png');
  });

  it('バラドロップ時にファイル名単体(basename)フォールバックで解決できること', async () => {
    const md = '![図面](./sub/deep/path/figure1.png)';
    const parsed = await parseMarkdown(md);

    // バラドロップされたため相対パスがファイル名単体になっている。
    const assetFiles = new Map<string, VirtualFile>([
      ['figure1.png', createVirtualFile('figure1.png')],
    ]);

    const result = reconcileAssets(parsed.imageRefs, assetFiles);

    expect(result.isComplete).toBe(true);
    const resolved = result.resolved.get('sub/deep/path/figure1.png')!;
    expect(resolved.matchType).toBe('basename');
    expect(resolved.relativePath).toBe('figure1.png');
  });

  it('同名のファイルが複数存在する場合は誤突合を防ぎ曖昧として未解決にすること', async () => {
    const md = '![グラフ](assets/chart.png)';
    const parsed = await parseMarkdown(md);

    // 別ディレクトリに同名ファイルが2つ存在する場合。
    const assetFiles = new Map<string, VirtualFile>([
      ['dirA/chart.png', createVirtualFile('dirA/chart.png')],
      ['dirB/chart.png', createVirtualFile('dirB/chart.png')],
    ]);

    const result = reconcileAssets(parsed.imageRefs, assetFiles);

    expect(result.isComplete).toBe(false);
    expect(result.resolved.size).toBe(0);
    expect(result.missing.length).toBe(1);

    const missing = result.missing[0];
    expect(missing.cleanPath).toBe('assets/chart.png');
    expect(missing.reason).toBe('ambiguous_basename');
    expect(missing.candidatePaths).toEqual([
      'dirA/chart.png',
      'dirB/chart.png',
    ]);
  });

  it('ファイルが存在しない場合はnot_foundとして未解決にすること', async () => {
    const md = '![見つからない](missing.png)';
    const parsed = await parseMarkdown(md);

    const assetFiles = new Map<string, VirtualFile>();
    const result = reconcileAssets(parsed.imageRefs, assetFiles);

    expect(result.isComplete).toBe(false);
    expect(result.missing.length).toBe(1);
    expect(result.missing[0].cleanPath).toBe('missing.png');
    expect(result.missing[0].reason).toBe('not_found');
  });

  it('macOSのNFD濁点とMarkdownテキストのNFC濁点を正規化して一致させること', async () => {
    // 'ホ' + 結合濁点 (`NFD`)
    const nfdName = 'images/ホ\u3099タン.png';
    // 'ボ' (`NFC`)
    const nfcPathInMd = 'images/ボタン.png';

    const md = `![ボタン](${nfcPathInMd})`;
    const parsed = await parseMarkdown(md);

    const assetFiles = new Map<string, VirtualFile>([
      [nfdName, createVirtualFile(nfdName)],
    ]);

    const result = reconcileAssets(parsed.imageRefs, assetFiles);

    expect(result.isComplete).toBe(true);
    expect(result.resolved.size).toBe(1);
  });

  it('同一画像が複数回参照された場合でも漏れなく全参照ノードを紐付けること', async () => {
    const md = `
# タイトル
![1回目](shared.png)
本文テキスト。
![2回目](shared.png)
`;
    const parsed = await parseMarkdown(md);

    const assetFiles = new Map<string, VirtualFile>([
      ['shared.png', createVirtualFile('shared.png')],
    ]);

    const result = reconcileAssets(parsed.imageRefs, assetFiles);

    expect(result.isComplete).toBe(true);
    expect(result.totalRefsCount).toBe(2);
    expect(result.totalResolvedCount).toBe(1);

    const resolved = result.resolved.get('shared.png')!;
    expect(resolved.refs.length).toBe(2);
  });

  it('Markdownで参照されていない画像は余剰(unused)として分類すること', async () => {
    const md = '![必要](needed.png)';
    const parsed = await parseMarkdown(md);

    const assetFiles = new Map<string, VirtualFile>([
      ['needed.png', createVirtualFile('needed.png')],
      ['unused1.png', createVirtualFile('unused1.png')],
      ['unused2.jpg', createVirtualFile('unused2.jpg')],
    ]);

    const result = reconcileAssets(parsed.imageRefs, assetFiles);

    expect(result.isComplete).toBe(true);
    expect(result.resolved.size).toBe(1);
    expect(result.unused.length).toBe(2);
    expect(result.unused.map((u) => u.relativePath)).toEqual([
      'unused1.png',
      'unused2.jpg',
    ]);
  });
});

describe('cloneAstWithPreviewUrls (ASTプレビュー用URL置換)', () => {
  it('原本ASTを破壊せずにプレビュー用URLに置換したクローンASTを生成すること', async () => {
    const md = '![テスト](images/sample.png?v=1)';
    const parsed = await parseMarkdown(md);

    const previewUrlMap = new Map<string, string>([
      ['images/sample.png', 'blob:http://localhost:3000/preview-uuid-1'],
    ]);

    const previewAst = cloneAstWithPreviewUrls(parsed.ast, previewUrlMap);

    // 原本ASTのURLが保持されていることを確認。
    const originalImageNode = (
      parsed.ast.children[0] as { children: Array<{ url: string }> }
    ).children[0];
    expect(originalImageNode.url).toBe('images/sample.png?v=1');

    // クローンASTのURLが`blob URL` に置換されていることを確認。
    const clonedImageNode = (
      previewAst.children[0] as { children: Array<{ url: string }> }
    ).children[0];
    expect(clonedImageNode.url).toBe(
      'blob:http://localhost:3000/preview-uuid-1',
    );
  });
});

describe('replaceMarkdownImageUrls (Markdown生テキストURL置換)', () => {
  it('Markdown内の画像URLを正しくプレビューURLに置換できること', async () => {
    const md = 'はじめに ![アイコン](assets/icon.png?v=2) おわり';
    const parsed = await parseMarkdown(md);

    const urlMap = new Map<string, string>([
      ['assets/icon.png', 'blob:http://localhost/blob-id'],
    ]);

    const replaced = replaceMarkdownImageUrls(md, parsed.imageRefs, urlMap);

    expect(replaced).toBe(
      'はじめに ![アイコン](blob:http://localhost/blob-id?v=2) おわり',
    );
  });

  it('本文テキストやコードブロック内の同名文字列を誤置換しないこと', async () => {
    const md = `
ファイル名 icon.png の説明文。
\`\`\`bash
cp icon.png backup-icon.png
\`\`\`
実際の画像: ![アイコン](icon.png)
末尾テキスト。
`;
    const parsed = await parseMarkdown(md);

    const urlMap = new Map<string, string>([
      ['icon.png', 'blob:http://localhost/blob-icon'],
    ]);

    const replaced = replaceMarkdownImageUrls(md, parsed.imageRefs, urlMap);

    // 本文テキストの `"icon.png"` が誤置換されていないことを確認。
    expect(replaced).toContain('ファイル名 icon.png の説明文。');
    // コードブロック内の `"cp icon.png backup-icon.png"` が維持されていることを確認。
    expect(replaced).toContain('cp icon.png backup-icon.png');
    // 画像リンク構文のみ置換されていることを確認。
    expect(replaced).toContain(
      '実際の画像: ![アイコン](blob:http://localhost/blob-icon)',
    );
  });

  it('alt にパスと同じ文字列を含む画像で、alt を残して URL を置換する。', async () => {
    const md = [
      '![icon.png](icon.png)',
      '',
      '![icon.png の図](icon.png "icon.png")',
      '',
    ].join('\n');
    const parsed = await parseMarkdown(md);

    const urlMap = new Map<string, string>([
      ['icon.png', '/api/assets/exp-7d/uploads/u/icon.png'],
    ]);

    const replaced = replaceMarkdownImageUrls(md, parsed.imageRefs, urlMap);

    expect(replaced).toBe(
      [
        '![icon.png](/api/assets/exp-7d/uploads/u/icon.png)',
        '',
        '![icon.png の図](/api/assets/exp-7d/uploads/u/icon.png "icon.png")',
        '',
      ].join('\n'),
    );
  });

  it('参照の定義のラベルがパスと同じ場合も、ラベルを残して URL を置換する。', async () => {
    const md = ['![図][icon.png]', '', '[icon.png]: icon.png', ''].join('\n');
    const parsed = await parseMarkdown(md);

    const urlMap = new Map<string, string>([
      ['icon.png', '/api/assets/exp-7d/uploads/u/icon.png'],
    ]);

    const replaced = replaceMarkdownImageUrls(md, parsed.imageRefs, urlMap);

    expect(replaced).toBe(
      [
        '![図][icon.png]',
        '',
        '[icon.png]: /api/assets/exp-7d/uploads/u/icon.png',
        '',
      ].join('\n'),
    );
  });

  /** 置換先の URL。キーは照合のキー (`cleanPath`)。 */
  const assetUrls = new Map<string, string>([
    ['img/a_b.png', '/api/assets/k/a_b.png'],
    ['a&b.png', '/api/assets/k/a_b.png'],
    ['my img.png', '/api/assets/k/my_img.png'],
    ['a.png', '/api/assets/k/a.png'],
    ['first.png', '/api/assets/k/first.png'],
    ['second.png', '/api/assets/k/second.png'],
    ['a(1).png', '/api/assets/k/a_1_.png'],
  ]);

  it.each([
    {
      name: 'エスケープを含むパス',
      source: '![図](img/a\\_b.png)\n',
      expected: '![図](/api/assets/k/a_b.png)\n',
    },
    {
      name: '文字参照を含むパス',
      source: '![図](a&amp;b.png)\n',
      expected: '![図](/api/assets/k/a_b.png)\n',
    },
    {
      name: '山括弧で囲んだ空白を含むパス',
      source: '![図](<my img.png>)\n',
      expected: '![図](/api/assets/k/my_img.png)\n',
    },
    {
      name: '山括弧と title',
      source: "![図](<my img.png> 'タイトル')\n",
      expected: "![図](/api/assets/k/my_img.png 'タイトル')\n",
    },
    {
      name: 'title 付きの画像',
      source: '![図](a.png "a.png の図")\n',
      expected: '![図](/api/assets/k/a.png "a.png の図")\n',
    },
    {
      name: 'エスケープした丸括弧を含むパス',
      source: '![図](a\\(1\\).png)\n',
      expected: '![図](/api/assets/k/a_1_.png)\n',
    },
    {
      name: '対になる丸括弧を含むパス',
      source: '![図](a(1).png)\n',
      expected: '![図](/api/assets/k/a_1_.png)\n',
    },
    {
      name: '参照形式の画像',
      source: '![図][r]\n\n[r]: a.png "図"\n',
      expected: '![図][r]\n\n[r]: /api/assets/k/a.png "図"\n',
    },
    {
      name: '次の行に書いた参照の定義の URL',
      source: '![図][r]\n\n[r]:\n  <my img.png>\n',
      expected: '![図][r]\n\n[r]:\n  /api/assets/k/my_img.png\n',
    },
    {
      name: '同じラベルの定義の重複 (先の定義を置換する)',
      source: '![図][r]\n\n[r]: first.png\n[r]: second.png\n',
      expected: '![図][r]\n\n[r]: /api/assets/k/first.png\n[r]: second.png\n',
    },
    {
      name: 'リンクの中の画像 (リンク先は置換しない)',
      source: '[![a.png](a.png)](a.png)\n',
      expected: '[![a.png](/api/assets/k/a.png)](a.png)\n',
    },
    {
      name: '表の中の画像',
      source: '| 図 |\n| :-- |\n| ![a](a.png) |\n',
      expected: '| 図 |\n| :-- |\n| ![a](/api/assets/k/a.png) |\n',
    },
    {
      name: '表の中で `|` を含むクエリ',
      source: '| 図 |\n| :-- |\n| ![a](a.png?q=1\\|2) |\n',
      expected: '| 図 |\n| :-- |\n| ![a](/api/assets/k/a.png?q=1\\|2) |\n',
    },
    {
      name: '改行が CRLF の参照の定義',
      source: '![図][r]\r\n\r\n[r]:\r\n  a.png "図"\r\n',
      expected: '![図][r]\r\n\r\n[r]:\r\n  /api/assets/k/a.png "図"\r\n',
    },
    {
      name: 'BOM で始まる本文',
      source: '\uFEFF![図](a.png)\n\n![図][r]\n\n[r]: a.png\n',
      expected:
        '\uFEFF![図](/api/assets/k/a.png)\n\n![図][r]\n\n[r]: /api/assets/k/a.png\n',
    },
    {
      name: 'クエリとハッシュの保持',
      source: '![図](a.png?v=1#top)\n',
      expected: '![図](/api/assets/k/a.png?v=1#top)\n',
    },
  ])('$name の URL を置換する。', async ({ source, expected }) => {
    const parsed = await parseMarkdown(source);

    const replaced = replaceMarkdownImageUrls(
      source,
      parsed.imageRefs,
      assetUrls,
    );

    expect(replaced).toBe(expected);
  });

  it('置換先の URL に空白を含む場合は、山括弧で囲んで画像の記法を保つ。', async () => {
    const source = '![図](a.png?q=x%20y)\n';
    const parsed = await parseMarkdown(source);

    const replaced = replaceMarkdownImageUrls(
      source,
      parsed.imageRefs,
      new Map([['a.png', 'blob:http://localhost/id 1']]),
    );

    expect(replaced).toBe('![図](<blob:http://localhost/id 1?q=x%20y>)\n');
    const reparsed = await parseMarkdown(replaced);
    expect(reparsed.imageRefs).toHaveLength(0);
    expect(reparsed.externalImageCount).toBe(1);
  });
});

describe('serializeMarkdownDestination (リンク先の書き出し)', () => {
  it.each([
    '/api/assets/k/a.png',
    'a b.png',
    'a(1).png',
    'a)b.png',
    'a<b>.png',
    'a\\_b.png',
    'a&amp;b.png',
    'a&b.png?x=1&y=2',
    '日本語 ファイル.png',
    'a\tb.png',
    'a|b.png',
  ])('%s を書き出して解析し直すと、元の URL に戻る。', async (url) => {
    const destination = serializeMarkdownDestination(url);
    const sources = [
      `![図](${destination})`,
      `![図][r]\n\n[r]: ${destination}`,
      `| 図 |\n| :-- |\n| ![図](${destination}) |`,
    ];

    for (const source of sources) {
      const parsed = await parseMarkdown(source);
      // 公開済みの画像の配信パスは、照合の対象ではなく `hostedAssetUrls` に入る。
      expect([
        ...parsed.imageRefs.map((ref) => ref.rawUrl),
        ...parsed.hostedAssetUrls,
      ]).toEqual([url]);
    }
  });
});

describe('extractImageReferences (参照の定義の重複)', () => {
  it('同じラベルの定義が複数ある場合は、CommonMark と同じく先の定義で照合する。', async () => {
    const parsed = await parseMarkdown(
      '![図][r]\n\n[r]: first.png\n[r]: second.png\n',
    );

    expect(parsed.imageRefs.map((ref) => ref.cleanPath)).toEqual(['first.png']);
  });
});

describe('reconcileAssets の候補の選択', () => {
  it('同名のファイルが複数ある参照は、選んだ候補で解決し、選ばなかった候補を未参照にする。', async () => {
    const parsed = await parseMarkdown('![グラフ](assets/chart.png)');
    const assetFiles = [
      createVirtualFile('dirA/chart.png'),
      createVirtualFile('dirB/chart.png'),
    ];

    const result = reconcileAssets(parsed.imageRefs, assetFiles, {
      selections: new Map([['assets/chart.png', 'dirB/chart.png']]),
    });

    expect(result.isComplete).toBe(true);
    const resolved = result.resolved.get('assets/chart.png')!;
    expect(resolved.matchType).toBe('selected');
    expect(resolved.relativePath).toBe('dirB/chart.png');
    expect(result.unused.map((asset) => asset.relativePath)).toEqual([
      'dirA/chart.png',
    ]);
  });

  it('モーダルで足したファイル名だけのファイルも候補に加わり、選ぶと解決する。', async () => {
    const parsed = await parseMarkdown('![図](img/x.png)', {
      basePath: 'notes/readme.md',
    });
    const dropped = [
      createVirtualFile('a/x.png'),
      createVirtualFile('b/x.png'),
      createVirtualFile('x.png'),
    ];

    const before = reconcileAssets(parsed.imageRefs, dropped);
    expect(before.missing).toHaveLength(1);
    expect(before.missing[0].reason).toBe('ambiguous_basename');
    expect(before.missing[0].candidatePaths).toEqual([
      'a/x.png',
      'b/x.png',
      'x.png',
    ]);

    const after = reconcileAssets(parsed.imageRefs, dropped, {
      selections: new Map([[before.missing[0].cleanPath, 'x.png']]),
    });
    expect(after.isComplete).toBe(true);
    expect(after.resolved.get('notes/img/x.png')?.relativePath).toBe('x.png');
  });

  it('選択のキーは、参照のパスと同じく NFC に正規化して突き合わせる。', async () => {
    const nfcPath = 'が.png'.normalize('NFC');
    const parsed = await parseMarkdown(`![図](${nfcPath})`);
    const assetFiles = [
      createVirtualFile('a/が.png'),
      createVirtualFile('b/が.png'),
    ];

    const result = reconcileAssets(parsed.imageRefs, assetFiles, {
      selections: new Map([['が.png'.normalize('NFD'), 'a/が.png']]),
    });

    expect(result.isComplete).toBe(true);
    expect(result.resolved.get(nfcPath)?.relativePath).toBe('a/が.png');
  });

  it('パスが一致するファイルがある参照には、選択を使わない。', async () => {
    const parsed = await parseMarkdown('![図](image.png)');
    const assetFiles = [
      createVirtualFile('image.png'),
      createVirtualFile('b/image.png'),
    ];

    const result = reconcileAssets(parsed.imageRefs, assetFiles, {
      selections: new Map([['image.png', 'b/image.png']]),
    });

    const resolved = result.resolved.get('image.png')!;
    expect(resolved.matchType).toBe('exact');
    expect(resolved.relativePath).toBe('image.png');
  });

  it('末尾一致で 1 つに決まる参照には、同名の別のファイルを選んでいても選択を使わない。', async () => {
    const parsed = await parseMarkdown('![図](img/x.png)');
    const result = reconcileAssets(
      parsed.imageRefs,
      [
        createVirtualFile('project/img/x.png'),
        createVirtualFile('other/x.png'),
      ],
      { selections: new Map([['img/x.png', 'other/x.png']]) },
    );

    expect(result.resolved.get('img/x.png')).toMatchObject({
      matchType: 'suffix',
      relativePath: 'project/img/x.png',
    });
  });

  it('ファイル名だけの一致で 1 つに決まる参照には、選択を使わない。', async () => {
    const parsed = await parseMarkdown('![図](img/x.png)');
    const result = reconcileAssets(
      parsed.imageRefs,
      [createVirtualFile('other/x.png')],
      { selections: new Map([['img/x.png', 'other/x.png']]) },
    );

    expect(result.resolved.get('img/x.png')?.matchType).toBe('basename');
  });

  it('選んだファイルが同名の候補に含まれない場合は、選択を無視する。', async () => {
    const parsed = await parseMarkdown('![グラフ](assets/chart.png)');
    const assetFiles = [
      createVirtualFile('dirA/chart.png'),
      createVirtualFile('dirB/chart.png'),
      createVirtualFile('other.png'),
    ];

    const result = reconcileAssets(parsed.imageRefs, assetFiles, {
      selections: new Map([['assets/chart.png', 'other.png']]),
    });

    expect(result.isComplete).toBe(false);
    expect(result.missing[0].reason).toBe('ambiguous_basename');
  });

  it('選んだファイルが一覧に無い場合は、選択を無視して通常の照合を行う。', async () => {
    const parsed = await parseMarkdown('![グラフ](assets/chart.png)');
    const assetFiles = [
      createVirtualFile('dirA/chart.png'),
      createVirtualFile('dirB/chart.png'),
    ];

    const result = reconcileAssets(parsed.imageRefs, assetFiles, {
      selections: new Map([['assets/chart.png', 'dirC/chart.png']]),
    });

    expect(result.isComplete).toBe(false);
    expect(result.missing[0].reason).toBe('ambiguous_basename');
  });
});
