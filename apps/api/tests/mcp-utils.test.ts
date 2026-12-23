import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  decodeBase64Image,
  formatImageWarnings,
  isAssetReferenced,
  processAndUploadMcpImages,
  replaceMarkdownAssetPaths,
  resolveMcpImageMimeType,
  resolvePublicUrl,
  rollbackUploadedR2Objects,
} from '../src/lib/mcp/mcp.ts';
import { isValidR2Key } from '../src/lib/storage/r2.ts';
import {
  IMAGE_NOTATION_ASSET_URLS,
  IMAGE_NOTATION_CASES,
} from '@patto-md/shared/markdown/testing';

describe('MCP Base64 デコード (`decodeBase64Image`)', () => {
  test('通常の Base64 文字列を正常にバイト列へデコードできること。', () => {
    const raw = 'Hello patto-md MCP!';
    const base64 = Buffer.from(raw, 'utf-8').toString('base64');
    const decoded = decodeBase64Image(base64);

    assert.strictEqual(Buffer.from(decoded).toString('utf-8'), raw);
  });

  test('Data URL プレフィックス付きの文字列からバイナリを取得できること。', () => {
    const raw = 'Binary Data';
    const base64 = `data:image/png;base64,${Buffer.from(raw, 'utf-8').toString('base64')}`;
    const decoded = decodeBase64Image(base64);

    assert.strictEqual(Buffer.from(decoded).toString('utf-8'), raw);
  });

  test('改行や空白文字を含む Base64 文字列を正常にデコードできること。', () => {
    const raw = 'Binary Data With Whitespace And Newlines';
    const base64 = Buffer.from(raw, 'utf-8').toString('base64');
    const chunkedBase64 = `  ${base64.slice(0, 10)}\r\n ${base64.slice(10, 20)}\n\t ${base64.slice(20)} \n `;
    const decoded = decodeBase64Image(chunkedBase64);

    assert.strictEqual(Buffer.from(decoded).toString('utf-8'), raw);
  });
});

describe('MCP Markdown アセットパス置換 (`replaceMarkdownAssetPaths`)', () => {
  /** 事例表の置換先の URL から、画像の対応を作る。 */
  const caseMappings = Array.from(IMAGE_NOTATION_ASSET_URLS, ([path, url]) => ({
    originalPath: path,
    r2Key: url.slice('/api/assets/'.length),
  }));

  for (const { name, source, replaced } of IMAGE_NOTATION_CASES) {
    test(`${name} の画像の URL を、事例表のとおりに置換する。`, () => {
      assert.strictEqual(
        replaceMarkdownAssetPaths(source, caseMappings).content,
        replaced,
      );
    });
  }

  test('path の ./ の有無によらず、本文の画像の参照と突き合わせる。', () => {
    const result = replaceMarkdownAssetPaths(
      '![構成図](images/arch.png)\n\n![サブ](./sub.png)\n',
      [
        {
          originalPath: './images/arch.png',
          r2Key: 'exp-7d/uploads/u1/arch.png',
        },
        { originalPath: 'sub.png', r2Key: 'exp-7d/uploads/u2/sub.png' },
      ],
    );

    assert.strictEqual(
      result.content,
      '![構成図](/api/assets/exp-7d/uploads/u1/arch.png)\n\n![サブ](/api/assets/exp-7d/uploads/u2/sub.png)\n',
    );
    assert.deepStrictEqual(result.unreferencedPaths, []);
    assert.deepStrictEqual(result.missingPaths, []);
  });

  test('画像の記法の外 (リンク、本文の括弧と引用符、HTML の <img>) は置換しない。', () => {
    const source =
      '[元画像](a.png) と (a.png) と "a.png"\n\n<img src="a.png">\n\n`![a](a.png)`\n';

    const result = replaceMarkdownAssetPaths(source, [
      { originalPath: 'a.png', r2Key: 'exp-7d/uploads/u/a.png' },
    ]);

    assert.strictEqual(result.content, source);
    assert.deepStrictEqual(result.unreferencedPaths, ['a.png']);
  });

  test('ファイル名の無い path (./) は、本文の括弧や引用符を置換しない。', () => {
    const source = '() と "" と ![a](a.png)\n';

    const result = replaceMarkdownAssetPaths(source, [
      { originalPath: './', r2Key: 'exp-7d/uploads/u/image.png' },
    ]);

    assert.strictEqual(result.content, source);
    assert.deepStrictEqual(result.unreferencedPaths, ['./']);
    assert.deepStrictEqual(result.missingPaths, ['a.png']);
  });

  test('本文から参照されない画像と、本文が参照するが渡されていない画像を返す。', () => {
    const result = replaceMarkdownAssetPaths(
      '![a](a.png) ![b][r] ![c](c.png) ![外部](https://example.com/x.png) ![公開済み](/api/assets/k/y.png)\n\n[r]: img/b.png\n',
      [
        { originalPath: 'a.png', r2Key: 'k/a.png' },
        { originalPath: './a.png', r2Key: 'k/a2.png' },
        { originalPath: 'unused.png', r2Key: 'k/unused.png' },
      ],
    );

    assert.strictEqual(
      result.content,
      '![a](/api/assets/k/a.png) ![b][r] ![c](c.png) ![外部](https://example.com/x.png) ![公開済み](/api/assets/k/y.png)\n\n[r]: img/b.png\n',
    );
    assert.deepStrictEqual(result.unreferencedPaths, ['unused.png']);
    assert.deepStrictEqual(result.duplicatePaths, ['./a.png']);
    assert.deepStrictEqual(result.missingPaths, ['img/b.png', 'c.png']);
  });

  test('渡されていない画像は、NFC と NFD の違いを除いて 1 回だけ返す。', () => {
    const nfc = 'が.png';
    const nfd = nfc.normalize('NFD');

    const result = replaceMarkdownAssetPaths(`![a](${nfc}) ![b](${nfd})\n`, []);

    assert.deepStrictEqual(result.missingPaths, [nfc]);
  });
});

