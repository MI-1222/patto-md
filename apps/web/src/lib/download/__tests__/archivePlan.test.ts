import { describe, expect, it } from 'vitest';
import type { VirtualFile } from '../../publish/types';
import { parseMarkdown, reconcileAssets } from '../../markdown';
import {
  planArchive,
  rewriteToRemoteUrls,
  toDownloadBaseName,
  type DownloadAttachment,
} from '../archivePlan';

/** 添付を作る。キーは、署名の発行と同じく、使えない文字を `_` にしたファイル名から決める。 */
function attachment(
  fileName: string,
  id = 'u1',
  mimeType = 'image/png',
): DownloadAttachment {
  const keyName = fileName.replace(/[^\p{L}\p{N}._-]/gu, '_');
  return { fileName, r2Key: `exp-7d/${id}/${keyName}`, mimeType };
}

/** 添付の本文での参照を、`/api/assets/<キー>` の形で書く。 */
function reference(item: DownloadAttachment): string {
  return `![x](/api/assets/${item.r2Key})`;
}

/**
 * 計画した本文と画像を、展開したフォルダとしてもう一度ドロップしたときの結果を求める。
 * ドロップは、フォルダの中の隠しファイル (名前がドットで始まるファイル) を読み込まず、
 * 拡張子が画像の形式でないファイルを未対応として公開を止める。
 */
async function dropAgain(plan: Awaited<ReturnType<typeof planArchive>>) {
  const folder = 'ノート';
  const supported = /\.(png|jpe?g|gif|webp|svg)$/i;
  const dropped: VirtualFile[] = plan.assets.map((asset) => {
    const baseName = asset.path.split('/').pop()!;
    return {
      file: new File([''], baseName),
      relativePath: `${folder}/${asset.path}`,
      isSizeExceeded: false,
      isTypeUnsupported: !supported.test(baseName),
    };
  });
  const visible = dropped.filter(
    (item) => !item.relativePath.split('/').pop()!.startsWith('.'),
  );
  const parsed = await parseMarkdown(plan.markdown, {
    basePath: `${folder}/ノート.md`,
  });
  return {
    reconciled: reconcileAssets(parsed.imageRefs, visible),
    parsed,
    dropped,
    visibleCount: visible.length,
  };
}

