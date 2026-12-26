import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type FC,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  MAX_TAG_COUNT_LIMIT,
  MAX_TAG_FILTER_TERMS,
  PUBLIC_TAG_COUNT_RECENT_DOCUMENTS,
  type TagCountResponse,
} from '@patto-md/shared';
import { fetchTagCounts } from '../../lib/api/client';
import { removeFolderTag } from '../../lib/api/folderAdmin';
import {
  EMPTY_TAG_FILTER,
  canAddTagChip,
  checkTagExpression,
  errorColumn,
  isTagFilterActive,
  type TagFilterState,
} from '../../lib/documents/tagFilter';
import {
  createTagFilterDraft,
  tagFilterDraftReducer,
  type TagFilterTab,
} from '../../lib/documents/tagFilterDraft';
import {
  clearTagCandidates,
  getTagCandidates,
  type TagCandidateScope,
} from '../../lib/documents/tagCandidateCache';
import { useFocusRequest } from '../../lib/ui/useFocusRequest';
import { useNativeDialog } from '../../lib/ui/useNativeDialog';
import { TOUCH_TARGET_CLASS } from '../ui/classes';
import { Tabs } from '../ui/Tabs';
import { TagRemovalConfirm } from './TagRemovalConfirm';
import { CloseSvg } from '../svg';

/** タグの絞り込みのモーダルの `props` 定義。 */
export interface TagFilterModalProps {
  /** 開いた時点の絞り込みの状態。 */
  initial: TagFilterState;
  /** 候補を数える範囲。 */
  scope: TagCandidateScope;
  /** APIベースURL。 */
  apiBaseUrl?: string;
  /** 「適用」または「解除」を押したときに、新しい状態を渡す。 */
  onApply: (next: TagFilterState) => void;
  /** 適用せずに閉じたときに呼ぶ。 */
  onClose: () => void;
  /**
   * 各タグの「削除」を出すための設定。省略した場合は、削除を出さない。
   * フォルダの所有者が、フォルダを範囲にしたときだけ渡す。
   */
  removal?: TagRemovalOptions;
}

/** タグの削除の設定。 */
export interface TagRemovalOptions {
  /** タグを削除するフォルダの slug。 */
  folderSlug: string;
  /** タグを削除するフォルダの名前。確認の文に示す。 */
  folderTitle: string;
  /** タグを削除したときに呼ぶ。件数の再取得は、このモーダルが行う。 */
  onRemoved: (tag: string, removedCount: number) => void;
}

/** タブの要素の `id` の接頭辞。 */
const TAB_ID_PREFIX = 'tag-filter-tab-';
/** タブの内容の領域の `id`。 */
const TAB_PANEL_ID = 'tag-filter-tab-panel';

/** 候補の並び順。 */
type SortOrder = 'count' | 'name';

/** 候補の取得状態。 */
type CandidateState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: TagCountResponse };

/** タグの絞り込みのモーダルの題名の要素 ID。 */
const TITLE_ID = 'tag-filter-modal-title';

/**
 * タグの絞り込みのモーダル。
 *
 * 「選んで絞り込む」(AND のチップ)と、「式で絞り込む」(OR、括弧、除外を含む詳細設定)の 2 つのタブを持つ。
 * 候補はモーダルを開いたときに 1 回だけ取得し、入力中は通信しない。式は手元で構文を検査し、誤りの位置を示す。
 * 呼び出し側は、開くときだけ描画する(描画のたびに状態を初期化し、`<dialog>` を開く)。
 */
