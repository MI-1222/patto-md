import { useState } from 'react';
import type { DocumentListItem } from '@patto-md/shared';
import { getApiBaseUrl } from '../../lib/api';
import { fetchMarkdownDocument } from '../../lib/documents/fetchMarkdown';
import { saveBlob } from '../../lib/download/saveBlob';
import { useTransientValue } from '../../lib/ui/useTransientValue';

/**
 * 一覧の行の文書に対する、URL のコピー、Markdown のコピー、ダウンロード。
 *
 * @param doc - 行の文書。
 * @param documentUrl - 文書の閲覧ページのパス。
 * @param onComplete - 操作が完了したときに、読み上げる文言を渡して呼ぶ。
 * @returns 操作と、完了したばかりの操作、失敗などの案内。
 */
export function useRowDocumentActions(
  doc: DocumentListItem,
  documentUrl: string,
  onComplete?: (message: string) => void,
) {
  /** 完了したばかりの操作。複数の操作が続けて完了した場合は、最後の操作になる。 */
  const { value: completedAction, show: showCompletedAction } =
    useTransientValue<'url' | 'markdown' | 'download'>(2000);
  const [isCopyingMarkdown, setIsCopyingMarkdown] = useState<boolean>(false);
  const [isDownloading, setIsDownloading] = useState<boolean>(false);
  /** コピー、本文と画像の取得、ダウンロードの失敗の案内。次の操作を始めると消す。 */
  const [fetchNotice, setFetchNotice] = useState<string | null>(null);

  /**
   * ドキュメントの共有URLをクリップボードにコピーする。
   */
  const handleCopyUrl = async () => {
    setFetchNotice(null);
    try {
      const fullUrl = `${window.location.origin}${documentUrl}`;
      await navigator.clipboard.writeText(fullUrl);
      showCompletedAction('url');
      onComplete?.('URLをコピーしました。');
    } catch (error) {
      console.error('URLコピーに失敗。', error);
      setFetchNotice(
        'URLのコピーに失敗しました。ブラウザのクリップボードの権限をご確認ください。',
      );
    }
  };

  /**
   * ドキュメントのMarkdown本文を取得する。
   *
   * パスコード保護の文書で本文が伏せられたままの場合は、空の本文を返さず、
   * パスコードが必要な旨を案内して `null` を返す。
   *
   * @returns Markdown 本文と添付。取得できなかった場合は `null`。
   */
  const fetchMarkdown = async () => {
    const fetched = await fetchMarkdownDocument(doc.id);
    if (fetched === null) {
      setFetchNotice(
        'パスコードで保護されています。文書のページでパスコードを入力してから取得してください。',
      );
    }
    return fetched;
  };

  /**
   * ドキュメントのMarkdown本文を取得し、クリップボードにコピーする。
   */
  const handleCopyMarkdown = async () => {
    if (isCopyingMarkdown) return;
    setIsCopyingMarkdown(true);
    setFetchNotice(null);
    /** 本文を取得できたか。失敗の原因で、次にできることが変わる。 */
    let isFetched = false;

    try {
      const fetched = await fetchMarkdown();
      if (fetched === null) {
        return;
      }
      isFetched = true;
      await navigator.clipboard.writeText(fetched.content);
      showCompletedAction('markdown');
      onComplete?.('Markdownをコピーしました。');
    } catch (error) {
      console.error('Markdownコピーに失敗。', error);
      setFetchNotice(
        isFetched
          ? 'Markdownのコピーに失敗しました。ブラウザのクリップボードの権限をご確認いただくか、ダウンロードをご利用ください。'
          : 'Markdownのコピーに失敗しました。時間をおいて、もう一度お試しください。',
      );
    } finally {
      setIsCopyingMarkdown(false);
    }
  };

  /**
   * ドキュメントを取得し、ローカルファイルとしてダウンロードする。
   *
   * 本文が参照する添付がある場合は、画像を同梱した zip を保存する。
   * 参照する添付が無い場合は、画像の参照を API の絶対 URL にした Markdown だけを保存する。
   * 一部の画像を取得できなかった場合は、取得できた画像だけを同梱し、取得できなかった件数を案内する。
   */
  const handleDownloadMarkdown = async () => {
    if (isDownloading) return;
    setIsDownloading(true);
    setFetchNotice(null);

    try {
      const fetched = await fetchMarkdown();
      if (fetched === null) {
        return;
      }
      // 本文の解析と圧縮のライブラリは、ダウンロードするときに読み込む。
      const { createDocumentArchive, describeAssetFailure } =
        await import('../../lib/download/archive');
      const download = await createDocumentArchive({
        title: doc.title,
        content: fetched.content,
        attachments: fetched.attachments,
        apiBaseUrl: getApiBaseUrl(),
      });
      saveBlob(download.blob, download.fileName);

      const failureNotice = describeAssetFailure(download);
      if (failureNotice) {
        setFetchNotice(failureNotice);
      }
      showCompletedAction('download');
      onComplete?.('Markdownをダウンロードしました。');
    } catch (error) {
      console.error('Markdownダウンロードに失敗。', error);
      setFetchNotice(
        'ダウンロードに失敗しました。時間をおいて、もう一度お試しください。',
      );
    } finally {
      setIsDownloading(false);
    }
  };

  return {
    /** 完了したばかりの操作。2 秒で `null` に戻る。 */
    completedAction,
    /**
     * パスコード保護のために本文を取得できない場合と、コピー、ダウンロード、画像の取得に失敗した場合の案内。
     * 案内が無ければ `null`。次の操作を始めると消す。
     */
    fetchNotice,
    /** 閲覧ページの URL をクリップボードにコピーする。 */
    copyUrl: handleCopyUrl,
    /** Markdown の本文を取得して、クリップボードにコピーする。実行中の呼び出しは無視する。 */
    copyMarkdown: handleCopyMarkdown,
    /**
     * 文書を保存する。本文が参照する添付があれば画像を同梱した zip、無ければ Markdown とする。
     * 実行中の呼び出しは無視する。
     */
    downloadMarkdown: handleDownloadMarkdown,
  };
}