describe('MCP 画像の警告 (`formatImageWarnings`)', () => {
  test('参照されない画像、重複した画像、渡されていない画像を、それぞれ 1 行で示す。', () => {
    assert.deepStrictEqual(
      formatImageWarnings({
        unreferencedPaths: ['x.png', 'y.png'],
        duplicatePaths: ['./z.png'],
        missingPaths: ['img/b.png'],
      }),
      [
        '',
        '警告:',
        '- 次の画像は本文の画像の記法 (![説明](パス)) から参照されていません。添付として保存しましたが、本文には表示されません。HTML の <img> は置換しないため、画像の記法で書き、path を本文のパスと同じにしてください: x.png, y.png',
        '- 次の画像は、先に渡した画像と同じパスのため使いませんでした。添付として保存しましたが、本文には表示されません: ./z.png',
        '- 本文が参照する次の画像は、images で渡されていません。本文には表示されません: img/b.png',
      ],
    );
  });

  test('パスが 20 件を超える場合は、先頭の 20 件と残りの件数を示す。', () => {
    const paths = Array.from({ length: 25 }, (_, index) => `p${index}.png`);

    const lines = formatImageWarnings({
      unreferencedPaths: [],
      duplicatePaths: [],
      missingPaths: paths,
    });

    assert.strictEqual(
      lines[2],
      `- 本文が参照する次の画像は、images で渡されていません。本文には表示されません: ${paths.slice(0, 20).join(', ')}、ほか 5 件`,
    );
  });

  test('パスがちょうど 20 件の場合は残りの件数を示さず、21 件の場合は 1 件と示す。', () => {
    const paths = Array.from({ length: 21 }, (_, index) => `p${index}.png`);
    const format = (missingPaths: string[]) =>
      formatImageWarnings({
        unreferencedPaths: [],
        duplicatePaths: [],
        missingPaths,
      })[2];
    const prefix =
      '- 本文が参照する次の画像は、images で渡されていません。本文には表示されません: ';

    assert.strictEqual(
      format(paths.slice(0, 20)),
      `${prefix}${paths.slice(0, 20).join(', ')}`,
    );
    assert.strictEqual(
      format(paths),
      `${prefix}${paths.slice(0, 20).join(', ')}、ほか 1 件`,
    );
  });

  test('警告が無い場合は、行を足さない。', () => {
    assert.deepStrictEqual(
      formatImageWarnings({
        unreferencedPaths: [],
        duplicatePaths: [],
        missingPaths: [],
      }),
      [],
    );
  });
});

describe('MCP 公開 URL 解決 (`resolvePublicUrl`)', () => {
  test('環境変数 `FRONTEND_ORIGIN` が設定されている場合は優先して使用すること。', () => {
    const url = resolvePublicUrl(
      'https://api.example.com/api/mcp',
      'https://patto.example.com',
      'abc123xyz789',
    );
    assert.strictEqual(url, 'https://patto.example.com/p/abc123xyz789');
  });

  test('`FRONTEND_ORIGIN` の末尾スラッシュを正規化して除去すること。', () => {
    const url = resolvePublicUrl(
      'https://api.example.com/api/mcp',
      'https://patto.example.com///',
      'abc123xyz789',
    );
    assert.strictEqual(url, 'https://patto.example.com/p/abc123xyz789');
  });

  test('`FRONTEND_ORIGIN` 未指定時は API の `workers.dev` ホストから Web の URL を導出すること。', () => {
    const url = resolvePublicUrl(
      'https://patto-md-api.example-user.workers.dev/api/mcp',
      '',
      'abc123xyz789',
    );
    assert.strictEqual(
      url,
      'https://patto-md-web.example-user.workers.dev/p/abc123xyz789',
    );
  });
});

