import React, { useState, useCallback, useMemo } from 'react';
import type { DocumentListItem } from '@patto-md/shared';
import {
  fetchDocument,
  getApiBaseUrl,
  ProtectedDocumentError,
} from '../../lib/api';
import type { DownloadAttachment } from '../../lib/download/archivePlan';
import { saveBlob } from '../../lib/download/saveBlob';
import {
  formatGraceNote,
  formatRemainingTime,
} from '../../lib/documents/expiry';
import { describeGracePeriod } from '../../lib/documents/gracePeriod';
import { getDocumentTokens } from '../../lib/storage';
import {
  LinkIcon,
  MarkdownCopyIcon,
  DownloadIcon,
  CheckIcon,
  ClockIcon,
  FolderIcon,
  RenewIcon,
  TrashIcon,
  PhotoIcon,
} from '../svg/ActionIcons';

/**
 * ドキュメントカードの `props` 定義。
 */
export interface DocumentCardProps {
  /** ドキュメント情報。 */
  document: DocumentListItem;
  /** 閲覧中のブラウザで作成したドキュメントかどうかの真偽値。 */
  isMine?: boolean;
  /**
   * 「整理」ボタンを押したときのコールバック。
   * 渡した場合だけ、フォルダへの移動とタグの付け替えのボタンを出す。
   */
  onOrganize?: () => void;
  /**
   * 「再公開」ボタンを押したときのコールバック。
   * 渡した場合だけ、有効期限を数え直すボタンを出す。
   */
  onRenew?: () => void;
  /**
   * 「削除」ボタンを押したときのコールバック。
   * 渡した場合だけ、削除のボタンを出す。
   */
  onDelete?: () => void;
}

/**
 * 作成日時を相対時間(または絶対日付)に変換する。
 *
 * @param dateString - 作成日時を示すISO 8601形式の日時文字列。
 * @returns 相対時間または整形された日付文字列。
 */
function formatRelativeTime(dateString: string): string {
  try {
    const diffMs = Date.now() - new Date(dateString).getTime();
    const diffMinutes = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMinutes / 60);
    const diffDays = Math.floor(diffHours / 24);

    if (diffMinutes < 1) {
      return 'たった今';
    }
    if (diffMinutes < 60) {
      return `${diffMinutes}分前`;
    }
    if (diffHours < 24) {
      return `${diffHours}時間前`;
    }
    if (diffDays < 7) {
      return `${diffDays}日前`;
    }
    return new Date(dateString).toLocaleDateString('ja-JP');
  } catch {
    return dateString;
  }
}

/** 重ねたアイコンの層に共通のクラス。同じグリッドのセルに置き、不透明度・拡大縮小・ぼかしを補間する。 */
const ICON_LAYER_CLASS =
  'col-start-1 row-start-1 transition-[opacity,scale,filter] duration-300 ease-[cubic-bezier(0.2,0,0,1)]';

/** 表示する側の層のクラス。 */
const ICON_SHOWN_CLASS = 'opacity-100';

/** 隠す側の層のクラス。拡大縮小とぼかしは、動きを減らす設定では付けない。 */
const ICON_HIDDEN_CLASS = 'opacity-0 motion-safe:scale-25 motion-safe:blur-xs';

/**
 * `CompletionIcon` の `props` 定義。
 */
interface CompletionIconProps {
  /** 完了を示すチェックのアイコンを表示するかどうかの真偽値。 */
  isDone: boolean;
  /** 完了前に表示するアイコン。 */
  idleIcon: React.ReactNode;
}

/**
 * 既定のアイコンと完了のチェックのアイコンを、クロスフェードで入れ替える。
 *
 * 両方のアイコンを常に DOM に置いて重ね、表示する側だけを不透明にする。
 * 隠す側は縮小とぼかしを伴って消えるが、動きを減らす設定では不透明度の変化だけになる。
 */
const CompletionIcon: React.FC<CompletionIconProps> = ({
  isDone,
  idleIcon,
}) => (
  <span className="grid place-items-center">
    <span
      className={`${ICON_LAYER_CLASS} ${isDone ? ICON_SHOWN_CLASS : ICON_HIDDEN_CLASS}`}
    >
      <CheckIcon className="size-3.5 text-emerald-400" />
    </span>
    <span
      className={`${ICON_LAYER_CLASS} ${isDone ? ICON_HIDDEN_CLASS : ICON_SHOWN_CLASS}`}
    >
      {idleIcon}
    </span>
  </span>
);

