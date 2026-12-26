import { useEffect, useMemo, useRef, useState, type FC } from 'react';
import {
  MAX_TAG_COUNT_LIMIT,
  MAX_TAGS_PER_FOLDER,
  type TagCountResponse,
} from '@patto-md/shared';
import { fetchTagCounts } from '../../../lib/api';
import { removeFolderTag } from '../../../lib/api/folderAdmin';
import { clearTagCandidates } from '../../../lib/documents/tagCandidateCache';
import { useAsyncResource } from '../../../lib/ui/useAsyncResource';
import { isFocusLost, useFocusRequest } from '../../../lib/ui/useFocusRequest';
import { TOUCH_TARGET_CLASS } from '../../ui/classes';

/** フォルダのタグの管理の `props` 定義。 */
export interface FolderTagManagerProps {
  /** 管理するフォルダの slug。 */
  slug: string;
  /** 管理するフォルダの名前。削除の確認の文に示す。 */
  title: string;
  /** フォルダのタグの種類の上限。未設定 (`null`) なら既定の上限を使う。 */
  tagLimit: number | null;
  /** 接続先 API のベース URL。 */
  apiBaseUrl: string;
  /** タグの削除に成功したときに呼ぶ。引数は、削除したタグと、外した文書の件数。 */
  onRemoved?: (tag: string, removedCount: number) => void;
}

/** タグの件数の 1 件。 */
type TagCountItem = TagCountResponse['items'][number];

/** 読み込めていない間に使う、空の一覧。 */
const NO_ITEMS: TagCountItem[] = [];

/**
 * フォルダと子孫の文書に使われているタグの管理。
 *
 * タグの使用中の種類数と上限をメーターで示し、タグを検索して、件数を見ながら削除できる。
 * 削除は、フォルダと子孫のすべての文書からタグを外す操作で、確認を挟む。絞り込みの操作は、ここには置かない。
 */