describe('MCP 画像 MIME タイプ解決 (`resolveMcpImageMimeType`)', () => {
  test('明示的な許可 MIME タイプが渡された場合はそれが最優先で採用されること。', () => {
    const mime = resolveMcpImageMimeType(
      'test.jpg',
      'data:image/webp;base64,...',
      'image/png',
    );
    assert.strictEqual(mime, 'image/png');
  });

  test('明示的 MIME タイプが未指定で Data URL がある場合は Data URL から抽出されること。', () => {
    const mime = resolveMcpImageMimeType(
      'test.unknown',
      'data:image/webp;base64,UklGRk...',
    );
    assert.strictEqual(mime, 'image/webp');
  });

  test('Data URL プレフィックスが無い場合はファイル名拡張子から解決されること。', () => {
    assert.strictEqual(
      resolveMcpImageMimeType('photo.jpeg', 'aGVsbG8='),
      'image/jpeg',
    );
    assert.strictEqual(
      resolveMcpImageMimeType('diagram.svg', 'aGVsbG8='),
      'image/svg+xml',
    );
  });

  test('対象外拡張子かつ Data URL なしの場合は null を返却すること。', () => {
    assert.strictEqual(
      resolveMcpImageMimeType('document.pdf', 'aGVsbG8='),
      null,
    );
    assert.strictEqual(resolveMcpImageMimeType('script.exe', 'aGVsbG8='), null);
  });
});

describe('MCP 画像順次保存・メモリ解放 (`processAndUploadMcpImages`)', () => {
  function createTestMockBucket() {
    const store = new Map<string, { body: Uint8Array; contentType?: string }>();
    const deletedKeys: string[] = [];

    return {
      store,
      deletedKeys,
      async put(
        key: string,
        value: Uint8Array,
        options?: { httpMetadata?: { contentType?: string } },
      ) {
        store.set(key, {
          body: value,
          contentType: options?.httpMetadata?.contentType,
        });
        return { key };
      },
      async delete(key: string) {
        store.delete(key);
        deletedKeys.push(key);
      },
    };
  }

  test('連続するドットを含む名前でも、検証を通るキーで保存。', async () => {
    const mockBucket = createTestMockBucket();

    const result = await processAndUploadMcpImages(
      mockBucket as unknown as R2Bucket,
      [{ path: 'img/a..b.png', base64Data: 'iVBORw0KGgo=' }],
      'exp-7d/',
    );

    assert.strictEqual(result.success, true);
    const [storedKey] = mockBucket.store.keys();
    assert.strictEqual(isValidR2Key(storedKey), true, storedKey);
  });

  test('非 ASCII の文字を含む名前を残し、検証を通るキーで保存。', async () => {
    const mockBucket = createTestMockBucket();

    const result = await processAndUploadMcpImages(
      mockBucket as unknown as R2Bucket,
      [{ path: 'img/図 1.png', base64Data: 'iVBORw0KGgo=' }],
      'exp-7d/',
    );

    assert.strictEqual(result.success, true);
    const [storedKey] = mockBucket.store.keys();
    assert.match(storedKey, /\/図_1\.png$/);
    assert.strictEqual(isValidR2Key(storedKey), true, storedKey);
  });

  test('ドットだけの名前は、代替の名前で保存。', async () => {
    const mockBucket = createTestMockBucket();

    const result = await processAndUploadMcpImages(
      mockBucket as unknown as R2Bucket,
      [{ path: '..', base64Data: 'iVBORw0KGgo=' }],
      'exp-7d/',
    );

    assert.strictEqual(result.success, true);
    const [storedKey] = mockBucket.store.keys();
    assert.match(storedKey, /\/file$/);
    assert.strictEqual(isValidR2Key(storedKey), true, storedKey);
  });

  test('複数画像を順次保存し、Base64文字列の早期解放とメタデータ構築が行われること。', async () => {
    const mockBucket = createTestMockBucket();
    const rawImage1 = 'First Image Binary';
    const rawImage2 = 'Second Image Binary';

    const images = [
      {
        path: './img/first.png',
        base64Data: Buffer.from(rawImage1, 'utf-8').toString('base64'),
        mimeType: 'image/png',
      },
      {
        path: 'second.webp',
        base64Data: Buffer.from(rawImage2, 'utf-8').toString('base64'),
        mimeType: 'image/webp',
      },
    ];

    const result = await processAndUploadMcpImages(
      mockBucket as unknown as R2Bucket,
      images,
      'exp-7d/',
    );

    assert.strictEqual(result.success, true);
    if (!result.success) return;

    assert.strictEqual(result.data.pathMappings.length, 2);
    assert.strictEqual(result.data.attachmentRecords.length, 2);
    assert.strictEqual(result.data.uploadedR2Keys.length, 2);
    assert.strictEqual(mockBucket.store.size, 2);

    // 各アイテムの base64Data が空文字化され、メモリ解放が促進されていること
    assert.strictEqual(images[0].base64Data, '');
    assert.strictEqual(images[1].base64Data, '');

    // R2 オブジェクトキーの形式とメタデータの整合性を検証
    const record1 = result.data.attachmentRecords[0];
    assert.strictEqual(record1.fileName, 'first.png');
    assert.strictEqual(record1.mimeType, 'image/png');
    assert.strictEqual(record1.fileSize, Buffer.byteLength(rawImage1));
    assert.strictEqual(record1.r2Key.startsWith('exp-7d/uploads/'), true);
  });

  test('画像サイズ上限超過時に先行アップロード分がロールバック(削除)されること。', async () => {
    const mockBucket = createTestMockBucket();
    const validRaw = 'Valid Small Image';
    const oversizedRaw = 'Oversized Large Image Data';

    const images = [
      {
        path: 'valid.png',
        base64Data: Buffer.from(validRaw, 'utf-8').toString('base64'),
        mimeType: 'image/png',
      },
      {
        path: 'oversized.png',
        base64Data: Buffer.from(oversizedRaw, 'utf-8').toString('base64'),
        mimeType: 'image/png',
      },
    ];

    // 単一ファイルサイズ上限を 20 バイトに設定してテスト
    const result = await processAndUploadMcpImages(
      mockBucket as unknown as R2Bucket,
      images,
      'exp-7d/',
      20,
    );

    assert.strictEqual(result.success, false);
    if (result.success) return;

    assert.strictEqual(
      result.error,
      '画像「oversized.png」のデコード後サイズが上限を超過しています。',
    );
    // 先行して保存された valid.png が削除(ロールバック)されていること
    assert.strictEqual(mockBucket.store.size, 0);
    assert.strictEqual(mockBucket.deletedKeys.length, 1);
  });
});

