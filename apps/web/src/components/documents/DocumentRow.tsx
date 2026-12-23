import React from 'react';
import type { DocumentListItem } from '@patto-md/shared';
import {
  formatGraceNote,
  formatRemainingTime,
  isExpiringSoon,
} from '../../lib/documents/expiry';
import { describeGracePeriod } from '../../lib/documents/gracePeriod';
import { foldTags } from '../../lib/documents/tagFold';
import { buildFolderPath } from '../../lib/folders/folderView';
import { formatDateTime } from '../../lib/format/dateTime';
import { formatRelativeTime } from '../../lib/format/relativeTime';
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
import { useRowDocumentActions } from './useRowDocumentActions';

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
  const documentUrl = `/p/${doc.id}`;
  /** ダウンロードのボタンの説明。添付がある文書は、本文が参照する画像を zip に同梱することを示す。 */
  const downloadTitle =
    doc.attachmentCount > 0
      ? 'Markdownをダウンロード (画像を参照する場合はzip)'
      : 'Markdownをダウンロード';

  const {
    completedAction,
    fetchNotice,
    copyUrl,
    copyMarkdown,
    downloadMarkdown,
  } = useRowDocumentActions(doc, documentUrl);

  const remaining = formatRemainingTime(doc.expiresAt);
  const graceNote = formatGraceNote(doc.expiresAt);
  const isNearExpiry = isExpiringSoon(doc.expiresAt);

  const { visible: visibleTags, hiddenCount: hiddenTagCount } = foldTags(
    doc.tags,
  );

  /** コピーかダウンロードが完了したばかりか。「⋯」のボタンのアイコンをチェックにして示す。 */
  const isActionDone = completedAction !== null;
  /** 「⋯」のボタンの説明。完了の直後は、完了した操作を示す。 */
  const actionTriggerTitle =
    completedAction === 'download'
      ? 'ダウンロード完了'
      : completedAction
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
      onSelect: () => void copyUrl(),
    },
    {
      key: 'copy-markdown',
      label: 'Markdownをコピー',
      icon: <MarkdownCopyIcon className="size-4 text-neutral-400" />,
      onSelect: () => void copyMarkdown(),
    },
    {
      key: 'download-markdown',
      label: 'Markdownをダウンロード',
      description: downloadTitle,
      icon: <DownloadIcon className="size-4 text-neutral-400" />,
      onSelect: () => void downloadMarkdown(),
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
              isNearExpiry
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
          title={`${formatDateTime(doc.createdAt)} (#${doc.id})`}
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
