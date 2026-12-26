/**
 * 閲覧ページからの、zip と Markdown のダウンロード。
 *
 * @module
 */

import { useCallback, useEffect, useState } from 'react';
import { getApiBaseUrl } from '../../lib/api/client';
import { saveBlob } from '../../lib/download/saveBlob';
import type { DownloadAttachment } from '../../lib/download/archivePlan';
import type { FeedbackTarget } from './useActionFeedback';

/** 実行中のダウンロードの種別。 */
export type DownloadKind = 'archive' | 'markdown';

/** `useDocumentDownload` の引数。 */
export interface UseDocumentDownloadOptions {
  /** 文書の題名。保存するファイルの名前に使う。 */
  title: string;
  /** 本文の Markdown。 */
  rawMarkdown: string;
  /** 文書の添付。配列か本文が入れ替わると、zip を作れるかを判定し直す。 */
  attachments: readonly DownloadAttachment[];
  /** 結果の通知。描画をまたいで同じ関数を渡す。 */
  notify: (target: FeedbackTarget, message: string, isError?: boolean) => void;
}

/**
 * zip (画像を同梱) と Markdown の保存を扱う。
 *
 * zip は、添付があり、本文に同梱できる画像がある場合に保存できる。判定が済むまでは保存できないものとする。
 * 実行中は、どちらの保存も受け付けない。
 *
 * @param options - 題名、本文、添付、結果の通知。
 * @returns 実行中の種別 `downloading`、zip を作れるか `canDownloadArchive`、保存の操作。
 */
export function useDocumentDownload({
  title,
  rawMarkdown,
  attachments,
  notify,
}: UseDocumentDownloadOptions) {
  /** 実行中のダウンロード。実行中は、どちらのダウンロードも受け付けない。 */
  const [downloading, setDownloading] = useState<DownloadKind | null>(null);
  /** 本文が、同梱できる添付の画像を参照しているか。判定が済むまでは `false` とし、zip の項目を出さない。 */
  const [hasArchivableImages, setHasArchivableImages] = useState(false);

  /** 添付があり、本文に同梱できる画像がある場合に真。 */
  const canDownloadArchive = attachments.length > 0 && hasArchivableImages;

  useEffect(() => {
    let isCancelled = false;
    // 添付が無い文書は、解析のライブラリを読み込まずに、zip を作れないと決める。
    if (attachments.length === 0) return;
    void import('../../lib/download/archive')
      .then(({ hasArchivableAssets }) =>
        hasArchivableAssets(rawMarkdown, attachments),
      )
      .then((canArchive) => {
        if (!isCancelled) {
          setHasArchivableImages(canArchive);
        }
      })
      .catch((error) => {
        // 判定できない場合は、zip の項目を出さず、Markdown のダウンロードだけにする。
        console.warn('画像を同梱できるかの判定に失敗。', error);
        if (!isCancelled) {
          setHasArchivableImages(false);
        }
      });
    return () => {
      isCancelled = true;
    };
  }, [rawMarkdown, attachments]);

  /**
   * 画像を同梱した zip を保存し、結果を通知する。
   *
   * 一部の画像を取得できなかった場合は、取得できた画像だけを同梱し、取得できなかった件数を通知する。
   * 失敗を含む通知の対象は `action` にする。
   */
  const downloadArchive = useCallback(async () => {
    if (downloading) return;
    setDownloading('archive');
    try {
      const { createDocumentArchive, describeAssetFailure } =
        await import('../../lib/download/archive');
      const download = await createDocumentArchive({
        title,
        content: rawMarkdown,
        attachments,
        apiBaseUrl: getApiBaseUrl(),
      });
      saveBlob(download.blob, download.fileName);
      const failureNotice = describeAssetFailure(download);
      if (failureNotice) {
        // 1 つも取得できなかった場合の案内は、保存したファイルにも触れているため、そのまま通知する。
        notify(
          'action',
          download.includedAssetCount === 0
            ? failureNotice
            : `${download.fileName} を保存しました。${failureNotice}`,
          true,
        );
      } else {
        notify('download-archive', `${download.fileName} を保存しました。`);
      }
    } catch (error) {
      console.error('zip のダウンロードに失敗。', error);
      notify('action', 'zipのダウンロードに失敗しました。', true);
    } finally {
      setDownloading(null);
    }
  }, [attachments, downloading, rawMarkdown, title, notify]);

  /**
   * Markdown だけを保存し、結果を通知する。画像の参照は、API の絶対 URL にする。
   */
  const downloadMarkdown = useCallback(async () => {
    if (downloading) return;
    setDownloading('markdown');
    try {
      const { createMarkdownDownload } =
        await import('../../lib/download/archive');
      const download = await createMarkdownDownload(
        title,
        rawMarkdown,
        getApiBaseUrl(),
      );
      saveBlob(download.blob, download.fileName);
      notify('download-markdown', `${download.fileName} を保存しました。`);
    } catch (error) {
      console.error('Markdown のダウンロードに失敗。', error);
      notify('action', 'Markdownのダウンロードに失敗しました。', true);
    } finally {
      setDownloading(null);
    }
  }, [downloading, rawMarkdown, title, notify]);

  return {
    /** 実行中のダウンロードの種別。実行中でなければ `null`。 */
    downloading,
    canDownloadArchive,
    downloadArchive,
    downloadMarkdown,
  };
}
