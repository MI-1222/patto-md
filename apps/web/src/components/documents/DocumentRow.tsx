import React from 'react';
import type { DocumentListItem } from '@patto-md/shared';
import { buildFolderPath } from '../../lib/folders/folderView';
import { formatDateTime } from '../../lib/format/dateTime';
import { formatRelativeTime } from '../../lib/format/relativeTime';
import {
  LinkIcon,
  MarkdownCopyIcon,
  DownloadIcon,
  CheckIcon,
  DocumentIcon,
  FolderIcon,
  MoreHorizIcon,
  RenewIcon,
  TrashIcon,
  PhotoIcon,
} from '../svg/ActionIcons';
import { DocumentMeta } from '../documentActions/DocumentMeta';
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
   * 渡した場合だけ、行の先頭に選択のチェックボックスを置く。
   */
  onToggleSelect?: () => void;
  /**
   * 「整理」を選んだときのコールバック。
   * 渡した場合だけ、フォルダへの移動とタグの付け替えをメニューに出す。
   */
  onOrganize?: () => void;
  /**
   * 「延長」を選んだときのコールバック。
   * 渡した場合だけ、有効期限を数え直す項目をメニューに出す。
   */
  onRenew?: () => void;
  /**
   * 「削除」を選んだときのコールバック。
   * 渡した場合だけ、削除の項目をメニューに出す。
   */
  onDelete?: () => void;
  /**
   * コピーかダウンロードが完了したときに、読み上げる文言を渡して呼ぶ。
   * 失敗は、行の中の案内で知らせる。
   */
  onComplete?: (message: string) => void;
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
      <CheckIcon className="size-3.5 text-success" />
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
 * 行の先頭には、選択のチェックボックスを置く (`onToggleSelect` を渡した場合。渡さなければ文書のアイコン)。
 * コピーとダウンロードの完了は、メニューを閉じた後も分かるよう、「⋯」のボタンのアイコンをチェックに入れ替えて示す。
 * どの画面幅でも 2 段にする。1 段目は題名と抜粋、2 段目は期限、公開範囲、タグ、所属フォルダ、作成を並べる。
 */
