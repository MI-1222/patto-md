import { useEffect, useRef, useState, type FC } from 'react';
import type { FolderSummary } from '@patto-md/shared';
import type { TreeFolder } from '../../../lib/folders/folderTree';
import {
  buildFolderPath,
  describeFolderCounts,
  FOLDER_VISIBILITY_LABELS,
} from '../../../lib/folders/folderView';
import { CheckIcon, CopyIcon } from '../../svg/ActionIcons';

/** フォルダの見出しの `props` 定義。 */
export interface FolderHeaderProps {
  /** ページのフォルダより上の祖先。最上位から親の順。リンクにする。 */
  ancestors: FolderSummary[];
  /** ツリーの根から、選んでいるフォルダまでの経路。最後が選んでいるフォルダ。 */
  path: TreeFolder[];
  /** 経路の途中のフォルダを押したときに、そのフォルダを選ぶ。 */
  onSelectFolder: (folderId: string) => void;
  /** 所有者向けの管理の操作。省くと、操作のボタンを出さない。 */
  manageActions?: FolderManageActions;
}

/** 選んでいるフォルダに対する、所有者向けの管理の操作。渡した操作のボタンだけを出す。 */
export interface FolderManageActions {
  /** 選んでいるフォルダの下に、子フォルダを作る画面を開く。 */
  onCreateChild?: () => void;
  /** 選んでいるフォルダを、別の親の下へ移す画面を開く。 */
  onMove?: () => void;
  /** 選んでいるフォルダの設定を開く。 */
  onOpenSettings?: () => void;
}

/**
 * 管理の操作を、ボタンの並びにする。
 *
 * @param actions - 管理の操作。
 * @returns 表示名と押したときの処理の並び。
 */
function manageButtons(
  actions: FolderManageActions,
): { label: string; onClick: () => void }[] {
  const buttons: { label: string; onClick: (() => void) | undefined }[] = [
    { label: '子フォルダを作成', onClick: actions.onCreateChild },
    { label: '移動', onClick: actions.onMove },
    { label: '設定', onClick: actions.onOpenSettings },
  ];
  return buttons.flatMap(({ label, onClick }) =>
    onClick ? [{ label, onClick }] : [],
  );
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
  manageActions,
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
      {manageActions && manageButtons(manageActions).length > 0 && (
        <div
          role="group"
          aria-label="フォルダの管理"
          className="flex flex-wrap items-center gap-2 text-xs"
        >
          {manageButtons(manageActions).map(({ label, onClick }) => (
            <button
              key={label}
              type="button"
              onClick={onClick}
              className="rounded border border-neutral-700 px-2.5 py-1 text-neutral-200 hover:bg-neutral-800"
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <ul className="flex flex-wrap items-center gap-2 text-xs">
        <li className="rounded border border-neutral-700 px-2 py-0.5 text-neutral-300">
          {FOLDER_VISIBILITY_LABELS[selected.effectiveVisibility]}
        </li>
        {selected.acceptSubmissions && (
          <li className="rounded border border-emerald-700 px-2 py-0.5 text-emerald-300">
            投稿受付中
          </li>
        )}
        <li className="text-neutral-500">{describeFolderCounts(selected)}</li>
      </ul>
    </header>
  );
};
