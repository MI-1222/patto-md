import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FC,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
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
  toggleTagChip,
  type TagFilterState,
} from '../../lib/documents/tagFilter';
import {
  clearTagCandidates,
  getTagCandidates,
  type TagCandidateScope,
} from '../../lib/documents/tagCandidateCache';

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

/** モーダルのタブ。 */
type ModalTab = 'select' | 'expression';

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
  const [tab, setTab] = useState<ModalTab>(
    initial.expression.trim() ? 'expression' : 'select',
  );
  const [chips, setChips] = useState<string[]>(initial.chips);
  const [expression, setExpression] = useState<string>(initial.expression);
  /** 式が、選んだチップから自動で作ったもの(または空)で、利用者が手で書いたものではないか。 */
  const [isExpressionDerived, setIsExpressionDerived] = useState<boolean>(
    !initial.expression.trim(),
  );
  const [search, setSearch] = useState('');
  const [sortOrder, setSortOrder] = useState<SortOrder>('count');
  const [candidates, setCandidates] = useState<CandidateState>({
    status: 'loading',
  });

  const dialogRef = useRef<HTMLDialogElement>(null);
  /** 削除の確認の「取り消す」。確認を出したときにフォーカスを移す。 */
  const cancelRemovalRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (pendingRemoval !== null) cancelRemovalRef.current?.focus();
  }, [pendingRemoval]);
  /** 押下を始めた対象が `<dialog>` 自身(カードの外側)だったか。 */
  const pressStartedOnBackdropRef = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) {
      dialog.showModal();
    }
  }, []);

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
      setChips((current) => current.filter((chip) => chip !== tag));
      setPendingRemoval(null);
      clearTagCandidates();
      loadCandidates();
      removal.onRemoved(tag, result.removedCount);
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

  /**
   * タブを切り替える。
   *
   * 式のタブへ移るとき、式がチップから自動で作ったもの(または空)なら、いまのチップで作り直す。
   * 利用者が手で書いた式は、そのまま残す。
   * 選ぶタブへ戻るとき、チップに戻せる式なら、チップへ引き継ぐ。
   */
  const handleTabChange = (next: ModalTab) => {
    if (next === tab) return;
    if (next === 'expression' && isExpressionDerived) {
      setExpression(chips.join(' '));
    }
    if (next === 'select' && expressionCheck.ok && expressionCheck.chips) {
      setChips(expressionCheck.chips);
      setIsExpressionDerived(true);
    }
    setTab(next);
  };

  /** 式の入力。手で書いた式として扱い、チップからの自動の作り直しの対象から外す。空にしたときは、自動の作り直しへ戻す。 */
  const handleExpressionChange = (value: string) => {
    setExpression(value);
    setIsExpressionDerived(!value.trim());
  };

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

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!canApply) return;
    onApply(
      tab === 'select'
        ? { chips, expression: '' }
        : { chips: [], expression: expression.trim() },
    );
  };

  const handleDialogClick = (event: MouseEvent<HTMLDialogElement>) => {
    if (
      event.target === event.currentTarget &&
      pressStartedOnBackdropRef.current &&
      !isRemoving
    ) {
      event.currentTarget.close();
    }
  };

  const handleDialogMouseDown = (event: MouseEvent<HTMLDialogElement>) => {
    pressStartedOnBackdropRef.current = event.target === event.currentTarget;
  };

  const tabClass = (target: ModalTab) =>
    `border-b-2 px-3 py-2 text-xs font-medium transition-colors ${
      tab === target
        ? 'border-blue-500 text-blue-400'
        : 'border-transparent text-neutral-400 hover:text-neutral-200'
    }`;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={TITLE_ID}
      onClose={onClose}
      // 削除の通信中は、Esc でも閉じない。閉じると、削除の結果を呼び出し側へ伝えられなくなる。
      onCancel={(event) => {
        if (isRemoving) event.preventDefault();
      }}
      onClick={handleDialogClick}
      onMouseDown={handleDialogMouseDown}
      className="m-auto w-full max-w-lg rounded-2xl border border-neutral-800 bg-neutral-900 p-0 text-neutral-100 shadow-2xl backdrop:bg-black/60 backdrop:backdrop-blur-sm"
    >
      <form onSubmit={handleSubmit} className="flex max-h-[80vh] flex-col">
        <div className="flex items-center justify-between border-b border-neutral-800 px-5 pt-4">
          <h2 id={TITLE_ID} className="pb-3 text-base font-bold">
            タグで絞り込む
          </h2>
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            disabled={isRemoving}
            className="pb-3 text-neutral-400 hover:text-neutral-200 disabled:opacity-40"
            aria-label="閉じる"
          >
            ✕
          </button>
        </div>

        <div role="tablist" className="flex border-b border-neutral-800 px-3">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'select'}
            onClick={() => handleTabChange('select')}
            className={tabClass('select')}
          >
            選んで絞り込む
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'expression'}
            onClick={() => handleTabChange('expression')}
            className={tabClass('expression')}
          >
            式で絞り込む(詳細設定)
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-5">
          {tab === 'select' ? (
            <>
              {chips.length > 0 && (
                <ul aria-label="選んだタグ" className="flex flex-wrap gap-1.5">
                  {chips.map((chip) => (
                    <li key={chip}>
                      <button
                        type="button"
                        onClick={() => setChips(toggleTagChip(chips, chip))}
                        aria-label={`${chip} を外す`}
                        className="rounded-full border border-blue-500/40 bg-blue-500/10 px-2.5 py-0.5 text-xs text-blue-300 hover:bg-blue-500/20"
                      >
                        {chip} ✕
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              <div className="flex items-center gap-2">
                <input
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  onKeyDown={handleSearchKeyDown}
                  placeholder="タグを探す..."
                  aria-label="タグを探す"
                  className="min-w-0 flex-1 rounded-lg border border-neutral-800 bg-neutral-950 px-3 py-1.5 text-xs text-neutral-200 placeholder:text-neutral-500 focus:border-blue-500 focus:outline-none"
                />
                <div className="flex shrink-0 overflow-hidden rounded-lg border border-neutral-800 text-xs">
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
                      className={`px-2.5 py-1.5 ${
                        sortOrder === value
                          ? 'bg-neutral-800 text-neutral-100'
                          : 'text-neutral-400 hover:text-neutral-200'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {candidates.status === 'loading' && (
                <p role="status" className="text-xs text-neutral-500">
                  タグを読み込み中です。
                </p>
              )}
              {candidates.status === 'error' && (
                <div
                  role="alert"
                  className="flex items-center justify-between gap-2 rounded-lg border border-red-500/20 bg-red-500/10 p-3 text-xs text-red-300"
                >
                  <span>{candidates.message}</span>
                  <button
                    type="button"
                    onClick={loadCandidates}
                    className="shrink-0 rounded bg-red-500/20 px-2 py-1 hover:bg-red-500/30"
                  >
                    再試行
                  </button>
                </div>
              )}
              {candidates.status === 'ready' && (
                <>
                  {candidates.data.basis === 'recent' && (
                    <p className="text-[11px] text-neutral-500">
                      件数は、最近の公開文書 {PUBLIC_TAG_COUNT_RECENT_DOCUMENTS}{' '}
                      件で数えています。
                    </p>
                  )}
                  {removal && pendingRemoval !== null && (
                    <div
                      role="alertdialog"
                      aria-label="タグの削除の確認"
                      className="space-y-2 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200"
                    >
                      <p>
                        タグ「{pendingRemoval}」を、フォルダ「
                        {removal.folderTitle}
                        」と、その子フォルダのすべての文書から外します。元に戻せません。
                      </p>
                      {removalError && (
                        <p role="alert" className="text-red-300">
                          {removalError}
                        </p>
                      )}
                      <div className="flex justify-end gap-2">
                        <button
                          ref={cancelRemovalRef}
                          type="button"
                          onClick={() => setPendingRemoval(null)}
                          disabled={isRemoving}
                          className="rounded border border-neutral-700 px-2.5 py-1 text-neutral-300 hover:bg-neutral-800 disabled:opacity-50"
                        >
                          取り消す
                        </button>
                        <button
                          type="button"
                          onClick={handleConfirmRemoval}
                          disabled={isRemoving}
                          className="rounded bg-red-600 px-2.5 py-1 font-medium text-white hover:bg-red-500 disabled:opacity-50"
                        >
                          {isRemoving ? '削除しています...' : '削除する'}
                        </button>
                      </div>
                    </div>
                  )}
                  {visibleCandidates.length === 0 ? (
                    <p className="text-xs text-neutral-500">
                      {candidates.data.items.length === 0
                        ? '選べるタグがありません。'
                        : '一致するタグがありません。'}
                    </p>
                  ) : (
                    <ul className="max-h-64 divide-y divide-neutral-800/60 overflow-y-auto rounded-lg border border-neutral-800">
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
                                setChips(toggleTagChip(chips, item.tag))
                              }
                              className={`flex min-w-0 flex-1 items-center justify-between gap-3 px-3 py-1.5 text-left text-xs disabled:cursor-not-allowed disabled:opacity-40 ${
                                selected
                                  ? 'bg-blue-500/10 text-blue-300'
                                  : 'text-neutral-200 hover:bg-neutral-800/60'
                              }`}
                            >
                              <span className="truncate">{item.tag}</span>
                              <span className="shrink-0 text-neutral-500">
                                {item.count}
                              </span>
                            </button>
                            {removal && (
                              <button
                                type="button"
                                onClick={() => {
                                  setPendingRemoval(item.tag);
                                  setRemovalError(null);
                                }}
                                disabled={isRemoving}
                                aria-label={`タグ「${item.tag}」を削除`}
                                className="shrink-0 px-2.5 text-[11px] text-neutral-500 hover:bg-red-500/10 hover:text-red-400 disabled:opacity-40"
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
                    <p className="text-[11px] text-neutral-500">
                      件数の多い {MAX_TAG_COUNT_LIMIT}{' '}
                      件を表示しています。ほかのタグは、式で絞り込むと使えます。
                    </p>
                  )}
                </>
              )}
              {isExpressionDiscarded && (
                <p role="note" className="text-[11px] text-amber-400">
                  式のタブの式は、選んで絞り込む形にできないため、ここで適用すると使われません。
                </p>
              )}
              {chips.length >= MAX_TAG_FILTER_TERMS && (
                <p className="text-[11px] text-amber-400">
                  選べるタグは {MAX_TAG_FILTER_TERMS} 件までです。
                </p>
              )}
            </>
          ) : (
            <div className="space-y-2">
              <label
                htmlFor="tag-filter-expression"
                className="block text-xs font-semibold text-neutral-300"
              >
                式
              </label>
              <input
                id="tag-filter-expression"
                type="text"
                value={expression}
                onChange={(event) => handleExpressionChange(event.target.value)}
                placeholder="(rust | go) -draft"
                spellCheck={false}
                autoComplete="off"
                aria-invalid={!expressionCheck.ok && !expressionCheck.empty}
                className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 font-mono text-xs text-neutral-100 placeholder:text-neutral-600 focus:border-blue-500 focus:outline-none"
              />
              {expressionCheck.ok ? (
                <p className="text-xs text-emerald-400">
                  式は正しいです(タグ {expressionCheck.tagCount} 件)。
                  {expressionCheck.chips
                    ? ' 選んで絞り込む形に戻せます。'
                    : ' OR、括弧、除外を含むため、式のまま使います。'}
                </p>
              ) : expressionCheck.empty ? (
                <p className="text-xs text-neutral-500">
                  空白で区切ったタグはAND、「|」はOR、先頭の「-」は除外、「(
                  )」でまとめます。
                </p>
              ) : (
                <div role="alert" className="space-y-1">
                  <pre className="overflow-x-auto font-mono text-xs leading-tight text-neutral-400">
                    {expression}
                    {'\n'}
                    <span className="text-red-400">
                      {`${' '.repeat(errorColumn(expression, expressionCheck.position))}^`}
                    </span>
                  </pre>
                  <p className="text-xs text-red-300">
                    {expressionCheck.message}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-neutral-800 px-5 py-3">
          <button
            type="button"
            onClick={() => onApply(EMPTY_TAG_FILTER)}
            className="text-xs text-neutral-400 hover:text-neutral-200"
          >
            絞り込みを解除
          </button>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              className="rounded-lg border border-neutral-700 px-3 py-1.5 text-xs text-neutral-300 hover:bg-neutral-800"
            >
              キャンセル
            </button>
            <button
              type="submit"
              disabled={!canApply}
              className="rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              適用
            </button>
          </div>
        </div>
      </form>
    </dialog>
  );
};