/**
 * 公開ドキュメントカードコンポーネント。
 *
 * カード全面を閲覧リンクとし、URLコピー、Markdownコピー、
 * Markdownダウンロードの各アクションボタンを前面(z-10)に配置する。
 */
export const DocumentCard: React.FC<DocumentCardProps> = ({
  document: doc,
  isMine = false,
  onOrganize,
  onRenew,
  onDelete,
}) => {
  const [urlCopied, setUrlCopied] = useState<boolean>(false);
  const [markdownCopied, setMarkdownCopied] = useState<boolean>(false);
  const [isCopyingMarkdown, setIsCopyingMarkdown] = useState<boolean>(false);
  const [isDownloaded, setIsDownloaded] = useState<boolean>(false);
  const [isDownloading, setIsDownloading] = useState<boolean>(false);
  /** 本文の取得、画像の取得、ダウンロードの失敗の案内。次の操作を始めると消す。 */
  const [fetchNotice, setFetchNotice] = useState<string | null>(null);

  const documentUrl = `/p/${doc.id}`;
  /** ダウンロードのボタンの説明。添付がある文書は、本文が参照する画像を zip に同梱することを示す。 */
  const downloadTitle =
    doc.attachmentCount > 0
      ? 'Markdownをダウンロード (画像を参照する場合はzip)'
      : 'Markdownをダウンロード';

  /**
   * ドキュメントの共有URLをクリップボードにコピーする。
   *
   * @param event - クリックイベントオブジェクト。
   */
  const handleCopyUrl = useCallback(
    async (event: React.MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();

      try {
        const fullUrl = `${window.location.origin}${documentUrl}`;
        await navigator.clipboard.writeText(fullUrl);
        setUrlCopied(true);
        setTimeout(() => setUrlCopied(false), 2000);
      } catch (error) {
        console.error('URLコピーに失敗。', error);
      }
    },
    [documentUrl],
  );

  /**
   * ドキュメントのMarkdown本文を取得する。
   *
   * 保存しているトークン (編集用、更新用、パスコード照合済みの閲覧用) を順に付け、セッションの Cookie も付ける。
   * 失効したトークンで本文が伏せられた場合は、次のトークンで取得し直す。
   * パスコード保護の文書で、どれでも認可されず本文が伏せられたままの場合は、空の本文を返さず、
   * パスコードが必要な旨を案内して `null` を返す。
   *
   * @returns Markdown 本文と添付。取得できなかった場合は `null`。
   */
  const fetchMarkdownDocument = useCallback(async (): Promise<{
    content: string;
    attachments: readonly DownloadAttachment[];
  } | null> => {
    const tokens = getDocumentTokens(doc.id);
    const storedTokens = [
      tokens?.editToken,
      tokens?.modifyToken,
      tokens?.viewToken,
    ].filter((token): token is string => Boolean(token));
    // トークンが無い場合も、セッションの Cookie による所有者の認可を試す。
    const candidates: (string | null)[] =
      storedTokens.length > 0 ? storedTokens : [null];

    for (const token of candidates) {
      try {
        const result = await fetchDocument(doc.id, undefined, undefined, {
          token,
          includeCredentials: true,
        });
        return {
          content: result.document.content,
          attachments: result.document.attachments ?? [],
        };
      } catch (error) {
        if (!(error instanceof ProtectedDocumentError)) {
          throw error;
        }
      }
    }
    setFetchNotice(
      'パスコードで保護されています。文書のページでパスコードを入力してから取得してください。',
    );
    return null;
  }, [doc.id]);

  /**
   * ドキュメントのMarkdown本文を取得し、クリップボードにコピーする。
   *
   * @param event - クリックイベントオブジェクト。
   */
  const handleCopyMarkdown = useCallback(
    async (event: React.MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();

      if (isCopyingMarkdown) return;
      setIsCopyingMarkdown(true);
      setFetchNotice(null);

      try {
        const fetched = await fetchMarkdownDocument();
        if (fetched === null) {
          return;
        }
        await navigator.clipboard.writeText(fetched.content);
        setMarkdownCopied(true);
        setTimeout(() => setMarkdownCopied(false), 2000);
      } catch (error) {
        console.error('Markdownコピーに失敗。', error);
      } finally {
        setIsCopyingMarkdown(false);
      }
    },
    [fetchMarkdownDocument, isCopyingMarkdown],
  );

  /**
   * ドキュメントを取得し、ローカルファイルとしてダウンロードする。
   *
   * 本文が参照する添付がある場合は、画像を同梱した zip を保存する。
   * 参照する添付が無い場合は、画像の参照を API の絶対 URL にした Markdown だけを保存する。
   * 一部の画像を取得できなかった場合は、取得できた画像だけを同梱し、取得できなかった件数を案内する。
   *
   * @param event - クリックイベントオブジェクト。
   */
  const handleDownloadMarkdown = useCallback(
    async (event: React.MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();

      if (isDownloading) return;
      setIsDownloading(true);
      setFetchNotice(null);

      try {
        const fetched = await fetchMarkdownDocument();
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
        setIsDownloaded(true);
        setTimeout(() => setIsDownloaded(false), 2000);
      } catch (error) {
        console.error('Markdownダウンロードに失敗。', error);
        setFetchNotice(
          'ダウンロードに失敗しました。時間をおいて、もう一度お試しください。',
        );
      } finally {
        setIsDownloading(false);
      }
    },
    [doc.title, fetchMarkdownDocument, isDownloading],
  );

  const remaining = useMemo(
    () => formatRemainingTime(doc.expiresAt),
    [doc.expiresAt],
  );
  const graceNote = useMemo(
    () => formatGraceNote(doc.expiresAt),
    [doc.expiresAt],
  );
  const isExpiringSoon =
    doc.expiresAt !== null &&
    new Date(doc.expiresAt).getTime() - Date.now() < 1000 * 60 * 60 * 24;

  return (
    <article className="group relative flex flex-col justify-between rounded-xl border border-neutral-800 bg-neutral-900/40 p-5 transition-[background-color,border-color,box-shadow] duration-200 hover:border-blue-500/40 hover:bg-neutral-900/80 hover:shadow-[0_0_20px_-5px_rgba(59,130,246,0.15)]">
      <div className="space-y-3">
        {/* 上段: バッジとアクションボタン群(z-10で前面化) */}
        <div className="relative z-10 flex items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {isMine && (
              <span className="inline-flex items-center rounded-md border border-blue-500/20 bg-blue-500/10 px-2 py-0.5 text-[11px] font-medium text-blue-400">
                あなたの投稿
              </span>
            )}
            <span
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] ${
                isExpiringSoon
                  ? 'border-amber-500/20 bg-amber-500/10 text-amber-300'
                  : 'border-neutral-700/60 bg-neutral-800/80 text-neutral-300'
              }`}
            >
              <ClockIcon className="size-3 text-neutral-400" />
              {remaining}
            </span>
            {graceNote && (
              <span
                className="text-[11px] text-red-300/90"
                title={describeGracePeriod()}
              >
                {graceNote}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {onOrganize && (
              <button
                type="button"
                onClick={onOrganize}
                className="flex size-7 items-center justify-center rounded-lg border border-neutral-800 bg-neutral-950/70 text-neutral-300 transition-colors hover:border-neutral-700 hover:bg-neutral-800 hover:text-neutral-100"
                title="フォルダへの移動とタグの付け替え"
                aria-label="整理"
              >
                <FolderIcon className="size-3.5 text-neutral-400" />
              </button>
            )}

            {onRenew && (
              <button
                type="button"
                onClick={onRenew}
                className="flex size-7 items-center justify-center rounded-lg border border-neutral-800 bg-neutral-950/70 text-neutral-300 transition-colors hover:border-neutral-700 hover:bg-neutral-800 hover:text-neutral-100"
                title="有効期限を数え直して再公開"
                aria-label="再公開"
              >
                <RenewIcon className="size-3.5 text-neutral-400" />
              </button>
            )}

            {onDelete && (
              <button
                type="button"
                onClick={onDelete}
                className="flex size-7 items-center justify-center rounded-lg border border-neutral-800 bg-neutral-950/70 text-neutral-300 transition-colors hover:border-red-500/40 hover:bg-red-500/10 hover:text-red-300"
                title="文書を削除"
                aria-label="削除"
              >
                <TrashIcon className="size-3.5 text-neutral-400" />
              </button>
            )}

            <button
              type="button"
              onClick={handleCopyUrl}
              className="flex size-7 items-center justify-center rounded-lg border border-neutral-800 bg-neutral-950/70 text-neutral-300 transition-colors hover:border-neutral-700 hover:bg-neutral-800 hover:text-neutral-100"
              title={urlCopied ? 'コピー完了' : 'URLをコピー'}
              aria-label="URLをコピー"
            >
              <CompletionIcon
                isDone={urlCopied}
                idleIcon={<LinkIcon className="size-3.5 text-neutral-400" />}
              />
            </button>

            <button
              type="button"
              onClick={handleCopyMarkdown}
              disabled={isCopyingMarkdown}
              className="flex size-7 items-center justify-center rounded-lg border border-neutral-800 bg-neutral-950/70 text-neutral-300 transition-colors hover:border-neutral-700 hover:bg-neutral-800 hover:text-neutral-100 disabled:opacity-50"
              title={markdownCopied ? 'コピー完了' : 'Markdownをコピー'}
              aria-label="Markdownをコピー"
            >
              <CompletionIcon
                isDone={markdownCopied}
                idleIcon={
                  <MarkdownCopyIcon className="size-3.5 text-neutral-400" />
                }
              />
            </button>
          </div>
        </div>

        {/* タイトル: Stretched Link によりカード全面が遷移対象 */}
        <h2 className="line-clamp-2 text-base font-bold tracking-tight text-neutral-100 transition-colors group-hover:text-blue-400 sm:text-lg">
          <a
            href={documentUrl}
            className="after:absolute after:inset-0 after:z-0 focus:underline focus:outline-none"
          >
            {doc.title}
          </a>
        </h2>

        {/* 抜粋 */}
        {doc.description && (
          <p className="line-clamp-2 text-xs leading-relaxed text-neutral-400">
            {doc.description}
          </p>
        )}
      </div>

      {fetchNotice && (
        <p
          role="alert"
          className="relative z-10 mt-3 rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] leading-relaxed text-amber-300"
        >
          {fetchNotice}
        </p>
      )}

      {/* 下段: メタ情報とダウンロードボタン(z-10) */}
      <div className="relative z-10 mt-4 flex items-center justify-between border-t border-neutral-800/80 pt-3 text-xs text-neutral-500">
        <div className="flex items-center gap-2">
          <span className="font-mono text-[10px] text-neutral-600">
            #{doc.id}
          </span>
          <span className="text-neutral-700">•</span>
          <time
            dateTime={doc.createdAt}
            title={new Date(doc.createdAt).toLocaleString('ja-JP')}
            className="font-mono text-[11px] text-neutral-400"
          >
            {formatRelativeTime(doc.createdAt)}
          </time>
        </div>

        <div className="flex items-center gap-2">
          {doc.attachmentCount > 0 && (
            <span
              className="flex items-center gap-1 text-[11px] text-neutral-400"
              title={`添付画像 ${doc.attachmentCount}件`}
            >
              <PhotoIcon className="size-3.5 text-neutral-400" />
              <span className="font-mono">{doc.attachmentCount}</span>
            </span>
          )}

          <button
            type="button"
            onClick={handleDownloadMarkdown}
            disabled={isDownloading}
            className="flex size-7 items-center justify-center rounded-lg border border-neutral-800 bg-neutral-950/70 text-neutral-400 transition-colors hover:border-neutral-700 hover:bg-neutral-800 hover:text-blue-400 disabled:opacity-50"
            title={isDownloaded ? 'ダウンロード完了' : downloadTitle}
            aria-label="Markdownをダウンロード"
          >
            <CompletionIcon
              isDone={isDownloaded}
              idleIcon={<DownloadIcon className="size-3.5" />}
            />
          </button>
        </div>
      </div>
    </article>
  );
};
