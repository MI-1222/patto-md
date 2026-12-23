/**
 * 選択した文書の、zip でのダウンロード。
 *
 * @module
 */

import { useState } from 'react';
import type { DocumentListItem } from '@patto-md/shared';
import { getApiBaseUrl } from '../../lib/api/client';
import {
  describeBulkDownload,
  downloadDocumentsArchive,
} from '../../lib/documents/bulkDownload';
import { saveBlob } from '../../lib/download/saveBlob';

/**
 * 選択した文書を zip にまとめてダウンロードし、進捗と結果の案内を扱う。
 *
 * @returns 進捗、案内と操作。`progress` は、処理中でなければ `null`。
 */
export function useBulkDownload() {
  const [progress, setProgress] = useState<{
    completed: number;
    total: number;
  } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  /** 文書を zip にまとめて保存する。処理中と、文書が無い場合は何もしない。 */
  const download = async (documents: DocumentListItem[]) => {
    if (progress !== null || documents.length === 0) return;
    setNotice(null);
    setProgress({ completed: 0, total: documents.length });
    try {
      const result = await downloadDocumentsArchive(
        documents,
        getApiBaseUrl(),
        (completed, total) => setProgress({ completed, total }),
      );
      if (result.archive) {
        saveBlob(result.archive.blob, result.archive.fileName);
      }
      setNotice(describeBulkDownload(result, documents.length));
    } catch (error) {
      console.error('一括のダウンロードに失敗。', error);
      setNotice(
        'ダウンロードに失敗しました。時間をおいて、もう一度お試しください。',
      );
    } finally {
      setProgress(null);
    }
  };

  /** 案内を閉じる。 */
  const dismissNotice = () => setNotice(null);

  return {
    /** 処理済みの件数と全体の件数。処理中でなければ `null`。 */
    progress,
    /** ダウンロードの結果の案内。無ければ `null`。 */
    notice,
    download,
    dismissNotice,
  };
}