export const FolderTagManager: FC<FolderTagManagerProps> = ({
  slug,
  title,
  tagLimit,
  apiBaseUrl,
  onRemoved,
}) => {
  const { state, retry } = useAsyncResource(
    JSON.stringify([slug, apiBaseUrl]),
    async () => {
      const result = await fetchTagCounts({
        folder: slug,
        descendants: true,
        limit: MAX_TAG_COUNT_LIMIT,
        baseUrl: apiBaseUrl,
      });
      return result.data.items;
    },
  );
  const [search, setSearch] = useState('');
  const [pendingRemoval, setPendingRemoval] = useState<string | null>(null);
  const [isRemoving, setIsRemoving] = useState(false);
  const [removalError, setRemovalError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);

  // 削除の確認を出したら、誤って確定しないよう「取り消す」へフォーカスを移す。
  useEffect(() => {
    if (pendingRemoval !== null) cancelButtonRef.current?.focus();
  }, [pendingRemoval]);

  const requestFocus = useFocusRequest();
  /** 確認を開いた「削除」。確認を取り消したときの、フォーカスの戻し先。 */
  const removeButtonRef = useRef<HTMLButtonElement>(null);
  const confirmButtonRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const retryButtonRef = useRef<HTMLButtonElement>(null);
  /** 操作の後の、一覧の取り直しを待っているか。 */
  const isReloadAwaitedRef = useRef(false);

  // 取り直しの間は一覧ごと消えるため、終わってから、検索の欄か「再試行」へフォーカスを移す。
  useEffect(() => {
    if (!isReloadAwaitedRef.current || state.status === 'loading') return;
    isReloadAwaitedRef.current = false;
    if (isFocusLost()) {
      (searchInputRef.current ?? retryButtonRef.current)?.focus();
    }
  }, [state.status]);

  /** 一覧を取り直し、終わったらフォーカスを移す。 */
  const reload = () => {
    isReloadAwaitedRef.current = true;
    retry();
  };

  const limit = tagLimit ?? MAX_TAGS_PER_FOLDER;
  const items = state.status === 'loaded' ? state.data : NO_ITEMS;
  /** 取得の上限で打ち切られていて、実際の種類数がこれ以上のときは真。 */
  const isTruncated = items.length >= MAX_TAG_COUNT_LIMIT;
  const used = items.length;
  const ratio = limit > 0 ? Math.min(used / limit, 1) : 1;

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return items.filter(
      (item) => !needle || item.tag.toLowerCase().includes(needle),
    );
  }, [items, search]);

  const handleConfirm = async () => {
    if (pendingRemoval === null || isRemoving) return;
    const tag = pendingRemoval;
    setIsRemoving(true);
    setRemovalError(null);
    try {
      const result = await removeFolderTag(slug, tag, apiBaseUrl);
      clearTagCandidates();
      setPendingRemoval(null);
      setNotice(
        `タグ「${tag}」を、${result.removedCount} 件の文書から外しました。`,
      );
      onRemoved?.(tag, result.removedCount);
      reload();
    } catch (error) {
      setRemovalError(
        error instanceof Error && error.message
          ? error.message
          : 'タグの削除に失敗しました。',
      );
      requestFocus(() => confirmButtonRef.current);
    } finally {
      setIsRemoving(false);
    }
  };

  return (
    <div className="space-y-3 border-t border-line pt-4">
      <div>
        <h3 className="text-xs font-semibold text-fg">タグの管理</h3>
        <p className="mt-1 text-xs text-fg-subtle">
          タグの削除は、「変更を保存」を押さなくても、すぐに反映されます。
        </p>
      </div>

      {notice && (
        <p role="status" className="text-xs text-success">
          {notice}
        </p>
      )}

      {state.status === 'loading' && (
        <p role="status" className="text-xs text-fg-subtle">
          タグの一覧を読み込んでいます。
        </p>
      )}
      {state.status === 'error' && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-surface border border-danger/40 bg-danger/10 p-3 text-xs text-danger"
        >
          <span>
            {state.error instanceof Error && state.error.message
              ? state.error.message
              : 'タグの一覧の取得に失敗しました。'}
          </span>
          <button
            ref={retryButtonRef}
            type="button"
            onClick={reload}
            className={`shrink-0 rounded-control border border-line-strong px-2 py-1 text-fg hover:bg-surface-strong ${TOUCH_TARGET_CLASS}`}
          >
            再試行
          </button>
        </div>
      )}

      {state.status === 'loaded' && (
        <>
          <div>
            <div className="flex items-center justify-between text-xs text-neutral-400">
              <span>使用中のタグの種類</span>
              <span>
                {used}
                {isTruncated ? ' 以上' : ''} / {limit}
              </span>
            </div>
            <div
              role="progressbar"
              aria-label="タグの種類の使用状況"
              aria-valuemin={0}
              aria-valuemax={limit}
              aria-valuenow={Math.min(used, limit)}
              className="mt-1 h-1.5 overflow-hidden rounded-full bg-neutral-800"
            >
              <div
                className={`h-full ${ratio >= 1 ? 'bg-red-500' : ratio >= 0.8 ? 'bg-amber-500' : 'bg-blue-500'}`}
                style={{ width: `${Math.round(ratio * 100)}%` }}
              />
            </div>
            {isTruncated && (
              <p className="mt-1 text-xs text-fg-subtle">
                件数の多い {MAX_TAG_COUNT_LIMIT}{' '}
                種類まで表示しています。検索は、表示中のタグの中だけを探します。
              </p>
            )}
            <p className="mt-1 text-xs text-fg-subtle">
              一覧と種類数には、公開中で期限内の文書のタグだけを数えます。パスコードで保護された文書や、期限を過ぎた文書にだけあるタグは載りませんが、上限の判定には数えます。
            </p>
          </div>

          {pendingRemoval !== null && (
            <div
              role="alertdialog"
              aria-label="タグの削除の確認"
              className="space-y-2 rounded-surface border border-danger/40 bg-danger/10 p-3 text-xs text-fg"
            >
              <p>
                タグ「{pendingRemoval}」を、フォルダ「{title}
                」と、その子フォルダのすべての文書から外します。元に戻せません。
              </p>
              {removalError && (
                <p role="alert" className="text-danger">
                  {removalError}
                </p>
              )}
              <div className="flex justify-end gap-2">
                <button
                  ref={cancelButtonRef}
                  type="button"
                  onClick={() => {
                    setPendingRemoval(null);
                    requestFocus(() => removeButtonRef.current);
                  }}
                  disabled={isRemoving}
                  className={`rounded-control border border-line-strong px-2.5 py-1 text-fg hover:bg-surface-strong disabled:opacity-50 ${TOUCH_TARGET_CLASS}`}
                >
                  取り消す
                </button>
                <button
                  ref={confirmButtonRef}
                  type="button"
                  onClick={handleConfirm}
                  disabled={isRemoving}
                  className={`rounded-control bg-danger-solid px-2.5 py-1 font-medium text-white hover:bg-danger-solid-hover disabled:opacity-50 ${TOUCH_TARGET_CLASS}`}
                >
                  {isRemoving ? '削除しています...' : '削除する'}
                </button>
              </div>
            </div>
          )}

          <input
            ref={searchInputRef}
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              // 設定のフォームの中にあるため、Enter で設定の保存が実行されないようにする。
              if (event.key === 'Enter') event.preventDefault();
            }}
            placeholder="タグを探す"
            aria-label="タグを探す"
            className={`w-full rounded-control border border-line-strong bg-surface px-2.5 py-1.5 text-xs text-fg outline-focus placeholder:text-fg-subtle focus-visible:outline-2 ${TOUCH_TARGET_CLASS}`}
          />

          {visible.length === 0 ? (
            <p className="text-xs text-fg-subtle">
              {items.length === 0
                ? 'このフォルダと下の階層の文書に、タグはありません。'
                : '一致するタグがありません。'}
            </p>
          ) : (
            <ul className="max-h-64 divide-y divide-line overflow-y-auto rounded-surface border border-line">
              {visible.map((item) => (
                <li
                  key={item.tag}
                  className="flex items-center justify-between gap-3 px-3 py-1.5 text-xs"
                >
                  <span className="truncate text-fg">{item.tag}</span>
                  <span className="flex shrink-0 items-center gap-3">
                    <span className="text-fg-subtle">{item.count}</span>
                    <button
                      type="button"
                      onClick={(event) => {
                        removeButtonRef.current = event.currentTarget;
                        setPendingRemoval(item.tag);
                        setRemovalError(null);
                        setNotice(null);
                      }}
                      disabled={isRemoving}
                      aria-label={`タグ「${item.tag}」を削除`}
                      className={`text-xs text-fg-muted hover:text-danger disabled:opacity-40 max-sm:min-w-11 pointer-coarse:min-w-11 ${TOUCH_TARGET_CLASS}`}
                    >
                      削除
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
};