describe('planArchive 本文の書き換えと同梱の計画', () => {
  it.each([
    {
      name: 'インラインの画像',
      content: '![a](/api/assets/exp-7d/u1/photo1.webp)\n',
      attachments: [attachment('photo1.webp')],
      markdown: '![a](images/photo1.webp)\n',
      paths: ['images/photo1.webp'],
    },
    {
      name: 'エンコードした URL で参照する日本語のファイル名',
      content: '![a](/api/assets/exp-7d/u1/%E5%86%99%E7%9C%9F.png)\n',
      attachments: [attachment('写真.png')],
      markdown: '![a](images/写真.png)\n',
      paths: ['images/写真.png'],
    },
    {
      name: 'エンコードしない URL で参照する日本語のファイル名',
      content: '![a](/api/assets/exp-7d/u1/写真.png)\n',
      attachments: [attachment('写真.png')],
      markdown: '![a](images/写真.png)\n',
      paths: ['images/写真.png'],
    },
    {
      name: '山括弧と title を含む画像',
      content: '![a](</api/assets/exp-7d/u1/photo1.webp> "t")\n',
      attachments: [attachment('photo1.webp')],
      markdown: '![a](images/photo1.webp "t")\n',
      paths: ['images/photo1.webp'],
    },
    {
      name: 'クエリとハッシュを含む画像は、zip の中のパスに付けない',
      content:
        '![a](/api/assets/exp-7d/u1/photo1.webp?v=1) ![b](/api/assets/exp-7d/u1/photo1.webp#x)\n',
      attachments: [attachment('photo1.webp')],
      markdown: '![a](images/photo1.webp) ![b](images/photo1.webp)\n',
      paths: ['images/photo1.webp'],
    },
    {
      name: '同じ定義を参照する、参照形式の画像',
      content:
        '![a][r] ![b][r]\n\n[r]: /api/assets/exp-7d/u1/photo1.webp "t"\n',
      attachments: [attachment('photo1.webp')],
      markdown: '![a][r] ![b][r]\n\n[r]: images/photo1.webp "t"\n',
      paths: ['images/photo1.webp'],
    },
    {
      name: '同じ画像の複数の参照は、1 つだけ同梱する',
      content:
        '![a](/api/assets/exp-7d/u1/a.png)\n\n![b](/api/assets/exp-7d/u1/a.png)\n',
      attachments: [attachment('a.png')],
      markdown: '![a](images/a.png)\n\n![b](images/a.png)\n',
      paths: ['images/a.png'],
    },
    {
      name: '本文での初出の順に並べ、参照の無い添付は同梱しない',
      content:
        '![b](/api/assets/exp-7d/u1/b.png)\n![a](/api/assets/exp-7d/u1/a.png)\n',
      attachments: [
        attachment('a.png'),
        attachment('b.png'),
        attachment('c.png'),
      ],
      markdown: '![b](images/b.png)\n![a](images/a.png)\n',
      paths: ['images/b.png', 'images/a.png'],
    },
    {
      name: '空白を含むファイル名は、山括弧で書く',
      content: '![a](/api/assets/exp-7d/u1/my_photo.png)\n',
      attachments: [attachment('my photo.png')],
      markdown: '![a](<images/my photo.png>)\n',
      paths: ['images/my photo.png'],
    },
    {
      name: 'ファイル名に使えない文字は、_ にする',
      content: '![a](/api/assets/exp-7d/u1/a_b_.png)\n',
      attachments: [
        {
          fileName: 'a:b?.png',
          r2Key: 'exp-7d/u1/a_b_.png',
          mimeType: 'image/png',
        },
      ],
      markdown: '![a](images/a_b_.png)\n',
      paths: ['images/a_b_.png'],
    },
    {
      name: 'ドットだけのファイル名は、image にし、MIME タイプから拡張子を足す',
      content: '![a](/api/assets/exp-7d/u1/x)\n',
      attachments: [
        { fileName: '..', r2Key: 'exp-7d/u1/x', mimeType: 'image/webp' },
      ],
      markdown: '![a](images/image.webp)\n',
      paths: ['images/image.webp'],
    },
    {
      name: '添付に無いキーの参照は、書き換えない',
      content: '![a](/api/assets/exp-7d/other/a.png)\n',
      attachments: [attachment('a.png')],
      markdown: '![a](/api/assets/exp-7d/other/a.png)\n',
      paths: [],
    },
    {
      name: '外部の画像、コードの中、画像でないリンクは、書き換えない',
      content:
        '![e](https://e.test/a.png) `![a](/api/assets/exp-7d/u1/a.png)` [l](/api/assets/exp-7d/u1/a.png)\n',
      attachments: [attachment('a.png')],
      markdown:
        '![e](https://e.test/a.png) `![a](/api/assets/exp-7d/u1/a.png)` [l](/api/assets/exp-7d/u1/a.png)\n',
      paths: [],
    },
    {
      name: '画像を含まない本文',
      content: '# 題\n\n本文。\n',
      attachments: [attachment('a.png')],
      markdown: '# 題\n\n本文。\n',
      paths: [],
    },
    {
      name: '添付の無い文書',
      content: '![a](/api/assets/exp-7d/u1/a.png)\n',
      attachments: [],
      markdown: '![a](/api/assets/exp-7d/u1/a.png)\n',
      paths: [],
    },
    {
      name: '空の本文',
      content: '',
      attachments: [attachment('a.png')],
      markdown: '',
      paths: [],
    },
    {
      name: 'デコードできないエンコードを含む参照は、書き換えない',
      content: '![a](/api/assets/exp-7d/u1/%E0%A4%A.png)\n',
      attachments: [attachment('a.png')],
      markdown: '![a](/api/assets/exp-7d/u1/%E0%A4%A.png)\n',
      paths: [],
    },
  ])('$name', async ({ content, attachments, markdown, paths }) => {
    const plan = await planArchive(content, attachments);

    expect(plan.markdown).toBe(markdown);
    expect(plan.assets.map((asset) => asset.path)).toEqual(paths);
  });

  it.each([
    {
      name: '同じファイル名の別の画像',
      names: ['a.png', 'a.png'],
      paths: ['images/a.png', 'images/a-2.png'],
    },
    {
      name: '大文字と小文字だけが違うファイル名',
      names: ['A.png', 'a.png'],
      paths: ['images/A.png', 'images/a-2.png'],
    },
    {
      name: 'NFC と NFD だけが違うファイル名',
      names: ['\u30D1.png', '\u30CF\u309A.png'],
      paths: ['images/\u30D1.png', 'images/\u30D1-2.png'],
    },
    {
      name: '拡張子の無いファイル名 (MIME タイプの拡張子を足す)',
      names: ['img', 'img', 'img'],
      paths: ['images/img.png', 'images/img-2.png', 'images/img-3.png'],
    },
    {
      name: '連番が別の画像のファイル名と重なる場合',
      names: ['a.png', 'a-2.png', 'a.png'],
      paths: ['images/a.png', 'images/a-2.png', 'images/a-3.png'],
    },
  ])('$name は、連番を付けて衝突を避ける。', async ({ names, paths }) => {
    const attachments = names.map((fileName, index) => ({
      fileName,
      r2Key: `exp-7d/u${index}/${fileName}`,
      mimeType: 'image/png',
    }));
    const content = attachments
      .map((item) => `![x](/api/assets/${item.r2Key})`)
      .join('\n');

    const plan = await planArchive(content, attachments);

    expect(plan.assets.map((asset) => asset.path)).toEqual(paths);
    expect(plan.markdown).toBe(paths.map((path) => `![x](${path})`).join('\n'));
  });

  it('同梱しない画像の参照は書き換えず、残りの画像の名前を数え直す。', async () => {
    const attachments = [
      { fileName: 'a.png', r2Key: 'exp-7d/u1/a.png', mimeType: 'image/png' },
      { fileName: 'a.png', r2Key: 'exp-7d/u2/a.png', mimeType: 'image/png' },
    ];
    const content =
      '![x](/api/assets/exp-7d/u1/a.png)\n![y](/api/assets/exp-7d/u2/a.png)\n';

    const plan = await planArchive(content, attachments, {
      excludedR2Keys: new Set(['exp-7d/u1/a.png']),
    });

    expect(plan.markdown).toBe(
      '![x](/api/assets/exp-7d/u1/a.png)\n![y](images/a.png)\n',
    );
    expect(plan.assets).toEqual([
      { path: 'images/a.png', r2Key: 'exp-7d/u2/a.png' },
    ]);
  });
});

