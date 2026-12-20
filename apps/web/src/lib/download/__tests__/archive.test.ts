import { strFromU8, unzipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseMarkdown, reconcileAssets } from '../../markdown';
import type { VirtualFile } from '../../../components/dropzone/types';
import {
  collectDocumentEntries,
  createDocumentArchive,
  createMarkdownDownload,
  describeAssetFailure,
  fetchAssetBytes,
  hasArchivableAssets,
  type AssetFetcher,
} from '../archive';

const API = 'https://api.example.test';

/** 画像の中身。キーごとに違うバイト列にする。 */
function bytesOf(r2Key: string): Uint8Array {
  return new TextEncoder().encode(`bytes:${r2Key}`);
}

/** 常に成功する、画像の取得関数。 */
const okFetcher: AssetFetcher = async (r2Key) => bytesOf(r2Key);

const attachments = [
  { fileName: 'a.png', r2Key: 'exp-7d/u1/a.png', mimeType: 'image/png' },
  { fileName: 'b.png', r2Key: 'exp-7d/u2/b.png', mimeType: 'image/png' },
];
const content =
  '# 題\n\n![a](/api/assets/exp-7d/u1/a.png)\n\n![b](/api/assets/exp-7d/u2/b.png)\n';

/** Blob を zip として展開する。 */
async function unzip(blob: Blob): Promise<Record<string, Uint8Array>> {
  return unzipSync(new Uint8Array(await blob.arrayBuffer()));
}

