import { useEffect, type FC } from 'react';
import type { FolderSummary } from '@patto-md/shared';
import type { TreeFolder } from '../../../lib/folders/folderTree';
import {
  buildFolderPath,
  describeFolderCounts,
  FOLDER_VISIBILITY_LABELS,
} from '../../../lib/folders/folderView';
import { useTransientValue } from '../../../lib/ui/useTransientValue';
import { CheckIcon, CopyIcon } from '../../svg/ActionIcons';
import { useLatest } from '../../../lib/ui/useLatest';
import { TOUCH_TARGET_CLASS } from '../../ui/classes';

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
  /** 所有者向けの、自分のフォルダの一覧へ戻るリンクの遷移先。省くと、リンクを出さない。 */
  ownedListHref?: string;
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

/** フォルダの名前の見出しの ID。解錠した後やフォルダを選んだ後の、フォーカスの移動先にする。 */
export const FOLDER_HEADING_ID = 'folder-heading';

/** コピー完了の表示を保つ時間(ミリ秒)。 */
const COPIED_FEEDBACK_MS = 2000;

/**
 * フォルダの見出し。パンくず、名前、説明文、リンクのコピー、公開範囲などの小さなチップを出す。
 *
 * パンくずは `フォルダ / 親` の形で、選んでいるフォルダの祖先を並べる。
 * ページのフォルダより上は別のページへのリンク、ページのフォルダから下は、ツリーの選択を切り替えるボタンにする。
 */
export const FolderHeader: FC<FolderHeaderProps> = ({
  ancestors,
  path,
  onSelectFolder,
  manageActions,
  ownedListHref,
}) => {
  const selected = path[path.length - 1];
  const {
    value: copyResult,
    show: showCopyResult,
    clear: clearCopyResult,
  } = useTransientValue<'copied' | 'failed'>(COPIED_FEEDBACK_MS);
  const copyState = copyResult ?? 'idle';

  /** 最新の選択。コピーの完了待ちの間に変わった場合に、結果を捨てるために持つ。 */
  const latestSelectedIdRef = useLatest(selected?.id);

  /** 選んでいるフォルダが変わったら、前のフォルダのコピーの結果は消す。 */
  const selectedId = selected?.id;
  useEffect(() => {
    clearCopyResult();
  }, [selectedId, clearCopyResult]);

  if (!selected) return null;

  const handleCopy = async () => {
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
    if (latestSelectedIdRef.current !== requestedId) {
      return;
    }
    showCopyResult(result);
  };

  return (
    <header className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm">
        <nav aria-label="パンくず" className="min-w-0">
          <ol className="flex flex-wrap items-center gap-x-1.5 text-fg-muted">
            <li>フォルダ</li>
            {ancestors.map((ancestor) => (
              <li key={ancestor.id} className="flex items-center gap-1.5">
                <span aria-hidden="true">/</span>
                <a
                  href={buildFolderPath(ancestor.slug)}
                  className="wrap-anywhere hover:text-accent"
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
                  className="text-left wrap-anywhere hover:text-accent"
                >
                  {folder.title}
                </button>
              </li>
            ))}
          </ol>
        </nav>
        {ownedListHref && (
          <a
            href={ownedListHref}
            className="inline-flex items-center text-fg-muted underline underline-offset-2 hover:text-accent max-sm:min-h-11 pointer-coarse:min-h-11"
          >
            自分のフォルダの一覧へ戻る
          </a>
        )}
      </div>
      <div className="flex items-center gap-2">
        <h1
          id={FOLDER_HEADING_ID}
          tabIndex={-1}
          className="min-w-0 text-2xl font-bold tracking-tight wrap-anywhere text-heading outline-none sm:text-3xl"
        >
          {selected.title}
        </h1>
        <button
          type="button"
          onClick={handleCopy}
          aria-label="このフォルダのリンクをコピー"
          title="リンクをコピー"
          className="inline-flex size-7 shrink-0 items-center justify-center rounded-control text-fg-muted hover:bg-surface-strong hover:text-fg max-sm:size-11 pointer-coarse:size-11"
        >
          {copyState === 'copied' ? (
            <CheckIcon className="size-4 text-success" />
          ) : (
            <CopyIcon className="size-4" />
          )}
        </button>
        <span role="status" className="text-xs text-fg-muted">
          {copyState === 'copied' && 'リンクをコピーしました。'}
          {copyState === 'failed' && 'コピーに失敗しました。'}
        </span>
      </div>
      {selected.description?.trim() && (
        <p className="text-sm leading-relaxed wrap-anywhere whitespace-pre-line text-fg-muted">
          {selected.description}
        </p>
      )}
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
              className={`rounded-control border border-line-strong px-2.5 py-1 text-fg hover:bg-surface-strong ${TOUCH_TARGET_CLASS}`}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <ul className="flex flex-wrap items-center gap-2 text-xs">
        <li className="rounded-sm border border-line-strong px-2 py-0.5 text-fg-muted">
          {FOLDER_VISIBILITY_LABELS[selected.effectiveVisibility]}
        </li>
        {selected.acceptSubmissions && (
          <li className="rounded-sm border border-success/40 px-2 py-0.5 text-success">
            投稿受付中
          </li>
        )}
        <li className="text-fg-subtle">{describeFolderCounts(selected)}</li>
      </ul>
    </header>
  );
};