describe('planArchive 展開したフォルダの再ドロップ', () => {
  it.each([
    {
      name: '空白を含むファイル名',
      attachments: [attachment('my photo.png')],
      paths: ['images/my photo.png'],
    },
    {
      name: '# を含むファイル名',
      attachments: [
        attachment('Screen #2.webp', 'u1', 'image/webp'),
        attachment('Screen.webp', 'u2', 'image/webp'),
      ],
      paths: ['images/Screen #2.webp', 'images/Screen.webp'],
    },
    {
      name: 'パーセントエンコードに見えるファイル名',
      attachments: [attachment('a%20b.png'), attachment('a b.png', 'u2')],
      paths: ['images/a%20b.png', 'images/a b.png'],
    },
    {
      name: '丸括弧と & を含むファイル名',
      attachments: [attachment('a(1)&amp;.png')],
      paths: ['images/a(1)&amp;.png'],
    },
    {
      name: 'NFC と NFD の違うファイル名',
      attachments: [
        { ...attachment('\u30D1.png'), fileName: '\u30CF\u309A.png' },
      ],
      paths: ['images/\u30D1.png'],
    },
  ])(
    '$name でも、すべての画像が照合で解決される。',
    async ({ attachments, paths }) => {
      const plan = await planArchive(
        attachments.map(reference).join('\n\n'),
        attachments,
      );
      const { reconciled, parsed } = await dropAgain(plan);

      expect(plan.assets.map((asset) => asset.path)).toEqual(paths);
      expect(parsed.hostedAssetUrls).toEqual([]);
      expect(reconciled.missing).toEqual([]);
      expect(reconciled.unused).toEqual([]);
      expect(
        parsed.imageRefs.map(
          (ref) => reconciled.resolved.get(ref.cleanPath)?.relativePath,
        ),
      ).toEqual(paths.map((path) => `ノート/${path}`));
      expect(
        Array.from(reconciled.resolved.values()).map(
          (asset) => asset.matchType,
        ),
      ).toEqual(paths.map(() => 'exact'));
    },
  );

  it.each([
    {
      name: '先頭がドットのファイル名',
      fileName: '.shot.png',
      mimeType: 'image/png',
    },
    {
      name: '先頭のドットだけのファイル名',
      fileName: '.png',
      mimeType: 'image/png',
    },
    {
      name: '拡張子の無いファイル名',
      fileName: 'diagram',
      mimeType: 'image/png',
    },
    { name: '拡張子の無い svg', fileName: 'icon', mimeType: 'image/svg+xml' },
    {
      name: '画像でない拡張子のファイル名',
      fileName: 'photo.bin',
      mimeType: 'image/jpeg',
    },
    { name: '大文字の拡張子', fileName: 'PHOTO.JPG', mimeType: 'image/jpeg' },
  ])(
    '$name でも、隠しファイルや未対応の形式にならず、読み込まれる。',
    async ({ fileName, mimeType }) => {
      const item = attachment(fileName, 'u1', mimeType);
      const plan = await planArchive(reference(item), [item]);
      const { reconciled, dropped, visibleCount } = await dropAgain(plan);

      expect(visibleCount).toBe(1);
      expect(dropped.every((file) => !file.isTypeUnsupported)).toBe(true);
      expect(reconciled.isComplete).toBe(true);
    },
  );

  it('拡張子の無いファイル名には、MIME タイプの拡張子を足す。', async () => {
    const items = [
      attachment('a', 'u1', 'image/png'),
      attachment('b', 'u2', 'image/jpeg'),
      attachment('c', 'u3', 'image/gif'),
      attachment('d', 'u4', 'image/webp'),
      attachment('e', 'u5', 'image/svg+xml'),
    ];

    const plan = await planArchive(items.map(reference).join('\n'), items);

    expect(plan.assets.map((asset) => asset.path)).toEqual([
      'images/a.png',
      'images/b.jpg',
      'images/c.gif',
      'images/d.webp',
      'images/e.svg',
    ]);
  });

  it('拡張子の無いファイル名で、画像でない MIME タイプの場合は、拡張子を足さない。', async () => {
    const items = [
      attachment('a', 'u1', 'image/bmp'),
      attachment('b', 'u2', 'constructor'),
    ];

    const plan = await planArchive(items.map(reference).join('\n'), items);

    expect(plan.assets.map((asset) => asset.path)).toEqual([
      'images/a',
      'images/b',
    ]);
  });

  it('本文が NFC で、添付のキーが NFD の場合も、同じ画像として引く。', async () => {
    const item = {
      fileName: '\u30CF\u309A.png',
      r2Key: 'exp-7d/u1/\u30CF\u309A.png',
      mimeType: 'image/png',
    };

    const plan = await planArchive(
      '![x](/api/assets/exp-7d/u1/%E3%83%91.png)\n',
      [item],
    );

    expect(plan.assets).toHaveLength(1);
    expect(plan.markdown).toBe('![x](images/\u30D1.png)\n');
  });

  it('Windows の予約名のファイル名には、先頭に _ を付ける。', async () => {
    const items = [
      attachment('CON.png', 'u1'),
      attachment('nul', 'u2'),
      attachment('Com1.webp', 'u3', 'image/webp'),
      attachment('console.png', 'u4'),
      attachment('LPT0.png', 'u5'),
    ];

    const plan = await planArchive(items.map(reference).join('\n'), items);

    expect(plan.assets.map((asset) => asset.path)).toEqual([
      'images/_CON.png',
      'images/_nul.png',
      'images/_Com1.webp',
      'images/console.png',
      'images/_LPT0.png',
    ]);
  });

  it.each([
    {
      name: '日本語の長いファイル名',
      fileName: `${'あ'.repeat(100)}.png`,
      expected: `${'あ'.repeat(63)}.png`,
    },
    {
      name: 'サロゲートペアの長いファイル名',
      fileName: `${'😀'.repeat(100)}.webp`,
      expected: `${'😀'.repeat(47)}.webp`,
    },
  ])(
    '$name は、拡張子を残し、コードポイントの途中では切らずに、200 バイト以内にする。',
    async ({ fileName, expected }) => {
      const item = attachment(fileName, 'u1', 'image/webp');

      const plan = await planArchive(reference(item), [item]);

      expect(plan.assets[0].path).toBe(`images/${expected}`);
    },
  );

  it('長いファイル名が衝突して連番を付けても、200 バイト以内にする。', async () => {
    const items = [
      attachment(`${'あ'.repeat(100)}.png`, 'u1'),
      attachment(`${'あ'.repeat(100)}.png`, 'u2'),
    ];

    const plan = await planArchive(items.map(reference).join('\n'), items);

    const names = plan.assets.map((asset) => asset.path.split('/').pop()!);
    expect(names[1]).toBe(`${'あ'.repeat(63)}-2.png`);
    for (const name of names) {
      expect(new TextEncoder().encode(name).length).toBeLessThanOrEqual(200);
    }
  });

  it('バッククォートを含むファイル名は、_ にする。', async () => {
    const item = {
      fileName: 'a`b.png',
      r2Key: 'exp-7d/u1/a_b.png',
      mimeType: 'image/png',
    };
    const content = `\`未閉じ ${reference(item)}\n`;

    const plan = await planArchive(content, [item]);
    const parsed = await parseMarkdown(plan.markdown);

    expect(plan.assets[0].path).toBe('images/a_b.png');
    expect(parsed.imageRefs.map((ref) => ref.cleanPath)).toEqual([
      'images/a_b.png',
    ]);
  });

  it.each([
    { name: '同じパス', local: 'images/a.png' },
    { name: '大文字小文字だけが違うパス', local: 'images/A.PNG' },
    { name: 'ファイル名だけが同じ別のフォルダ', local: 'photos/a.png' },
    { name: 'フォルダを含まないファイル名', local: 'a.png' },
    { name: './ で始まるパス', local: './a.png' },
  ])(
    '本文に残っているローカルの画像 ($name) と、パスもファイル名も重ならないように、連番を付ける。',
    async ({ local }) => {
      const item = attachment('a.png');
      const content = `![ローカル](${local})\n\n${reference(item)}\n`;

      const plan = await planArchive(content, [item]);
      const { reconciled } = await dropAgain(plan);

      expect(plan.assets.map((asset) => asset.path)).toEqual([
        'images/a-2.png',
      ]);
      expect(plan.markdown).toBe(
        `![ローカル](${local})\n\n![x](images/a-2.png)\n`,
      );
      // 未解決のローカルの画像は、同梱した別の画像に解決されず、未解決のまま残る。
      expect(reconciled.resolved.size).toBe(1);
      expect(reconciled.missing).toHaveLength(1);
    },
  );

  it('本文に残っているローカルの画像のファイル名が NFD でも、同じ名前の NFC の添付と重ならないように、連番を付ける。', async () => {
    const item = attachment('\u30D1.png');
    const content = `![ローカル](photos/\u30CF\u309A.png)\n\n${reference(item)}\n`;

    const plan = await planArchive(content, [item]);

    expect(plan.assets.map((asset) => asset.path)).toEqual([
      'images/\u30D1-2.png',
    ]);
  });

  it('切り詰めた末尾が空白になるファイル名は、空白を除く。', async () => {
    const item = attachment(`${'a'.repeat(189)} b.png`);

    const plan = await planArchive(reference(item), [item]);

    expect(plan.assets[0].path).toBe(`images/${'a'.repeat(189)}.png`);
  });

  it('$ を含むファイル名は、_ にする。', async () => {
    const item = {
      fileName: 'a$b.png',
      r2Key: 'exp-7d/u1/a_b.png',
      mimeType: 'image/png',
    };

    const plan = await planArchive(reference(item), [item]);

    expect(plan.assets[0].path).toBe('images/a_b.png');
  });

  it('リストの項目の中のインデントしたコードブロックの画像は、同梱しない。', async () => {
    const item = attachment('a.png');
    const content = `- 項目\n\n      ${reference(item)}\n`;

    const plan = await planArchive(content, [item]);

    expect(plan.assets).toEqual([]);
    expect(plan.markdown).toBe(content);
  });

  it('title が複数行の参照の定義の画像も、書き換えて同梱する。', async () => {
    const item = attachment('a.png');
    const content = `![x][r]\n\n[r]: /api/assets/${item.r2Key} "1行目\n2行目"\n`;

    const plan = await planArchive(content, [item]);

    expect(plan.assets.map((asset) => asset.path)).toEqual(['images/a.png']);
    expect(plan.markdown).toBe('![x][r]\n\n[r]: images/a.png "1行目\n2行目"\n');
  });
});