export const TagFilterModal: FC<TagFilterModalProps> = ({
  initial,
  scope,
  apiBaseUrl,
  onApply,
  onClose,
  removal,
}) => {
  /** 削除の確認を求めているタグ。 */
  const [pendingRemoval, setPendingRemoval] = useState<string | null>(null);
  const [isRemoving, setIsRemoving] = useState(false);
  const [removalError, setRemovalError] = useState<string | null>(null);
  const [{ tab, chips, expression, isExpressionDerived }, dispatch] =
    useReducer(tagFilterDraftReducer, initial, createTagFilterDraft);
  const [search, setSearch] = useState('');
  const [sortOrder, setSortOrder] = useState<SortOrder>('count');
  const [candidates, setCandidates] = useState<CandidateState>({
    status: 'loading',
  });

  // 削除の通信中は、閉じない。閉じると、削除の結果を呼び出し側へ伝えられなくなる。
  const { dialogRef, dialogProps } = useNativeDialog(true, isRemoving);
  /**
   * 削除の確認の「取り消す」。確認を出したときと、対象のタグが替わったときにフォーカスを移す。
   * タブの往復で確認が作り直されても移さないよう、effect はこのコンポーネントに置く。
   */
  const cancelRemovalRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (pendingRemoval !== null) cancelRemovalRef.current?.focus();
  }, [pendingRemoval]);

  const requestFocus = useFocusRequest();
  /** 確認を開いた「削除」。確認を取り消したときの、フォーカスの戻し先。 */
  const removeButtonRef = useRef<HTMLButtonElement>(null);
  /** 確認の「削除する」。失敗したときの、フォーカスの戻し先。 */
  const confirmRemovalRef = useRef<HTMLButtonElement>(null);
  /** 「タグを探す」の欄。削除した後の、フォーカスの移動先。 */
  const searchInputRef = useRef<HTMLInputElement>(null);

  /** 削除の確認を閉じる。 */
  const handleCancelRemoval = () => {
    setPendingRemoval(null);
    requestFocus(() => removeButtonRef.current);
  };

  /** 範囲の候補を、覚えていなければ 1 回だけ取得する。 */
  const loadCandidates = useCallback(() => {
    setCandidates({ status: 'loading' });
    getTagCandidates(scope, async () => {
      const result = await fetchTagCounts({
        ...scope,
        limit: MAX_TAG_COUNT_LIMIT,
        baseUrl: apiBaseUrl,
      });
      return result.data;
    }).then(
      (data) => setCandidates({ status: 'ready', data }),
      (error: unknown) =>
        setCandidates({
          status: 'error',
          message:
            error instanceof Error
              ? error.message
              : 'タグの件数の取得に失敗しました。',
        }),
    );
    // `scope` はオブジェクトのため、中身を依存に展開する。
  }, [scope.mine, scope.folder, scope.descendants, apiBaseUrl]);

  useEffect(() => {
    loadCandidates();
  }, [loadCandidates]);

  /** 検索語と並び順を適用した候補。 */
  const visibleCandidates = useMemo(() => {
    if (candidates.status !== 'ready') return [];
    const needle = search.trim().toLowerCase();
    const matched = candidates.data.items.filter(
      (item) => !needle || item.tag.toLowerCase().includes(needle),
    );
    if (sortOrder === 'name') {
      return [...matched].sort((a, b) => a.tag.localeCompare(b.tag, 'ja'));
    }
    return matched;
  }, [candidates, search, sortOrder]);

  /** 確認したタグを、フォルダと子孫のすべての文書から外す。 */
  const handleConfirmRemoval = async () => {
    if (!removal || pendingRemoval === null || isRemoving) return;
    const tag = pendingRemoval;
    setIsRemoving(true);
    setRemovalError(null);
    try {
      const result = await removeFolderTag(removal.folderSlug, tag, apiBaseUrl);
      // 選んでいたタグが消えるため、選択から外す。候補は、取り直す。
      dispatch({ type: 'tagRemoved', tag });
      setPendingRemoval(null);
      clearTagCandidates();
      loadCandidates();
      requestFocus(() => searchInputRef.current);
      removal.onRemoved(tag, result.removedCount);
    } catch (error) {
      setRemovalError(
        error instanceof Error && error.message
          ? error.message
          : 'タグの削除に失敗しました。',
      );
      requestFocus(() => confirmRemovalRef.current);
    } finally {
      setIsRemoving(false);
    }
  };

  /** 式の検査結果。式のタブで、入力中に更新する。 */
  const expressionCheck = useMemo(
    () => checkTagExpression(expression),
    [expression],
  );

  /** 適用できるか。選ぶタブでは、絞り込み中ならチップがなくても適用でき、その場合は絞り込みを解除する。 */
  const canApply =
    tab === 'select'
      ? chips.length > 0 || isTagFilterActive(initial)
      : expressionCheck.ok;

  /** 式のタブの式が、選ぶタブの適用では使えず、捨てられるか。 */
  const isExpressionDiscarded =
    !isExpressionDerived &&
    expression.trim() !== '' &&
    !(expressionCheck.ok && expressionCheck.chips);

  /** 検索欄の Enter は、フォームの送信(適用)にしない。 */
  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
    }
  };

  /**
   * 閉じてから、新しい状態を渡す。
   *
   * 開いたまま描画から外すと、フォーカスが開いたボタンへ戻らないため、先に閉じる。
   */
  const applyAndClose = (next: TagFilterState) => {
    dialogRef.current?.close();
    onApply(next);
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!canApply) return;
    applyAndClose(
      tab === 'select'
        ? { chips, expression: '' }
        : { chips: [], expression: expression.trim() },
    );
  };

  return (
    <dialog
      {...dialogProps}
      aria-labelledby={TITLE_ID}
      onClose={onClose}
      className="m-auto w-full max-w-lg rounded-surface border border-line bg-surface p-0 text-fg shadow-2xl backdrop:bg-black/60 backdrop:backdrop-blur-sm"
    >
      <form onSubmit={handleSubmit} className="flex max-h-[80vh] flex-col">
        <div className="flex items-center justify-between border-b border-line px-5 pt-4">
          <h2 id={TITLE_ID} className="pb-3 text-base font-bold text-heading">
            タグで絞り込む
          </h2>
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            disabled={isRemoving}
            className="inline-flex items-center justify-center px-1 pt-1 pb-4 text-fg-muted hover:text-fg disabled:opacity-40 max-sm:-mr-3 max-sm:min-h-11 max-sm:min-w-11 max-sm:pt-0 max-sm:pb-3 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
            aria-label="閉じる"
          >
            <CloseSvg />
          </button>
        </div>

        <Tabs<TagFilterTab>
          label="絞り込みの指定の方法"
          items={[
            {
              id: 'select',
              label: '選んで絞り込む',
              elementId: `${TAB_ID_PREFIX}select`,
              panelId: TAB_PANEL_ID,
            },
            {
              id: 'expression',
              label: '式で絞り込む(詳細設定)',
              elementId: `${TAB_ID_PREFIX}expression`,
              panelId: TAB_PANEL_ID,
            },
          ]}
          selected={tab}
          onSelect={(next) => dispatch({ type: 'tabSelected', tab: next })}
          className="flex border-b border-line px-3"
          tabClassName={(isSelected) =>
            `border-b-2 px-3 py-2 text-xs font-medium transition-colors ${TOUCH_TARGET_CLASS} ${
              isSelected
                ? 'border-accent text-accent'
                : 'border-transparent text-fg-muted hover:text-fg'
            }`
          }
        />

        <div
          id={TAB_PANEL_ID}
          role="tabpanel"
          aria-labelledby={`${TAB_ID_PREFIX}${tab}`}
          className="min-h-0 flex-1 space-y-3 overflow-y-auto p-5"
        >
          {tab === 'select' ? (
            <>
              {chips.length > 0 && (
                <ul aria-label="選んだタグ" className="flex flex-wrap gap-1.5">
                  {chips.map((chip) => (
                    <li key={chip}>
                      <button
                        type="button"
                        onClick={() =>
                          dispatch({ type: 'chipToggled', tag: chip })
                        }
                        aria-label={`${chip} を外す`}
                        className={`inline-flex items-center gap-1 rounded-control border border-accent/40 bg-accent/10 px-2.5 py-0.5 text-xs text-accent hover:bg-accent/20 ${TOUCH_TARGET_CLASS}`}
                      >
                        {chip}
                        <CloseSvg className="size-3 shrink-0" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              <div className="flex items-center gap-2">
                <input
                  ref={searchInputRef}
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  onKeyDown={handleSearchKeyDown}
                  placeholder="タグを探す..."
                  aria-label="タグを探す"
                  className={`min-w-0 flex-1 rounded-control border border-line-strong bg-canvas px-3 py-1.5 text-xs text-fg outline-focus placeholder:text-fg-subtle focus-visible:outline-2 ${TOUCH_TARGET_CLASS}`}
                />
                <div className="flex shrink-0 overflow-hidden rounded-control border border-line-strong text-xs">
                  {(
                    [
                      ['count', '件数順'],
                      ['name', '名前順'],
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={sortOrder === value}
                      onClick={() => setSortOrder(value)}
                      className={`px-2.5 py-1.5 outline-focus focus-visible:outline-2 focus-visible:-outline-offset-2 ${TOUCH_TARGET_CLASS} ${
                        sortOrder === value
                          ? 'bg-surface-strong text-fg'
                          : 'text-fg-muted hover:text-fg'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {candidates.status === 'loading' && (
                <p role="status" className="text-xs text-fg-subtle">
                  タグを読み込み中です。
                </p>
              )}
              {candidates.status === 'error' && (
                <div
                  role="alert"
                  className="flex items-center justify-between gap-2 rounded-surface border border-danger/40 bg-danger/10 p-3 text-xs text-danger"
                >
                  <span>{candidates.message}</span>
                  <button
                    type="button"
                    onClick={loadCandidates}
                    className={`shrink-0 rounded-control border border-line-strong px-2 py-1 text-fg hover:bg-surface-strong max-sm:min-w-11 ${TOUCH_TARGET_CLASS}`}
                  >
                    再試行
                  </button>
                </div>
              )}
              {candidates.status === 'ready' && (
                <>
                  {candidates.data.basis === 'recent' && (
                    <p className="text-xs text-fg-subtle">
                      件数は、最近の公開文書 {PUBLIC_TAG_COUNT_RECENT_DOCUMENTS}{' '}
                      件で数えています。
                    </p>
                  )}
                  {removal && pendingRemoval !== null && (
                    <TagRemovalConfirm
                      tag={pendingRemoval}
                      folderTitle={removal.folderTitle}
                      error={removalError}
                      isRemoving={isRemoving}
                      cancelRef={cancelRemovalRef}
                      confirmRef={confirmRemovalRef}
                      onCancel={handleCancelRemoval}
                      onConfirm={handleConfirmRemoval}
                    />
                  )}
                  {visibleCandidates.length === 0 ? (
                    <p className="text-xs text-fg-subtle">
                      {candidates.data.items.length === 0
                        ? '選べるタグがありません。'
                        : '一致するタグがありません。'}
                    </p>
                  ) : (
                    <ul className="max-h-64 divide-y divide-line overflow-y-auto rounded-surface border border-line">
                      {visibleCandidates.map((item) => {
                        const selected = chips.includes(item.tag);
                        const disabled =
                          !selected && !canAddTagChip(chips, item.tag);
                        return (
                          <li key={item.tag} className="flex items-stretch">
                            <button
                              type="button"
                              aria-pressed={selected}
                              disabled={disabled}
                              onClick={() =>
                                dispatch({
                                  type: 'chipToggled',
                                  tag: item.tag,
                                })
                              }
                              className={`flex min-w-0 flex-1 items-center justify-between gap-3 px-3 py-1.5 text-left text-xs outline-focus focus-visible:outline-2 focus-visible:-outline-offset-2 disabled:cursor-not-allowed disabled:opacity-40 ${TOUCH_TARGET_CLASS} ${
                                selected
                                  ? 'bg-accent/10 text-accent'
                                  : 'text-fg hover:bg-surface-strong/60'
                              }`}
                            >
                              <span className="truncate">{item.tag}</span>
                              <span className="shrink-0 text-fg-subtle">
                                {item.count}
                              </span>
                            </button>
                            {removal && (
                              <button
                                type="button"
                                onClick={(event) => {
                                  removeButtonRef.current = event.currentTarget;
                                  setPendingRemoval(item.tag);
                                  setRemovalError(null);
                                }}
                                disabled={isRemoving}
                                aria-label={`タグ「${item.tag}」を削除`}
                                className={`ml-4 shrink-0 border-l border-line px-3 text-xs text-fg-muted outline-focus hover:bg-danger/10 hover:text-danger focus-visible:outline-2 focus-visible:-outline-offset-2 disabled:opacity-40 ${TOUCH_TARGET_CLASS}`}
                              >
                                削除
                              </button>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {candidates.data.items.length >= MAX_TAG_COUNT_LIMIT && (
                    <p className="text-xs text-fg-subtle">
                      件数の多い {MAX_TAG_COUNT_LIMIT}{' '}
                      件を表示しています。ほかのタグは、式で絞り込むと使えます。
                    </p>
                  )}
                </>
              )}
              {isExpressionDiscarded && (
                <p role="note" className="text-xs text-warning">
                  式のタブの式は、選んで絞り込む形にできないため、ここで適用すると使われません。
                </p>
              )}
              {chips.length >= MAX_TAG_FILTER_TERMS && (
                <p className="text-xs text-warning">
                  選べるタグは {MAX_TAG_FILTER_TERMS} 件までです。
                </p>
              )}
            </>
          ) : (
            <div className="space-y-2">
              <label
                htmlFor="tag-filter-expression"
                className="block text-xs font-semibold text-fg"
              >
                式
              </label>
              <input
                id="tag-filter-expression"
                type="text"
                value={expression}
                onChange={(event) =>
                  dispatch({
                    type: 'expressionChanged',
                    value: event.target.value,
                  })
                }
                placeholder="(rust | go) -draft"
                spellCheck={false}
                autoComplete="off"
                aria-invalid={!expressionCheck.ok && !expressionCheck.empty}
                className={`w-full rounded-control border border-line-strong bg-canvas px-3 py-2 font-mono text-xs text-fg outline-focus placeholder:text-fg-subtle focus-visible:outline-2 aria-invalid:border-danger ${TOUCH_TARGET_CLASS}`}
              />
              {expressionCheck.ok ? (
                <p className="text-xs text-success">
                  式は正しいです(タグ {expressionCheck.tagCount} 件)。
                  {expressionCheck.chips
                    ? ' 選んで絞り込む形に戻せます。'
                    : ' OR、括弧、除外を含むため、式のまま使います。'}
                </p>
              ) : expressionCheck.empty ? (
                <p className="text-xs text-fg-subtle">
                  空白で区切ったタグはAND、「|」はOR、先頭の「-」は除外、「(
                  )」でまとめます。
                </p>
              ) : (
                <div role="alert" className="space-y-1">
                  <pre className="overflow-x-auto font-mono text-xs leading-tight text-fg-muted">
                    {expression}
                    {'\n'}
                    <span className="text-danger">
                      {`${' '.repeat(errorColumn(expression, expressionCheck.position))}^`}
                    </span>
                  </pre>
                  <p className="text-xs text-danger">
                    {expressionCheck.message}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-5 py-3">
          <button
            type="button"
            onClick={() => applyAndClose(EMPTY_TAG_FILTER)}
            className={`inline-flex items-center text-xs text-fg-muted hover:text-fg ${TOUCH_TARGET_CLASS}`}
          >
            絞り込みを解除
          </button>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              className={`rounded-control border border-line-strong px-3 py-1.5 text-xs text-fg hover:bg-surface-strong ${TOUCH_TARGET_CLASS}`}
            >
              キャンセル
            </button>
            <button
              type="submit"
              disabled={!canApply}
              className={`rounded-control bg-primary px-4 py-1.5 text-xs font-semibold text-white not-disabled:hover:bg-primary-hover disabled:cursor-not-allowed disabled:bg-surface-strong disabled:text-fg-subtle ${TOUCH_TARGET_CLASS}`}
            >
              適用
            </button>
          </div>
        </div>
      </form>
    </dialog>
  );
};
