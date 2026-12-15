import {
  createBulkArchive,
  type BulkArchive,
  type BulkArchiveSource,
} from '../download/bulkArchive';
import { runBulk } from './bulk';
import { fetchMarkdownDocument } from './fetchMarkdown';

/** 一括のダウンロードの対象の文書。 */
export interface BulkDownloadTarget {
  /** 文書の ID。 */
  id: string;
  /** 文書の題名。 */
  title: string;
}

/** 取得できなかった文書 1 件の記録。 */
export interface BulkDownloadFailure {
  /** 取得できなかった文書の題名。 */
  title: string;
  /** 取得できなかった理由。 */
  error: string;
}

/** `downloadDocumentsArchive` の結果。 */
export interface BulkDownloadResult {
  /** 取得できた文書をまとめた zip。1 件も取得できなかった場合は `null`。 */
  archive: BulkArchive | null;
  /** 取得できなかった文書。 */
  failures: BulkDownloadFailure[];
}

/** パスコード保護の文書を取得できなかったときの理由。 */
const PROTECTED_MESSAGE =
  'パスコードで保護されています。文書のページでパスコードを入力してから取得してください。';

/**
 * 複数の文書の本文を取得し、1 つの zip にまとめる。
 *
 * 取得できなかった文書があっても、取得できた文書で zip を作る。zip に入れる順序は、対象の並びと同じにする。
 *
 * @param targets - 取得する文書。
 * @param apiBaseUrl - API のオリジン。
 * @param onProgress - 文書 1 件の取得が終わるたびに呼ぶ。完了した数と全体の数を渡す。
 * @returns zip と、取得できなかった文書。
 */
export async function downloadDocumentsArchive(
  targets: readonly BulkDownloadTarget[],
  apiBaseUrl: string,
  onProgress?: (completed: number, total: number) => void,
): Promise<BulkDownloadResult> {
  const sourcesById = new Map<string, BulkArchiveSource>();
  const results = await runBulk(
    targets,
    async (target) => {
      const fetched = await fetchMarkdownDocument(target.id);
      if (fetched === null) throw new Error(PROTECTED_MESSAGE);
      sourcesById.set(target.id, { title: target.title, ...fetched });
    },
    { onProgress },
  );

  const failures = results.flatMap((result) =>
    result.error === null
      ? []
      : [{ title: result.target.title, error: result.error }],
  );
  const sources = targets.flatMap((target) => {
    const source = sourcesById.get(target.id);
    return source ? [source] : [];
  });
  if (sources.length === 0) return { archive: null, failures };
  return { archive: await createBulkArchive(sources, apiBaseUrl), failures };
}

/** 案内に出す、取得できなかった文書の題名の数の上限。 */
const MAX_LISTED_FAILURES = 3;

/**
 * 一括のダウンロードの結果を、利用者へ知らせる文言にする。
 *
 * @param result - `downloadDocumentsArchive` の結果。
 * @param targetCount - 対象の文書の数。
 * @returns 案内の文言。取得できなかった文書も画像も無い場合は `null`。
 */
export function describeBulkDownload(
  result: BulkDownloadResult,
  targetCount: number,
): string | null {
  const parts: string[] = [];
  if (result.archive === null) {
    parts.push(
      `${targetCount} 件とも取得できなかったため、ダウンロードしていません。`,
    );
  } else if (result.failures.length > 0) {
    parts.push(
      `${result.failures.length} 件を取得できなかったため、${result.archive.documentCount} 件だけを保存しました。`,
    );
  }
  if (result.failures.length > 0) {
    const listed = result.failures
      .slice(0, MAX_LISTED_FAILURES)
      .map((failure) => `「${failure.title}」(${failure.error})`)
      .join('、');
    const rest =
      result.failures.length > MAX_LISTED_FAILURES
        ? ` ほか ${result.failures.length - MAX_LISTED_FAILURES} 件`
        : '';
    parts.push(`取得できなかった文書: ${listed}${rest}。`);
  }
  if (result.archive !== null && result.archive.failedAssetCount > 0) {
    parts.push(
      `画像 ${result.archive.failedAssetCount} 件を取得できませんでした。取得できなかった画像の参照は、API の URL にしています。`,
    );
  }
  return parts.length > 0 ? parts.join('') : null;
}