describe('rewriteToRemoteUrls 画像の参照の絶対 URL への書き換え', () => {
  const base = 'https://api.example.test';

  it.each([
    {
      name: 'インラインの画像',
      content: '![a](/api/assets/exp-7d/u1/photo1.webp)\n',
      expected: `![a](${base}/api/assets/exp-7d/u1/photo1.webp)\n`,
    },
    {
      name: '山括弧と title を含む画像',
      content: '![a](</api/assets/exp-7d/u1/photo1.webp> "t")\n',
      expected: `![a](${base}/api/assets/exp-7d/u1/photo1.webp "t")\n`,
    },
    {
      name: '参照形式の画像',
      content: '![a][r] ![b][r]\n\n[r]: /api/assets/exp-7d/u1/a.png\n',
      expected: `![a][r] ![b][r]\n\n[r]: ${base}/api/assets/exp-7d/u1/a.png\n`,
    },
    {
      name: 'エンコードした URL とクエリ',
      content: '![a](/api/assets/exp-7d/u1/%E5%86%99.png?v=1)\n',
      expected: `![a](${base}/api/assets/exp-7d/u1/%E5%86%99.png?v=1)\n`,
    },
    {
      name: '空白を含む URL は、山括弧で書く',
      content: '![a](</api/assets/exp-7d/u1/my photo.png>)\n',
      expected: `![a](<${base}/api/assets/exp-7d/u1/my photo.png>)\n`,
    },
    {
      name: 'コードの中、画像でないリンク、外部の画像は、書き換えない',
      content:
        '`![a](/api/assets/k/a.png)` [l](/api/assets/k/a.png) ![e](https://e.test/a.png)\n',
      expected:
        '`![a](/api/assets/k/a.png)` [l](/api/assets/k/a.png) ![e](https://e.test/a.png)\n',
    },
    {
      name: 'ローカルの画像の参照は、書き換えない',
      content: '![a](img/a.png)\n',
      expected: '![a](img/a.png)\n',
    },
    { name: '空の本文', content: '', expected: '' },
  ])('$name', async ({ content, expected }) => {
    expect(await rewriteToRemoteUrls(content, base)).toBe(expected);
  });

  it('オリジンの末尾のスラッシュは、重ねずに除く。', async () => {
    expect(
      await rewriteToRemoteUrls('![a](/api/assets/k/a.png)', `${base}/`),
    ).toBe(`![a](${base}/api/assets/k/a.png)`);
  });
});