describe('MCP R2 ロールバック削除 (`rollbackUploadedR2Objects`)', () => {
  test('指定したキーの R2 オブジェクトがすべて削除されること。', async () => {
    const deleted: string[] = [];
    const mockBucket = {
      async delete(key: string) {
        deleted.push(key);
      },
    };

    await rollbackUploadedR2Objects(mockBucket as unknown as R2Bucket, [
      'key1',
      'key2',
      'key3',
    ]);

    assert.deepStrictEqual(deleted, ['key1', 'key2', 'key3']);
  });

  test('キー配列が空またはバケットが不正な場合でも安全に終了すること。', async () => {
    await rollbackUploadedR2Objects({} as unknown as R2Bucket, []);
    await rollbackUploadedR2Objects(null as unknown as R2Bucket, ['key1']);
  });
});

describe('添付の参照の判定 (`isAssetReferenced`)', () => {
  const cases: Array<{
    name: string;
    key: string;
    markdown: string;
    expected: boolean;
  }> = [
    {
      name: 'キーそのままで参照',
      key: 'exp-7d/uploads/u/a.png',
      markdown: '![](/api/assets/exp-7d/uploads/u/a.png)',
      expected: true,
    },
    {
      name: '空白を含むキーを、エンコードした URL で参照',
      key: 'exp-7d/uploads/u/a b.png',
      markdown: '![](/api/assets/exp-7d/uploads/u/a%20b.png)',
      expected: true,
    },
    {
      name: '非 ASCII のキーを、エンコードした URL で参照',
      key: 'exp-7d/uploads/u/図.png',
      markdown: '![](/api/assets/exp-7d/uploads/u/%E5%9B%B3.png)',
      expected: true,
    },
    {
      name: '非 ASCII のキーを、そのままの URL で参照',
      key: 'exp-7d/uploads/u/図.png',
      markdown: '![](/api/assets/exp-7d/uploads/u/図.png)',
      expected: true,
    },
    {
      name: '別のキーだけを参照',
      key: 'exp-7d/uploads/u/図.png',
      markdown: '![](/api/assets/exp-7d/uploads/u/%E5%9B%B3b.png)',
      expected: false,
    },
    {
      name: '本文に参照が無い',
      key: 'exp-7d/uploads/u/a.png',
      markdown: '本文のみ',
      expected: false,
    },
  ];

  for (const { name, key, markdown, expected } of cases) {
    test(`${name}は ${expected} を返す。`, () => {
      assert.equal(isAssetReferenced(markdown, key), expected);
    });
  }
});