export const DocumentRow: React.FC<DocumentRowProps> = ({
  document: doc,
  isMine = false,
  isSelected = false,
  onToggleSelect,
  onOrganize,
  onRenew,
  onDelete,
  onComplete,
}) => {
  const documentUrl = `/p/${doc.id}`;
  /** ダウンロードの項目の補足。添付がある文書は、本文が参照する画像を zip に同梱することを示す。 */
  const downloadDescription =
    doc.attachmentCount > 0 ? '画像を参照する場合はzip' : undefined;

  const {
    completedAction,
    fetchNotice,
    copyUrl,
    copyMarkdown,
    downloadMarkdown,
  } = useRowDocumentActions(doc, documentUrl, onComplete);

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
            icon: <FolderIcon className="size-4 text-fg-muted" />,
            onSelect: onOrganize,
          },
        ]
      : []),
    ...(onRenew
      ? [
          {
            key: 'renew',
            label: '延長',
            description: '今の時刻から有効期限を数え直す',
            icon: <RenewIcon className="size-4 text-fg-muted" />,
            onSelect: onRenew,
          },
        ]
      : []),
    {
      key: 'copy-url',
      label: 'URLをコピー',
      icon: <LinkIcon className="size-4 text-fg-muted" />,
      onSelect: () => void copyUrl(),
    },
    {
      key: 'copy-markdown',
      label: 'Markdownをコピー',
      icon: <MarkdownCopyIcon className="size-4 text-fg-muted" />,
      onSelect: () => void copyMarkdown(),
    },
    {
      key: 'download-markdown',
      label: 'Markdownをダウンロード',
      description: downloadDescription,
      icon: <DownloadIcon className="size-4 text-fg-muted" />,
      onSelect: () => void downloadMarkdown(),
    },
    ...(onDelete
      ? [
          {
            key: 'delete',
            label: '削除',
            description: '元に戻せません',
            icon: <TrashIcon className="size-4" />,
            onSelect: onDelete,
            isDestructive: true,
          },
        ]
      : []),
  ];

  return (
    <li data-document-id={doc.id}>
      <article
        className={`group relative grid grid-cols-[1.75rem_minmax(0,1fr)_auto] items-start gap-x-2 border-b border-line px-1 py-2.5 transition-colors max-sm:grid-cols-[2.75rem_minmax(0,1fr)_auto] sm:px-3 pointer-coarse:grid-cols-[2.75rem_minmax(0,1fr)_auto] ${
          isSelected
            ? 'bg-success/5 hover:bg-success/10'
            : 'hover:bg-surface/60'
        }`}
      >
        <div className="flex h-5 items-center justify-center">
          {onToggleSelect ? (
            // 押せる範囲は、狭い画面とタッチ端末で 44px にする。
            <label className="relative z-10 flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-control hover:bg-surface-strong max-sm:size-11 pointer-coarse:size-11">
              <input
                type="checkbox"
                checked={isSelected}
                onChange={onToggleSelect}
                aria-label={`「${doc.title}」を選択`}
                className="size-4 cursor-pointer accent-accent outline-focus focus-visible:outline-2 focus-visible:outline-offset-2"
              />
            </label>
          ) : (
            <DocumentIcon className="size-4 shrink-0 text-fg-subtle" />
          )}
        </div>

        {/* 題名と抜粋。題名は折り返して全体を読めるようにし、Stretched Link で行の全面を遷移先にする。 */}
        <div className="min-w-0">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <h2 className="min-w-0 text-sm font-semibold wrap-anywhere text-heading transition-colors group-hover:text-accent">
              <a
                href={documentUrl}
                className="after:absolute after:inset-0 after:z-0 focus:underline focus:outline-none"
              >
                {doc.title}
              </a>
            </h2>
            {isMine && (
              <span className="inline-flex shrink-0 items-center rounded-sm border border-accent/40 px-1.5 text-xs text-accent">
                あなたの投稿
              </span>
            )}
            {doc.attachmentCount > 0 && (
              <span
                className="flex shrink-0 items-center gap-1 text-xs text-fg-muted"
                title={`添付画像 ${doc.attachmentCount}件`}
              >
                <PhotoIcon className="size-3.5" />
                {doc.attachmentCount}
              </span>
            )}
          </div>
          {doc.description && (
            <p className="truncate text-xs text-fg-muted">{doc.description}</p>
          )}
        </div>

        {/* 操作 (メニューは z-10 で、行全面のリンクより前に出す) */}
        <div className="flex justify-end">
          <RowActionMenu
            label="その他の操作"
            title={actionTriggerTitle}
            trigger={
              <CompletionIcon
                isDone={isActionDone}
                idleIcon={<MoreHorizIcon className="size-4 text-fg-muted" />}
              />
            }
            items={menuItems}
          />
        </div>

        {/* 期限、公開範囲、タグ、所属フォルダ、作成 */}
        <div className="col-span-2 col-start-2 mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-muted">
          <DocumentMeta document={doc} />
          {doc.folder && (
            // 押せる範囲は、行の高さを変えずに、疑似要素で上下に広げる。
            <a
              href={buildFolderPath(doc.folder.slug)}
              title={`フォルダ「${doc.folder.title}」のページを開く`}
              className="relative z-10 inline-flex max-w-48 items-center gap-1 rounded-sm outline-focus hover:text-accent focus-visible:outline-2 max-sm:after:absolute max-sm:after:inset-x-0 max-sm:after:-inset-y-3.5 pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-3.5"
            >
              <FolderIcon className="size-3 shrink-0" />
              <span className="truncate">{doc.folder.title}</span>
            </a>
          )}
          <time
            dateTime={doc.createdAt}
            title={`${formatDateTime(doc.createdAt)} (#${doc.id})`}
            className="whitespace-nowrap text-fg-subtle"
          >
            {formatRelativeTime(doc.createdAt)}
          </time>
        </div>

        {fetchNotice && (
          <p
            role="alert"
            className="relative z-10 col-span-2 col-start-2 mt-1.5 rounded-control border border-warning/40 bg-warning/10 px-2.5 py-1.5 text-xs leading-relaxed text-warning"
          >
            {fetchNotice}
          </p>
        )}
      </article>
    </li>
  );
};
