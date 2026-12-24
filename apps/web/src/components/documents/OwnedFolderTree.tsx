import type { FC } from 'react';
import type { OwnedFolderRow } from '../../lib/folders/ownedFolders';
import { ChevronRightIcon, FolderIcon } from '../svg/ActionIcons';
import type { OwnedFoldersStatus } from '../folders/useOwnedFolders';
import { NarrowDisclosure } from '../ui/NarrowDisclosure';

/** 自分のフォルダのツリーの `props` 定義。 */
export interface OwnedFolderTreeProps {
  /** 表示する行。`buildOwnedFolderRows` の結果を渡す。 */
  rows: OwnedFolderRow[];
  /** 読み込みの状態。 */
  status: OwnedFoldersStatus;
  /** 選んでいるフォルダの slug。選んでいなければ空。 */
  selectedSlug: string;
  /** 選んでいるフォルダの名前。狭い画面の開閉のボタンに出す。 */
  selectedTitle: string;
  /** フォルダを選んだとき、または「すべての自分の文書」を選んだとき (空文字) に呼ぶ。 */
  onSelect: (slug: string) => void;
  /** 矢印を押して、フォルダを開閉するときに呼ぶ。 */
  onToggle: (folderId: string) => void;
  /** 読み込みに失敗したときの「もう一度読み込む」を押したときに呼ぶ。 */
  onRetry: () => void;
  /** 「新しいフォルダ」を押して、フォルダの作成を始めるときに呼ぶ。 */
  onCreateFolder: () => void;
}

/** 1 段ごとの字下げの幅(px)。 */
const INDENT_PX = 14;

/**
 * マイ文書の左に置く、自分のフォルダのツリー。
 *
 * フォルダを選ぶと、その文書へ絞り込む。開閉は、取得済みの一覧から組み立てるため通信しない。
 * 末尾の「新しいフォルダ」は、一覧の読み込みの状態によらず出す。最上位のフォルダは親の一覧が無くても作れるためである。
 * 900px 未満では一覧を先に見せるため閉じておき、選んでいるフォルダの名前を示すボタンで開く。フォルダを選ぶと閉じる。
 */
export const OwnedFolderTree: FC<OwnedFolderTreeProps> = ({
  rows,
  status,
  selectedSlug,
  selectedTitle,
  onSelect,
  onToggle,
  onRetry,
  onCreateFolder,
}) => {
  return (
    <NarrowDisclosure
      icon={<FolderIcon className="size-3.5 shrink-0 text-fg-muted" />}
      label={`フォルダ: ${selectedSlug ? selectedTitle : 'すべての自分の文書'}`}
      alert={status === 'error' ? '読み込み失敗' : undefined}
      openClassName="max-h-72 overflow-y-auto"
    >
      {(close) => {
        /** フォルダを選ぶ。狭い画面で開いていれば閉じる。 */
        const select = (slug: string) => {
          close();
          onSelect(slug);
        };
        return (
          <nav aria-label="自分のフォルダ" className="space-y-1 text-xs">
            <button
              type="button"
              onClick={() => select('')}
              aria-current={selectedSlug === '' ? 'true' : undefined}
              className={`flex w-full items-center rounded-md px-2 py-1.5 text-left transition-colors ${
                selectedSlug === ''
                  ? 'bg-blue-500/10 text-blue-300'
                  : 'text-neutral-300 hover:bg-neutral-900 hover:text-neutral-100'
              }`}
            >
              すべての自分の文書
            </button>

            {status === 'loading' && (
              <p className="px-2 py-1.5 text-fg-subtle">読み込み中...</p>
            )}

            {status === 'error' && (
              <div className="space-y-1 px-2 py-1.5 text-neutral-400">
                <p>フォルダを読み込めませんでした。</p>
                <button
                  type="button"
                  onClick={onRetry}
                  className="text-blue-400 hover:underline"
                >
                  もう一度読み込む
                </button>
              </div>
            )}

            {status === 'loaded' && rows.length === 0 && (
              <p className="px-2 py-1.5 text-fg-subtle">
                フォルダはまだありません。
              </p>
            )}

            {rows.length > 0 && (
              <ul className="space-y-0.5">
                {rows.map((row) => {
                  const selected = row.slug === selectedSlug;
                  return (
                    <li
                      key={row.id}
                      className="flex items-center"
                      style={{ paddingLeft: row.depth * INDENT_PX }}
                    >
                      {row.hasChildren ? (
                        <button
                          type="button"
                          onClick={() => onToggle(row.id)}
                          aria-expanded={row.expanded}
                          aria-label={`${row.title}を${row.expanded ? '閉じる' : '開く'}`}
                          className="inline-flex size-5 shrink-0 items-center justify-center text-neutral-400 hover:text-neutral-100"
                        >
                          <ChevronRightIcon
                            className={`size-3 transition-transform ${
                              row.expanded ? 'rotate-90' : ''
                            }`}
                          />
                        </button>
                      ) : (
                        <span className="inline-block size-5 shrink-0" />
                      )}
                      <button
                        type="button"
                        onClick={() => select(row.slug)}
                        aria-current={selected ? 'true' : undefined}
                        className={`flex min-w-0 flex-1 items-center gap-1.5 rounded-md p-1.5 text-left transition-colors ${
                          selected
                            ? 'bg-blue-500/10 text-blue-300'
                            : 'text-neutral-300 hover:bg-neutral-900 hover:text-neutral-100'
                        }`}
                      >
                        <FolderIcon className="size-3.5 shrink-0 text-neutral-500" />
                        <span className="min-w-0 flex-1 truncate">
                          {row.title}
                        </span>
                        <span
                          className="shrink-0 font-mono text-[11px] text-fg-subtle"
                          title="このフォルダの、公開中で期限内の文書の数です。ほかの投稿者の文書を含み、期限が切れた自分の文書は数えないため、一覧の件数と合わない場合があります。"
                        >
                          {row.documentCount}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            <button
              type="button"
              onClick={onCreateFolder}
              className="flex w-full items-center rounded-md px-2 py-1.5 text-left text-neutral-400 transition-colors hover:bg-neutral-900 hover:text-neutral-100"
            >
              ＋ 新しいフォルダ
            </button>
          </nav>
        );
      }}
    </NarrowDisclosure>
  );
};
