import React, { useState, useCallback, useMemo } from 'react';
import type { DocumentListItem } from '@patto-md/shared';
import { getApiBaseUrl } from '../../lib/api';
import { fetchMarkdownDocument } from '../../lib/documents/fetchMarkdown';
import { saveBlob } from '../../lib/download/saveBlob';
import {
  formatGraceNote,
  formatRemainingTime,
} from '../../lib/documents/expiry';
import { describeGracePeriod } from '../../lib/documents/gracePeriod';
import { foldTags } from '../../lib/documents/tagFold';
import { buildFolderPath } from '../../lib/folders/folderView';
import {
  LinkIcon,
  MarkdownCopyIcon,
  DownloadIcon,
  CheckIcon,
  ClockIcon,
  DocumentIcon,
  FolderIcon,
  MoreHorizIcon,
  RenewIcon,
  TrashIcon,
  PhotoIcon,
} from '../svg/ActionIcons';
import {
  RowActionMenu,
  type RowActionMenuItem,
} from '../documentActions/RowActionMenu';

/**
 * 文書の一覧の 1 行の `props` 定義。
 */
export interface DocumentRowProps {
  /** ドキュメント情報。 */
  document: DocumentListItem;
  /** 閲覧中のブラウザで作成したドキュメントかどうかの真偽値。 */
  isMine?: boolean;
  /** 一括の操作のために選択されているか。 */
  isSelected?: boolean;
  /**
   * 選択を切り替えるコールバック。
   * 渡した場合だけ、行の先頭の文書のアイコンを、選択のボタンにする。選択すると、緑のチェックに替わる。
   */
  onToggleSelect?: () => void;
  /**
   * 「整理」を選んだときのコールバック。
   * 渡した場合だけ、フォルダへの移動とタグの付け替えをメニューに出す。
   */
  onOrganize?: () => void;
  /**
   * 「再公開」を選んだときのコールバック。
   * 渡した場合だけ、有効期限を数え直す項目をメニューに出す。
   */
  onRenew?: () => void;
  /**
   * 「削除」を選んだときのコールバック。
   * 渡した場合だけ、削除の項目をメニューに出す。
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
 * 文書の一覧の 1 行。`DocumentList` の中に置く。
 *
 * 行の全面を閲覧のリンクとし、整理、再公開、削除、URL のコピー、Markdown のコピー、
 * Markdown のダウンロードを、行ごとの「⋯」のメニュー 1 つにまとめて前面 (z-10) に置く。
 * 操作を並べると、一覧で最も読みたい題名の列の幅を取るためである。
 * 行の先頭の文書のアイコンは、押すと緑のチェックに替わる選択のボタンになる (`onToggleSelect` を渡した場合)。
 * コピーとダウンロードの完了は、メニューを閉じた後も分かるよう、「⋯」のボタンのアイコンをチェックに入れ替えて示す。
 * 広い画面では `DocumentList` の列 (題名、タグ、期限、作成、操作) にそろえ、
 * 狭い画面では、題名の下に期限、作成、操作を折り返して並べる。
 */
export const DocumentRow: React.FC<DocumentRowProps> = ({
  document: doc,
  isMine = false,
  isSelected = false,
  onToggleSelect,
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
   */
  const handleCopyUrl = useCallback(async () => {
    try {
      const fullUrl = `${window.location.origin}${documentUrl}`;
      await navigator.clipboard.writeText(fullUrl);
      setUrlCopied(true);
      setTimeout(() => setUrlCopied(false), 2000);
    } catch (error) {
      console.error('URLコピーに失敗。', error);
    }
  }, [documentUrl]);

  /**
   * ドキュメントのMarkdown本文を取得する。
   *
   * パスコード保護の文書で本文が伏せられたままの場合は、空の本文を返さず、
   * パスコードが必要な旨を案内して `null` を返す。
   *
   * @returns Markdown 本文と添付。取得できなかった場合は `null`。
   */
  const fetchMarkdown = useCallback(async () => {
    const fetched = await fetchMarkdownDocument(doc.id);
    if (fetched === null) {
      setFetchNotice(
        'パスコードで保護されています。文書のページでパスコードを入力してから取得してください。',
      );
    }
    return fetched;
  }, [doc.id]);

  /**
   * ドキュメントのMarkdown本文を取得し、クリップボードにコピーする。
   */
  const handleCopyMarkdown = useCallback(async () => {
    if (isCopyingMarkdown) return;
    setIsCopyingMarkdown(true);
    setFetchNotice(null);

    try {
      const fetched = await fetchMarkdown();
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
  }, [fetchMarkdown, isCopyingMarkdown]);

  /**
   * ドキュメントを取得し、ローカルファイルとしてダウンロードする。
   *
   * 本文が参照する添付がある場合は、画像を同梱した zip を保存する。
   * 参照する添付が無い場合は、画像の参照を API の絶対 URL にした Markdown だけを保存する。
   * 一部の画像を取得できなかった場合は、取得できた画像だけを同梱し、取得できなかった件数を案内する。
   */
  const handleDownloadMarkdown = useCallback(async () => {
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
  }, [doc.title, fetchMarkdown, isDownloading]);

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

  const { visible: visibleTags, hiddenCount: hiddenTagCount } = foldTags(
    doc.tags,
  );

  /** コピーかダウンロードが完了したばかりか。「⋯」のボタンのアイコンをチェックにして示す。 */
  const isActionDone = urlCopied || markdownCopied || isDownloaded;
  /** 「⋯」のボタンの説明。完了の直後は、完了した操作を示す。 */
  const actionTriggerTitle = isDownloaded
    ? 'ダウンロード完了'
    : urlCopied || markdownCopied
      ? 'コピー完了'
      : 'その他の操作';

  /** メニューの項目。操作の権限を持たない行には、整理、再公開、削除を出さない。 */
  const menuItems: RowActionMenuItem[] = [
    ...(onOrganize
      ? [
          {
            key: 'organize',
            label: '整理',
            description: 'フォルダへの移動とタグの付け替え',
            icon: <FolderIcon className="size-4 text-neutral-400" />,
            onSelect: onOrganize,
          },
        ]
      : []),
    ...(onRenew
      ? [
          {
            key: 'renew',
            label: '再公開',
            description: '有効期限を数え直して再公開',
            icon: <RenewIcon className="size-4 text-neutral-400" />,
            onSelect: onRenew,
          },
        ]
      : []),
    {
      key: 'copy-url',
      label: 'URLをコピー',
      icon: <LinkIcon className="size-4 text-neutral-400" />,
      onSelect: () => void handleCopyUrl(),
    },
    {
      key: 'copy-markdown',
      label: 'Markdownをコピー',
      icon: <MarkdownCopyIcon className="size-4 text-neutral-400" />,
      onSelect: () => void handleCopyMarkdown(),
    },
    {
      key: 'download-markdown',
      label: 'Markdownをダウンロード',
      description: downloadTitle,
      icon: <DownloadIcon className="size-4 text-neutral-400" />,
      onSelect: () => void handleDownloadMarkdown(),
    },
    ...(onDelete
      ? [
          {
            key: 'delete',
            label: '削除',
            description: '文書を削除',
            icon: <TrashIcon className="size-4 text-red-300/80" />,
            onSelect: onDelete,
            isDestructive: true,
          },
        ]
      : []),
  ];

  return (
    <li className="md:col-span-full md:grid md:grid-cols-subgrid">
      <article
        className={`group relative flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-neutral-800/80 px-3 py-2.5 transition-colors md:col-span-full md:grid md:grid-cols-subgrid md:gap-x-4 ${
          isSelected
            ? 'bg-emerald-500/5 hover:bg-emerald-500/10'
            : 'hover:bg-neutral-900/60'
        }`}
      >
        {/* 題名: Stretched Link により行の全面が遷移対象 */}
        <div className="w-full min-w-0 md:w-auto">
          <div className="flex min-w-0 items-center gap-2">
            {onToggleSelect ? (
              <button
                type="button"
                onClick={onToggleSelect}
                aria-pressed={isSelected}
                aria-label={`「${doc.title}」を選択`}
                title={isSelected ? '選択を解除' : '選択'}
                className="relative z-10 -m-1.5 flex shrink-0 items-center justify-center rounded-md p-1.5 transition-colors hover:bg-neutral-800 focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:outline-none"
              >
                <CompletionIcon
                  isDone={isSelected}
                  idleIcon={
                    <DocumentIcon className="size-4 text-neutral-500" />
                  }
                />
              </button>
            ) : (
              <DocumentIcon className="size-4 shrink-0 text-neutral-500" />
            )}
            <h2 className="min-w-0 truncate text-sm font-semibold text-neutral-100 transition-colors group-hover:text-blue-400">
              <a
                href={documentUrl}
                className="after:absolute after:inset-0 after:z-0 focus:underline focus:outline-none"
              >
                {doc.title}
              </a>
            </h2>
            {isMine && (
              <span className="inline-flex shrink-0 items-center rounded-md border border-blue-500/20 bg-blue-500/10 px-1.5 py-0.5 text-[10px] font-medium text-blue-400">
                あなたの投稿
              </span>
            )}
            {doc.attachmentCount > 0 && (
              <span
                className="flex shrink-0 items-center gap-1 text-[11px] text-neutral-400"
                title={`添付画像 ${doc.attachmentCount}件`}
              >
                <PhotoIcon className="size-3.5 text-neutral-400" />
                <span className="font-mono">{doc.attachmentCount}</span>
              </span>
            )}
          </div>

          {/* 抜粋と所属フォルダ (フォルダは広い画面でホバーかフォーカスのときだけ出し、行の全面のリンクより前に置く) */}
          {(doc.description || doc.folder) && (
            <div className="mt-0.5 flex min-w-0 items-center gap-2 pl-6 text-xs">
              {doc.description && (
                <p className="min-w-0 flex-1 truncate text-neutral-400">
                  {doc.description}
                </p>
              )}
              {doc.folder && (
                <a
                  href={buildFolderPath(doc.folder.slug)}
                  title={`フォルダ「${doc.folder.title}」のページを開く`}
                  className="relative z-10 ml-auto inline-flex max-w-48 shrink-0 items-center gap-1 rounded text-neutral-500 transition-opacity hover:text-blue-400 focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:outline-none lg:[@media(hover:hover)]:opacity-0 lg:[@media(hover:hover)]:group-focus-within:opacity-100 lg:[@media(hover:hover)]:group-hover:opacity-100"
                >
                  <FolderIcon className="size-3 shrink-0" />
                  <span className="truncate">{doc.folder.title}</span>
                </a>
              )}
            </div>
          )}

          {fetchNotice && (
            <p
              role="alert"
              className="relative z-10 mt-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] leading-relaxed text-amber-300"
            >
              {fetchNotice}
            </p>
          )}
        </div>

        {/* タグ: 広い画面だけに出す */}
        <div className="hidden min-w-0 flex-wrap gap-1 lg:flex">
          {visibleTags.map((tag) => (
            <span
              key={tag}
              className="max-w-full truncate rounded border border-neutral-700 px-1.5 py-0.5 text-[11px] text-neutral-300"
            >
              {tag}
            </span>
          ))}
          {hiddenTagCount > 0 && (
            <span className="px-1 py-0.5 text-[11px] text-neutral-500">
              ほか {hiddenTagCount} 件
            </span>
          )}
        </div>

        {/* 期限 */}
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 md:flex-col md:items-start">
          <span
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] whitespace-nowrap ${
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

        {/* 作成 */}
        <time
          dateTime={doc.createdAt}
          title={`${new Date(doc.createdAt).toLocaleString('ja-JP')} (#${doc.id})`}
          className="font-mono text-[11px] whitespace-nowrap text-neutral-400"
        >
          {formatRelativeTime(doc.createdAt)}
        </time>

        {/* 操作 (メニューは z-10 で、行全面のリンクより前に出す) */}
        <div className="ml-auto flex justify-end md:ml-0">
          <RowActionMenu
            label="その他の操作"
            title={actionTriggerTitle}
            trigger={
              <CompletionIcon
                isDone={isActionDone}
                idleIcon={<MoreHorizIcon className="size-4 text-neutral-400" />}
              />
            }
            items={menuItems}
          />
        </div>
      </article>
    </li>
  );
};