describe('createDocumentArchive 画像を同梱した zip の作成', () => {
  it('本文と画像を zip に入れ、本文の画像の参照を相対パスにする。', async () => {
    const result = await createDocumentArchive({
      title: 'ノート',
      content,
      attachments,
      apiBaseUrl: API,
      fetchAsset: okFetcher,
    });

    expect(result.fileName).toBe('ノート.zip');
    expect(result.blob.type).toBe('application/zip');
    expect(result.includedAssetCount).toBe(2);
    expect(result.failedAssetCount).toBe(0);

    const files = await unzip(result.blob);
    expect(Object.keys(files).sort()).toEqual([
      'images/a.png',
      'images/b.png',
      'ノート.md',
    ]);
    expect(strFromU8(files['ノート.md'])).toBe(
      '# 題\n\n![a](images/a.png)\n\n![b](images/b.png)\n',
    );
    expect(strFromU8(files['images/a.png'])).toBe('bytes:exp-7d/u1/a.png');
    expect(strFromU8(files['images/b.png'])).toBe('bytes:exp-7d/u2/b.png');
  });

  it('展開したフォルダをもう一度ドロップすると、すべての画像が解決される。', async () => {
    const result = await createDocumentArchive({
      title: 'ノート',
      content,
      attachments,
      apiBaseUrl: API,
      fetchAsset: okFetcher,
    });
    const files = await unzip(result.blob);

    // zip の展開で作られるフォルダ名は、zip のファイル名から拡張子を除いた名前になる。
    const folder = 'ノート';
    const dropped: VirtualFile[] = Object.entries(files).map(
      ([path, data]) => ({
        file: new File([data as BlobPart], path.split('/').pop()!),
        relativePath: `${folder}/${path}`,
        isSizeExceeded: false,
        isTypeUnsupported: false,
      }),
    );
    const markdownFile = dropped.find((item) =>
      item.relativePath.endsWith('.md'),
    )!;
    const assetFiles = dropped.filter((item) => item !== markdownFile);

    const parsed = await parseMarkdown(strFromU8(files['ノート.md']), {
      basePath: markdownFile.relativePath,
    });
    const reconciled = reconcileAssets(parsed.imageRefs, assetFiles);

    expect(parsed.hostedAssetUrls).toEqual([]);
    expect(reconciled.isComplete).toBe(true);
    expect(reconciled.totalResolvedCount).toBe(2);
    expect(reconciled.missing).toEqual([]);
    expect(reconciled.unused).toEqual([]);
  });

  it('一部の画像の取得に失敗した場合は、取得できた画像だけを同梱し、失敗した画像の参照は元のままにする。', async () => {
    const result = await createDocumentArchive({
      title: 'ノート',
      content,
      attachments,
      apiBaseUrl: API,
      fetchAsset: async (r2Key) => {
        if (r2Key === 'exp-7d/u2/b.png') {
          throw new Error('取得に失敗。');
        }
        return bytesOf(r2Key);
      },
    });

    expect(result.fileName).toBe('ノート.zip');
    expect(result.includedAssetCount).toBe(1);
    expect(result.failedAssetCount).toBe(1);
    const files = await unzip(result.blob);
    expect(Object.keys(files).sort()).toEqual(['images/a.png', 'ノート.md']);
    expect(strFromU8(files['ノート.md'])).toBe(
      '# 題\n\n![a](images/a.png)\n\n![b](/api/assets/exp-7d/u2/b.png)\n',
    );
  });

  it('すべての画像の取得に失敗した場合は、zip にせず、画像の参照を絶対 URL にした Markdown を返す。', async () => {
    const result = await createDocumentArchive({
      title: 'ノート',
      content,
      attachments,
      apiBaseUrl: API,
      fetchAsset: async () => {
        throw new Error('取得に失敗。');
      },
    });

    expect(result.fileName).toBe('ノート.md');
    expect(result.includedAssetCount).toBe(0);
    expect(result.failedAssetCount).toBe(2);
    expect(await result.blob.text()).toBe(
      `# 題\n\n![a](${API}/api/assets/exp-7d/u1/a.png)\n\n![b](${API}/api/assets/exp-7d/u2/b.png)\n`,
    );
  });

  it('同梱する画像が無い文書は、画像を取得せず、Markdown を返す。', async () => {
    const fetchAsset = vi.fn(okFetcher);

    const result = await createDocumentArchive({
      title: 'ノート',
      content: '# 題\n\n本文。\n',
      attachments,
      apiBaseUrl: API,
      fetchAsset,
    });

    expect(fetchAsset).not.toHaveBeenCalled();
    expect(result.fileName).toBe('ノート.md');
    expect(await result.blob.text()).toBe('# 題\n\n本文。\n');
    expect(result.failedAssetCount).toBe(0);
  });

  it('同じ画像を複数回参照していても、画像は 1 回だけ取得する。', async () => {
    const fetchAsset = vi.fn(okFetcher);

    await createDocumentArchive({
      title: 't',
      content:
        '![a](/api/assets/exp-7d/u1/a.png)\n\n![b](/api/assets/exp-7d/u1/a.png)\n',
      attachments,
      apiBaseUrl: API,
      fetchAsset,
    });

    expect(fetchAsset).toHaveBeenCalledTimes(1);
  });

  it('画像を同時に取得する数は、指定した上限を超えない。', async () => {
    const many = Array.from({ length: 10 }, (_, index) => ({
      fileName: `${index}.png`,
      r2Key: `exp-7d/u${index}/${index}.png`,
      mimeType: 'image/png',
    }));
    let running = 0;
    let maxRunning = 0;

    const result = await createDocumentArchive({
      title: 't',
      content: many.map((item) => `![x](/api/assets/${item.r2Key})`).join('\n'),
      attachments: many,
      apiBaseUrl: API,
      concurrency: 3,
      fetchAsset: async (r2Key) => {
        running += 1;
        maxRunning = Math.max(maxRunning, running);
        await new Promise((resolve) => setTimeout(resolve, 5));
        running -= 1;
        return bytesOf(r2Key);
      },
    });

    expect(maxRunning).toBe(3);
    expect(result.includedAssetCount).toBe(10);
  });
});

