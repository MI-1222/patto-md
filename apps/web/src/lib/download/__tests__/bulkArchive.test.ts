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
