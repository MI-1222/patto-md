import { useEffect, useRef, useState, type FC } from 'react';
import type { FolderSummary } from '@patto-md/shared';
import type { TreeFolder } from '../../lib/folders/folderTree';
import {
  buildFolderPath,
  describeFolderCounts,
  FOLDER_VISIBILITY_LABELS,
} from '../../lib/folders/folderView';
import { CheckIcon, CopyIcon } from '../svg/ActionIcons';

/** フォルダの見出しの `props` 定義。 */
export interface FolderHeaderProps {
  /** ページのフォルダより上の祖先。最上位から親の順。リンクにする。 */
  ancestors: FolderSummary[];
  /** ツリーの根から、選んでいるフォルダまでの経路。最後が選んでいるフォルダ。 */
  path: TreeFolder[];
  /** 経路の途中のフォルダを押したときに、そのフォルダを選ぶ。 */
  onSelectFolder: (folderId: string) => void;
}

/** コピー完了の表示を保つ時間(ミリ秒)。 */
const COPIED_FEEDBACK_MS = 2000;

/**
 * フォルダの見出し。パンくずと、リンクのコピー、公開範囲などの小さなチップを出す。
 *
 * パンくずは `フォルダ / 親 / このフォルダ` の形で、ページのフォルダより上は別のページへのリンク、
 * ページのフォルダから下は、ツリーの選択を切り替えるボタンにする。
 * 説明文は目立たせないため、ここには出さない(ツリーの行にカーソルを重ねたときだけ出す)。
 */
export const FolderHeader: FC<FolderHeaderProps> = ({
  ancestors,
  path,
  onSelectFolder,
}) => {
  const selected = path[path.length - 1];
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>(
    'idle',
  );
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** 最新の選択と、表示中かどうか。コピーの完了待ちの間に変わった場合に、結果を捨てるために持つ。 */
  const latestSelectedIdRef = useRef<string | undefined>(undefined);
  const mountedRef = useRef(false);
  latestSelectedIdRef.current = selected?.id;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  /** 選んでいるフォルダが変わったら、前のフォルダのコピーの結果は消す。 */
  const selectedId = selected?.id;
  useEffect(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    setCopyState('idle');
  }, [selectedId]);

  if (!selected) return null;

  const handleCopy = async () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    const requestedId = selected.id;
    let result: 'copied' | 'failed';
    try {
      await navigator.clipboard.writeText(
        `${window.location.origin}${buildFolderPath(selected.slug)}`,
      );
      result = 'copied';
    } catch {
      result = 'failed';
    }
    if (!mountedRef.current || latestSelectedIdRef.current !== requestedId) {
      return;
    }
    setCopyState(result);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(
      () => setCopyState('idle'),
      COPIED_FEEDBACK_MS,
    );
  };

  const counts = describeFolderCounts(selected);

  return (
    <header className="space-y-2">
      <div className="flex items-center gap-2">
        <nav aria-label="パンくず" className="min-w-0">
          <ol className="flex flex-wrap items-center gap-x-1.5 text-sm text-neutral-400">
            <li>フォルダ</li>
            {ancestors.map((ancestor) => (
              <li key={ancestor.id} className="flex items-center gap-1.5">
                <span aria-hidden="true">/</span>
                <a
                  href={buildFolderPath(ancestor.slug)}
                  className="hover:text-blue-300"
                >
                  {ancestor.title}
                </a>
              </li>
            ))}
            {path.slice(0, -1).map((folder) => (
              <li key={folder.id} className="flex items-center gap-1.5">
                <span aria-hidden="true">/</span>
                <button
                  type="button"
                  onClick={() => onSelectFolder(folder.id)}
                  className="hover:text-blue-300"
                >
                  {folder.title}
                </button>
              </li>
            ))}
            <li className="flex items-center gap-1.5">
              <span aria-hidden="true">/</span>
              <h1
                aria-current="page"
                className="text-base font-semibold text-neutral-100"
              >
                {selected.title}
              </h1>
            </li>
          </ol>
        </nav>
        <button
          type="button"
          onClick={handleCopy}
          aria-label="このフォルダのリンクをコピー"
          title="リンクをコピー"
          className="inline-flex size-7 shrink-0 items-center justify-center rounded text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100"
        >
          {copyState === 'copied' ? (
            <CheckIcon className="size-4 text-green-400" />
          ) : (
            <CopyIcon className="size-4" />
          )}
        </button>
        <span role="status" className="text-xs text-neutral-400">
          {copyState === 'copied' && 'リンクをコピーしました。'}
          {copyState === 'failed' && 'コピーに失敗しました。'}
        </span>
      </div>
      <ul className="flex flex-wrap items-center gap-2 text-xs">
        <li className="rounded border border-neutral-700 px-2 py-0.5 text-neutral-300">
          {FOLDER_VISIBILITY_LABELS[selected.effectiveVisibility]}
        </li>
        {selected.acceptSubmissions && (
          <li className="rounded border border-emerald-700 px-2 py-0.5 text-emerald-300">
            投稿受付中
          </li>
        )}
        {counts && <li className="text-neutral-500">{counts}</li>}
      </ul>
    </header>
  );
};