describe('createDocumentArchive 取得の設定と中身', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('同名の画像の取得に失敗して名前が変わっても、画像の中身を取り違えない。', async () => {
    const same = [
      {
        fileName: 'photo.png',
        r2Key: 'exp-7d/u1/photo.png',
        mimeType: 'image/png',
      },
      {
        fileName: 'photo.png',
        r2Key: 'exp-7d/u2/photo.png',
        mimeType: 'image/png',
      },
    ];

    const result = await createDocumentArchive({
      title: 't',
      content:
        '![x](/api/assets/exp-7d/u1/photo.png)\n![y](/api/assets/exp-7d/u2/photo.png)\n',
      attachments: same,
      apiBaseUrl: API,
      fetchAsset: async (r2Key) => {
        if (r2Key === 'exp-7d/u1/photo.png') {
          throw new Error('取得に失敗。');
        }
        return bytesOf(r2Key);
      },
    });

    const files = await unzip(result.blob);
    expect(Object.keys(files).sort()).toEqual(['images/photo.png', 't.md']);
    expect(strFromU8(files['images/photo.png'])).toBe(
      'bytes:exp-7d/u2/photo.png',
    );
    expect(strFromU8(files['t.md'])).toBe(
      '![x](/api/assets/exp-7d/u1/photo.png)\n![y](images/photo.png)\n',
    );
  });

  it('取得の関数を省略すると、API のオリジンの配信パスから画像を取得する。', async () => {
    const fetchMock = vi.fn(async () => new Response(new Uint8Array([7, 8])));
    vi.stubGlobal('fetch', fetchMock);

    const result = await createDocumentArchive({
      title: 't',
      content: '![x](/api/assets/exp-7d/u1/a.png)\n',
      attachments,
      apiBaseUrl: API,
    });

    expect(fetchMock).toHaveBeenCalledWith(
      `${API}/api/assets/exp-7d/u1/a.png`,
      {
        credentials: 'include',
        signal: expect.any(AbortSignal),
      },
    );
    const files = await unzip(result.blob);
    expect(Array.from(files['images/a.png'])).toEqual([7, 8]);
  });

  it('同時に取得する数に 0 を指定しても、1 件ずつ取得して完了する。', async () => {
    const result = await createDocumentArchive({
      title: 't',
      content,
      attachments,
      apiBaseUrl: API,
      concurrency: 0,
      fetchAsset: okFetcher,
    });

    expect(result.includedAssetCount).toBe(2);
  });

  it('日本語のファイル名には、UTF-8 のフラグを付ける。', async () => {
    const result = await createDocumentArchive({
      title: 'ノート',
      content,
      attachments,
      apiBaseUrl: API,
      fetchAsset: okFetcher,
    });

    const bytes = new Uint8Array(await result.blob.arrayBuffer());
    const view = new DataView(bytes.buffer);
    // 先頭のローカルファイルヘッダ (署名 4 バイト、展開に必要な版 2 バイトの次) の、汎用目的のビットフラグ。
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    expect(view.getUint16(6, true) & 0x0800).toBe(0x0800);
  });
});

describe('collectDocumentEntries zip のエントリーの収集', () => {
  it('本文と画像を、パスをキーにしたエントリーとして返す。本文は圧縮し、画像は圧縮しない。', async () => {
    const result = await collectDocumentEntries({
      title: 'ノート',
      content,
      attachments,
      apiBaseUrl: API,
      fetchAsset: okFetcher,
    });

    expect(result.baseName).toBe('ノート');
    expect(result.includedAssetCount).toBe(2);
    expect(result.failedAssetCount).toBe(0);
    expect(Object.keys(result.entries).sort()).toEqual([
      'images/a.png',
      'images/b.png',
      'ノート.md',
    ]);
    const [markdownBytes, markdownOptions] = result.entries['ノート.md'];
    expect(strFromU8(markdownBytes)).toBe(
      '# 題\n\n![a](images/a.png)\n\n![b](images/b.png)\n',
    );
    expect(markdownOptions).toEqual({ level: 6 });
    const [imageBytes, imageOptions] = result.entries['images/a.png'];
    expect(strFromU8(imageBytes)).toBe('bytes:exp-7d/u1/a.png');
    expect(imageOptions).toEqual({ level: 0 });
  });

  it('同梱できる画像が無い文書は、画像の参照を絶対 URL にした本文だけを返す。', async () => {
    const result = await collectDocumentEntries({
      title: 'メモ',
      content: '![a](/api/assets/exp-7d/u1/a.png)\n',
      attachments: [],
      apiBaseUrl: API,
      fetchAsset: okFetcher,
    });

    expect(result.includedAssetCount).toBe(0);
    expect(Object.keys(result.entries)).toEqual(['メモ.md']);
    expect(strFromU8(result.entries['メモ.md'][0])).toBe(
      `![a](${API}/api/assets/exp-7d/u1/a.png)\n`,
    );
    expect(result.entries['メモ.md'][1]).toEqual({ level: 6 });
  });

  it('一部の画像の取得に失敗した場合は、取得できた画像だけを集め、失敗した画像の参照は元のままにする。', async () => {
    const result = await collectDocumentEntries({
      title: 'ノート',
      content,
      attachments,
      apiBaseUrl: API,
      fetchAsset: async (r2Key) => {
        if (r2Key === 'exp-7d/u2/b.png') throw new Error('取得できません。');
        return bytesOf(r2Key);
      },
    });

    expect(result.includedAssetCount).toBe(1);
    expect(result.failedAssetCount).toBe(1);
    expect(Object.keys(result.entries).sort()).toEqual([
      'images/a.png',
      'ノート.md',
    ]);
    expect(strFromU8(result.entries['ノート.md'][0])).toBe(
      '# 題\n\n![a](images/a.png)\n\n![b](/api/assets/exp-7d/u2/b.png)\n',
    );
  });

  it('すべての画像の取得に失敗した場合は、失敗の件数を返し、本文だけを返す。', async () => {
    const result = await collectDocumentEntries({
      title: 'ノート',
      content,
      attachments,
      apiBaseUrl: API,
      fetchAsset: async () => {
        throw new Error('取得できません。');
      },
    });

    expect(result.includedAssetCount).toBe(0);
    expect(result.failedAssetCount).toBe(2);
    expect(Object.keys(result.entries)).toEqual(['ノート.md']);
    expect(strFromU8(result.entries['ノート.md'][0])).toBe(
      `# 題\n\n![a](${API}/api/assets/exp-7d/u1/a.png)\n\n![b](${API}/api/assets/exp-7d/u2/b.png)\n`,
    );
  });
});

