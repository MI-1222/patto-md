import {
  createDocumentArchive,
  type AssetFetcher,
  type DocumentDownload,
} from './archive';
import { toDownloadBaseName, type DownloadAttachment } from './archivePlan';

/** 一括のダウンロードに含める文書 1 件分の入力。 */
export interface BulkArchiveSource {
  /** 文書のタイトル。 */
  title: string;
  /** 原本の Markdown。 */
  content: string;
  /** 文書の添付。 */
  attachments: readonly DownloadAttachment[];
}

/** `createBulkArchive` の結果。 */
export interface BulkArchive {
  /** zip の実体。 */
  blob: Blob;
  /** 保存するファイル名。 */
  fileName: string;
  /** zip に含めた文書の数。 */
  documentCount: number;
  /** 取得に失敗して、同梱できなかった画像の数 (全文書の合計)。 */
  failedAssetCount: number;
}

/** 一括のダウンロードのファイル名。 */
export const BULK_ARCHIVE_FILE_NAME = 'patto-md-documents.zip';

/**
 * 名前の重複を、` (2)`、` (3)` の連番で避ける。大文字と小文字は区別しない。
 *
 * @param names - 元の名前。
 * @returns 重複を避けた名前。入力と同じ並びで返す。
 */
export function makeUniqueNames(names: readonly string[]): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    let candidate = name;
    for (let suffix = 2; used.has(candidate.toLowerCase()); suffix++) {
      candidate = `${name} (${suffix})`;
    }
    used.add(candidate.toLowerCase());
    return candidate;
  });
}

/**
 * 複数の文書を 1 つの zip にまとめる。
 *
 * 画像を同梱する文書は、文書ごとのフォルダ (`<名前>/<名前>.md` と `<名前>/images/...`) に入れる。
 * フォルダを分けるのは、文書の間で画像のパスが重ならないようにするためである。
 * 画像を同梱しない文書は、zip の直下に `<名前>.md` として置く。
 * 圧縮のライブラリは、この関数を呼んだときに読み込む。
 *
 * @param sources - まとめる文書。
 * @param apiBaseUrl - API のオリジン。
 * @param fetchAsset - 画像を取得する関数。省略時は `createDocumentArchive` の既定。
 * @returns zip と、同梱できなかった画像の数。
 */
export async function createBulkArchive(
  sources: readonly BulkArchiveSource[],
  apiBaseUrl: string,
  fetchAsset?: AssetFetcher,
): Promise<BulkArchive> {
  const { unzipSync, zipSync } = await import('fflate');
  const names = makeUniqueNames(
    sources.map((source) => toDownloadBaseName(source.title)),
  );
  const entries: Record<string, [Uint8Array, { level: 0 | 6 }]> = {};
  let failedAssetCount = 0;

  for (const [index, source] of sources.entries()) {
    const download: DocumentDownload = await createDocumentArchive({
      ...source,
      apiBaseUrl,
      fetchAsset,
    });
    failedAssetCount += download.failedAssetCount;
    const bytes = new Uint8Array(await download.blob.arrayBuffer());
    if (download.includedAssetCount === 0) {
      entries[`${names[index]}.md`] = [bytes, { level: 6 }];
      continue;
    }
    for (const [path, data] of Object.entries(unzipSync(bytes))) {
      entries[`${names[index]}/${path}`] = [
        data,
        { level: path.endsWith('.md') ? 6 : 0 },
      ];
    }
  }

  return {
    blob: new Blob([zipSync(entries) as BlobPart], { type: 'application/zip' }),
    fileName: BULK_ARCHIVE_FILE_NAME,
    documentCount: sources.length,
    failedAssetCount,
  };
}
