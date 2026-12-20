import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FC,
} from 'react';
import {
  MAX_TAG_COUNT_LIMIT,
  MAX_TAGS_PER_FOLDER,
  type TagCountResponse,
} from '@patto-md/shared';
import { fetchTagCounts } from '../../../lib/api';
import { removeFolderTag } from '../../../lib/api/folderAdmin';
import { clearTagCandidates } from '../../../lib/documents/tagCandidateCache';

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

/** 件数の取得の状態。 */
type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; items: TagCountItem[] };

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
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [search, setSearch] = useState('');
  const [pendingRemoval, setPendingRemoval] = useState<string | null>(null);
  const [isRemoving, setIsRemoving] = useState(false);
  const [removalError, setRemovalError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);

  const load = useCallback(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    fetchTagCounts({
      folder: slug,
      descendants: true,
      limit: MAX_TAG_COUNT_LIMIT,
      baseUrl: apiBaseUrl,
    }).then(
      (result) => {
        if (!cancelled) setState({ status: 'ready', items: result.data.items });
      },
      (error: unknown) => {
        if (cancelled) return;
        setState({
          status: 'error',
          message:
            error instanceof Error && error.message
              ? error.message
              : 'タグの一覧の取得に失敗しました。',
        });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [slug, apiBaseUrl]);

  useEffect(() => load(), [load]);

  // 削除の確認を出したら、誤って確定しないよう「取り消す」へフォーカスを移す。
  useEffect(() => {
    if (pendingRemoval !== null) cancelButtonRef.current?.focus();
  }, [pendingRemoval]);

  const limit = tagLimit ?? MAX_TAGS_PER_FOLDER;
  const items = state.status === 'ready' ? state.items : [];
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
      load();
    } catch (error) {
      setRemovalError(
        error instanceof Error && error.message
          ? error.message
          : 'タグの削除に失敗しました。',
      );
    } finally {
      setIsRemoving(false);
    }
  };

  return (
    <div className="space-y-3">
      <h3 className="text-xs font-semibold text-neutral-300">タグの管理</h3>

      {notice && (
        <p role="status" className="text-xs text-emerald-400">
          {notice}
        </p>
      )}

      {state.status === 'loading' && (
        <p role="status" className="text-xs text-neutral-500">
          タグの一覧を読み込んでいます。
        </p>
      )}
      {state.status === 'error' && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-lg border border-red-500/20 bg-red-500/10 p-3 text-xs text-red-300"
        >
          <span>{state.message}</span>
          <button
            type="button"
            onClick={load}
            className="shrink-0 rounded bg-red-500/20 px-2 py-1 hover:bg-red-500/30"
          >
            再試行
          </button>
        </div>
      )}

      {state.status === 'ready' && (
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
              <p className="mt-1 text-[11px] text-neutral-500">
                件数の多い {MAX_TAG_COUNT_LIMIT}{' '}
                種類まで表示しています。検索は、表示中のタグの中だけを探します。
              </p>
            )}
            <p className="mt-1 text-[11px] text-neutral-500">
              一覧と種類数には、公開中で期限内の文書のタグだけを数えます。パスコードで保護された文書や、期限を過ぎた文書にだけあるタグは載りませんが、上限の判定には数えます。
            </p>
          </div>

          {pendingRemoval !== null && (
            <div
              role="alertdialog"
              aria-label="タグの削除の確認"
              className="space-y-2 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200"
            >
              <p>
                タグ「{pendingRemoval}」を、フォルダ「{title}
                」と、その子フォルダのすべての文書から外します。元に戻せません。
              </p>
              {removalError && (
                <p role="alert" className="text-red-300">
                  {removalError}
                </p>
              )}
              <div className="flex justify-end gap-2">
                <button
                  ref={cancelButtonRef}
                  type="button"
                  onClick={() => setPendingRemoval(null)}
                  disabled={isRemoving}
                  className="rounded border border-neutral-700 px-2.5 py-1 text-neutral-300 hover:bg-neutral-800 disabled:opacity-50"
                >
                  取り消す
                </button>
                <button
                  type="button"
                  onClick={handleConfirm}
                  disabled={isRemoving}
                  className="rounded bg-red-600 px-2.5 py-1 font-medium text-white hover:bg-red-500 disabled:opacity-50"
                >
                  {isRemoving ? '削除しています...' : '削除する'}
                </button>
              </div>
            </div>
          )}

          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              // 設定のフォームの中にあるため、Enter で設定の保存が実行されないようにする。
              if (event.key === 'Enter') event.preventDefault();
            }}
            placeholder="タグを探す"
            aria-label="タグを探す"
            className="w-full rounded-lg border border-neutral-700 bg-neutral-900 px-2.5 py-1.5 text-xs text-neutral-200 placeholder:text-neutral-500 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none"
          />

          {visible.length === 0 ? (
            <p className="text-xs text-neutral-500">
              {items.length === 0
                ? 'このフォルダと子孫の文書に、タグはありません。'
                : '一致するタグがありません。'}
            </p>
          ) : (
            <ul className="max-h-64 divide-y divide-neutral-800/60 overflow-y-auto rounded-lg border border-neutral-800">
              {visible.map((item) => (
                <li
                  key={item.tag}
                  className="flex items-center justify-between gap-3 px-3 py-1.5 text-xs"
                >
                  <span className="truncate text-neutral-200">{item.tag}</span>
                  <span className="flex shrink-0 items-center gap-3">
                    <span className="text-neutral-500">{item.count}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setPendingRemoval(item.tag);
                        setRemovalError(null);
                        setNotice(null);
                      }}
                      disabled={isRemoving}
                      aria-label={`タグ「${item.tag}」を削除`}
                      className="text-[11px] text-neutral-500 hover:text-red-400 disabled:opacity-40"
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