describe('createMarkdownDownload Markdown だけのダウンロード', () => {
  it('画像の参照を絶対 URL にし、タイトルから .md のファイル名を作る。', async () => {
    const result = await createMarkdownDownload('a/b.md', content, `${API}/`);

    expect(result.fileName).toBe('a_b.md');
    expect(result.blob.type).toBe('text/markdown;charset=utf-8');
    expect(await result.blob.text()).toBe(
      `# 題\n\n![a](${API}/api/assets/exp-7d/u1/a.png)\n\n![b](${API}/api/assets/exp-7d/u2/b.png)\n`,
    );
  });
});

describe('describeAssetFailure 取得の失敗の案内', () => {
  /** ダウンロードするファイルの例。実体は検査しない。 */
  const download = (includedAssetCount: number, failedAssetCount: number) => ({
    blob: new Blob([]),
    fileName: 'a.zip',
    includedAssetCount,
    failedAssetCount,
  });

  it('失敗が無い場合は、案内しない。', () => {
    expect(describeAssetFailure(download(2, 0))).toBeNull();
  });

  it('一部の画像を取得できた場合は、失敗した画像の参照を元のまま残したことを伝える。', () => {
    expect(describeAssetFailure(download(1, 2))).toBe(
      '画像 2 件を取得できませんでした。取得できなかった画像の参照は、本文に元のまま残しています。',
    );
  });

  it('画像を 1 つも取得できなかった場合は、Markdown だけを保存したことと、参照を API の URL にしたことを伝える。', () => {
    expect(describeAssetFailure(download(0, 2))).toBe(
      '画像 2 件を取得できなかったため、Markdownだけを保存しました。画像の参照は、APIのURLにしています。',
    );
  });
});

describe('hasArchivableAssets 同梱できる画像の有無', () => {
  it.each([
    {
      name: '参照する添付がある',
      body: content,
      list: attachments,
      expected: true,
    },
    { name: '添付が無い', body: content, list: [], expected: false },
    {
      name: '本文が画像を参照しない',
      body: '本文',
      list: attachments,
      expected: false,
    },
  ])('$name場合は $expected。', async ({ body, list, expected }) => {
    expect(await hasArchivableAssets(body, list)).toBe(expected);
  });
});

describe('fetchAssetBytes 画像の取得', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('API のオリジンへ、Cookie を付けて直接要求する。', async () => {
    const fetchMock = vi.fn(
      async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const bytes = await fetchAssetBytes('exp-7d/u1/写真 1.png', API);

    expect(fetchMock).toHaveBeenCalledWith(
      `${API}/api/assets/exp-7d/u1/%E5%86%99%E7%9C%9F%201.png`,
      { credentials: 'include', signal: expect.any(AbortSignal) },
    );
    expect(Array.from(bytes)).toEqual([1, 2, 3]);
  });

  it('画像の取得関数を省いた zip の作成は、API のオリジンへ Cookie を付けて要求する。', async () => {
    const fetchMock = vi.fn(
      async (url: string) => new Response(new TextEncoder().encode(url)),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await createDocumentArchive({
      title: 'ノート',
      content,
      attachments,
      apiBaseUrl: API,
    });

    expect(result.includedAssetCount).toBe(2);
    expect(fetchMock.mock.calls.map(([url]) => url).sort()).toEqual([
      `${API}/api/assets/exp-7d/u1/a.png`,
      `${API}/api/assets/exp-7d/u2/b.png`,
    ]);
    for (const [, init] of fetchMock.mock.calls as unknown as [
      string,
      RequestInit,
    ][]) {
      expect(init.credentials).toBe('include');
    }
  });

  it('成功でない応答は、例外にする。', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 404 })),
    );

    await expect(fetchAssetBytes('exp-7d/u1/a.png', API)).rejects.toThrow(
      'HTTP 404',
    );
  });
});
