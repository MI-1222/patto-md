import { strFromU8, unzipSync } from 'fflate';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  describeBulkDownload,
  downloadDocumentsArchive,
  type BulkDownloadResult,
} from '../bulkDownload';
import { fetchMarkdownDocument } from '../fetchMarkdown';

vi.mock('../fetchMarkdown', () => ({ fetchMarkdownDocument: vi.fn() }));

const API = 'https://api.example.test';

/** zip の中のファイルの名前と本文を取り出す。 */
async function readZip(blob: Blob): Promise<Record<string, string>> {
  const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  return Object.fromEntries(
    Object.entries(files).map(([name, bytes]) => [name, strFromU8(bytes)]),
  );
}

describe('複数の文書のダウンロード(src/lib/documents/bulkDownload.ts)', () => {
  beforeEach(() => {
    vi.mocked(fetchMarkdownDocument).mockReset();
  });

  describe('downloadDocumentsArchive', () => {
    it('取得できた文書を、対象の並びの順に zip へ入れる。', async () => {
      vi.mocked(fetchMarkdownDocument).mockImplementation(async (id) => ({
        content: `# ${id}`,
        attachments: [],
      }));

      const result = await downloadDocumentsArchive(
        [
          { id: 'a', title: '一番' },
          { id: 'b', title: '二番' },
        ],
        API,
      );

      expect(result.failures).toEqual([]);
      expect(await readZip(result.archive!.blob)).toEqual({
        '一番.md': '# a',
        '二番.md': '# b',
      });
    });

    it('取得できない文書があっても、残りで zip を作り、理由を記録する。', async () => {
      vi.mocked(fetchMarkdownDocument).mockImplementation(async (id) => {
        if (id === 'a') return null;
        if (id === 'b') throw new Error('通信に失敗。');
        return { content: '# c', attachments: [] };
      });

      const result = await downloadDocumentsArchive(
        [
          { id: 'a', title: '保護' },
          { id: 'b', title: '失敗' },
          { id: 'c', title: '成功' },
        ],
        API,
      );

      expect(result.failures.map((failure) => failure.title)).toEqual([
        '保護',
        '失敗',
      ]);
      expect(result.failures[0].error).toContain('パスコード');
      expect(result.failures[1].error).toBe('通信に失敗。');
      expect(Object.keys(await readZip(result.archive!.blob))).toEqual([
        '成功.md',
      ]);
    });

    it('1 件も取得できなければ、zip を作らない。', async () => {
      vi.mocked(fetchMarkdownDocument).mockRejectedValue(new Error('失敗'));

      const result = await downloadDocumentsArchive(
        [{ id: 'a', title: 'a' }],
        API,
      );

      expect(result.archive).toBeNull();
      expect(result.failures).toHaveLength(1);
    });

    it('1 件ごとに進捗を通知する。', async () => {
      vi.mocked(fetchMarkdownDocument).mockResolvedValue({
        content: '',
        attachments: [],
      });
      const onProgress = vi.fn();

      await downloadDocumentsArchive(
        [
          { id: 'a', title: 'a' },
          { id: 'b', title: 'b' },
        ],
        API,
        onProgress,
      );

      expect(onProgress).toHaveBeenLastCalledWith(2, 2);
    });
  });

  describe('describeBulkDownload', () => {
    const archive = (failedAssetCount = 0) =>
      ({
        blob: new Blob(),
        fileName: 'x.zip',
        documentCount: 2,
        failedAssetCount,
      }) as BulkDownloadResult['archive'];

    it('すべて成功し、画像の失敗も無ければ、案内を出さない。', () => {
      expect(
        describeBulkDownload({ archive: archive(), failures: [] }, 2),
      ).toBeNull();
    });

    it('一部だけ取得できたときは、保存した件数と、取得できなかった文書を示す。', () => {
      const message = describeBulkDownload(
        {
          archive: archive(),
          failures: [
            { title: '保護', error: 'パスコードで保護されています。' },
          ],
        },
        3,
      );

      expect(message).toContain('1 件を取得できなかったため、2 件だけを保存');
      expect(message).toContain('「保護」(パスコードで保護されています。)');
    });

    it('1 件も取得できなかったときは、保存していないことを示す。', () => {
      const message = describeBulkDownload(
        { archive: null, failures: [{ title: 'a', error: 'x' }] },
        1,
      );

      expect(message).toContain('1 件とも取得できなかった');
    });

    it('画像を取得できなかったときは、その件数を示す。失敗した文書の題名は 3 件までにする。', () => {
      const message = describeBulkDownload(
        {
          archive: archive(2),
          failures: ['a', 'b', 'c', 'd', 'e'].map((title) => ({
            title,
            error: 'x',
          })),
        },
        7,
      );

      expect(message).toContain('画像 2 件を取得できませんでした');
      expect(message).toContain('ほか 2 件');
      expect(message).not.toContain('「d」');
    });
  });
});