describe('toDownloadBaseName タイトルのファイル名への変換', () => {
  it.each([
    { name: '通常のタイトル', title: 'ノート', expected: 'ノート' },
    {
      name: 'ファイル名に使えない文字',
      title: 'a/b\\c:d*e?f"g<h>i|j',
      expected: 'a_b_c_d_e_f_g_h_i_j',
    },
    { name: '末尾の .md', title: 'doc.md', expected: 'doc' },
    { name: '前後の空白とドット', title: ' . doc . ', expected: 'doc' },
    { name: '空のタイトル', title: '', expected: 'document' },
    { name: '空白だけのタイトル', title: '   ', expected: 'document' },
    { name: 'ドットだけのタイトル', title: '...', expected: 'document' },
    { name: '制御文字', title: 'a\u0000b\nc', expected: 'a_b_c' },
    {
      name: '末尾の .md の後ろの空白とドット',
      title: 'notes.md .',
      expected: 'notes',
    },
    { name: '末尾の .md が重なる', title: 'notes.md.md', expected: 'notes' },
    { name: 'Windows の予約名', title: 'CON', expected: '_CON' },
    {
      name: 'Windows の予約名に .md を付けたもの',
      title: 'nul.md',
      expected: '_nul',
    },
    { name: '予約名で始まるだけの名前', title: 'console', expected: 'console' },
    {
      name: '切り詰めた後に予約名になる名前',
      title: `CON${' '.repeat(150)}x`,
      expected: '_CON',
    },
  ])('$name', ({ title, expected }) => {
    expect(toDownloadBaseName(title)).toBe(expected);
  });

  it.each([
    { name: '日本語', title: 'あ'.repeat(100), expected: 'あ'.repeat(50) },
    {
      name: 'サロゲートペア',
      title: '😀'.repeat(100),
      expected: '😀'.repeat(37),
    },
    {
      name: '切り詰めた末尾が空白',
      title: `${'a'.repeat(149)} b`,
      expected: 'a'.repeat(149),
    },
    {
      name: '切り詰めた末尾がドット',
      title: `${'a'.repeat(149)}.b`,
      expected: 'a'.repeat(149),
    },
    {
      name: '切り詰めた末尾が .md',
      title: `${'a'.repeat(147)}.mdzz`,
      expected: 'a'.repeat(147),
    },
  ])(
    '長いタイトル ($name) は、UTF-8 で 150 バイト以内に切り詰める。',
    ({ title, expected }) => {
      const name = toDownloadBaseName(title);

      expect(name).toBe(expected);
      expect(new TextEncoder().encode(name).length).toBeLessThanOrEqual(150);
    },
  );
});
