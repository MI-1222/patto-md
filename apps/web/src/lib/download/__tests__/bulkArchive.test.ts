import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import type { AssetFetcher } from '../archive';
import {
  BULK_ARCHIVE_FILE_NAME,
  createBulkArchive,
  makeUniqueNames,
} from '../bulkArchive';

const API = 'https://api.example.test';

/** 画像の取得関数。キーごとに違うバイト列を返し、`failKey` だけ失敗する。 */
const fetcherFailing =
  (failKey?: string): AssetFetcher =>
  async (r2Key) => {
    if (r2Key === failKey) throw new Error('取得できません。');
    return new TextEncoder().encode(`bytes:${r2Key}`);
  };

const withImage = {
  title: 'ノート',
  content: '# 題\n\n![a](/api/assets/exp-7d/u1/a.png)\n',
  attachments: [
    { fileName: 'a.png', r2Key: 'exp-7d/u1/a.png', mimeType: 'image/png' },
  ],
};
const plain = { title: 'メモ', content: '# メモ\n', attachments: [] };

/** Blob を zip として展開する。 */
async function unzip(blob: Blob): Promise<Record<string, Uint8Array>> {
  return unzipSync(new Uint8Array(await blob.arrayBuffer()));
}

/**
 * zip のローカルヘッダーを順に読み、ファイルごとの圧縮方式を取り出す。
 *
 * @param bytes - zip のバイト列。
 * @returns ファイルのパスをキーにした圧縮方式 (0: 無圧縮、8: deflate)。
 */
function readCompressionMethods(bytes: Uint8Array): Record<string, number> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const methods: Record<string, number> = {};
  let offset = 0;
  while (
    offset + 30 <= bytes.length &&
    view.getUint32(offset, true) === 0x04034b50
  ) {
    const method = view.getUint16(offset + 8, true);
    const compressedSize = view.getUint32(offset + 18, true);
    const nameLength = view.getUint16(offset + 26, true);
    const extraLength = view.getUint16(offset + 28, true);
    const name = new TextDecoder().decode(
      bytes.subarray(offset + 30, offset + 30 + nameLength),
    );
    methods[name] = method;
    offset += 30 + nameLength + extraLength + compressedSize;
  }
  return methods;
}

describe('複数の文書の zip(src/lib/download/bulkArchive.ts)', () => {
  describe('makeUniqueNames', () => {
    it('重複した名前に連番を付け、大文字と小文字は区別しない。', () => {
      expect(makeUniqueNames(['メモ', 'メモ', 'Note', 'note', 'メモ'])).toEqual(
        ['メモ', 'メモ (2)', 'Note', 'note (2)', 'メモ (3)'],
      );
    });
  });

  describe('createBulkArchive', () => {
    it('画像の無い文書は直下に、画像のある文書は文書ごとのフォルダに入れる。', async () => {
      const result = await createBulkArchive(
        [withImage, plain],
        API,
        fetcherFailing(),
      );

      expect(result.fileName).toBe(BULK_ARCHIVE_FILE_NAME);
      expect(result.blob.type).toBe('application/zip');
      expect(result.documentCount).toBe(2);
      expect(result.failedAssetCount).toBe(0);
      const files = await unzip(result.blob);
      expect(Object.keys(files).sort()).toEqual([
        'ノート/images/a.png',
        'ノート/ノート.md',
        'メモ.md',
      ]);
      expect(strFromU8(files['ノート/ノート.md'])).toContain('images/a.png');
      expect(strFromU8(files['メモ.md'])).toBe('# メモ\n');
    });

    it('本文は圧縮し、画像は圧縮せずに入れる。画像のない文書の本文も圧縮する。', async () => {
      const result = await createBulkArchive(
        [withImage, plain],
        API,
        fetcherFailing(),
      );

      const methods = readCompressionMethods(
        new Uint8Array(await result.blob.arrayBuffer()),
      );
      expect(methods).toEqual({
        'ノート/ノート.md': 8,
        'ノート/images/a.png': 0,
        'メモ.md': 8,
      });
    });

    it('同じ題名の文書は、連番を付けて上書きを避ける。画像のパスも文書の間で重ならない。', async () => {
      const result = await createBulkArchive(
        [withImage, withImage, plain, plain],
        API,
        fetcherFailing(),
      );

      expect(Object.keys(await unzip(result.blob)).sort()).toEqual([
        'ノート (2)/images/a.png',
        'ノート (2)/ノート.md',
        'ノート/images/a.png',
        'ノート/ノート.md',
        'メモ (2).md',
        'メモ.md',
      ]);
    });

    it('画像の取得に失敗した件数を、全文書の合計で返す。', async () => {
      const result = await createBulkArchive(
        [withImage, plain],
        API,
        fetcherFailing('exp-7d/u1/a.png'),
      );

      expect(result.failedAssetCount).toBe(1);
      // 取得できた画像が無い文書は、画像の参照を API の URL にした Markdown として直下に置く。
      const files = await unzip(result.blob);
      expect(Object.keys(files).sort()).toEqual(['ノート.md', 'メモ.md']);
      expect(strFromU8(files['ノート.md'])).toContain(
        `${API}/api/assets/exp-7d/u1/a.png`,
      );
    });

    it('文書が空でも、空の zip を作る。', async () => {
      const result = await createBulkArchive([], API);

      expect(result.documentCount).toBe(0);
      expect(Object.keys(await unzip(result.blob))).toEqual([]);
    });
  });
});
