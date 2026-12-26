import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useRef,
  useState,
  type FC,
} from 'react';
import type {
  DocumentRevisionItem,
  DocumentRevisionListResponse,
} from '@patto-md/shared';
import { ApiError, fetchDocument, getApiBaseUrl } from '../../lib/api/client';
import { getErrorMessage } from '../../lib/api/errors';
import { fetchRevision, fetchRevisionList } from '../../lib/api/revisions';
import { formatShortDateTime } from '../../lib/format/dateTime';
import { useFocusRequest } from '../../lib/ui/useFocusRequest';
import { useMediaQuery } from '../../lib/ui/useMediaQuery';
import { DiffTooLargeError, type DiffResult } from '../../lib/revisions/diff';
import {
  DiffCancelledError,
  startDiff,
  WORKER_MAX_EDIT_LENGTH,
  WORKER_TIMEOUT_MS,
} from '../../lib/revisions/diffClient';
import { HistoryIcon, HistoryOffIcon } from '../svg/ActionIcons';
import { Button } from '../ui/Button';
import { TOUCH_TARGET_CLASS } from '../ui/classes';
import { RevisionDiffView, type DiffViewMode } from './RevisionDiffView';

/** Split を使える画面の幅 (ピクセル)。これより狭い画面では、Unified に固定する。 */
const SPLIT_MIN_WIDTH_PX = 768;

/** Split を使える画面の条件。画面の幅を調べられない環境では、使えないものとして扱う。 */
const SPLIT_QUERY = `(min-width: ${SPLIT_MIN_WIDTH_PX}px)`;

/** 比較先に、現在の版を指す値。 */
const CURRENT = 'current';

/** 比較の対象。版の番号か、現在の版。 */
type Version = number | typeof CURRENT;

/** 差分の計算の結果。どの本文の組に対する結果かを持つ。成功なら `result`、失敗なら `error` を持つ。 */
type DiffState = {
  oldText: string;
  newText: string;
} & ({ result: DiffResult; error: null } | { result: null; error: string });

/** 履歴のパネルの `props` 定義。 */
export interface RevisionHistoryPanelProps {
  /** 文書の ID。 */
  documentId: string;
  /** 文書の履歴の保存の設定を変えられるか。 */
  canEdit: boolean;
  /** 履歴の保存を有効にする操作を求められたときに呼ぶ。 */
  onRequestEnable: () => void;
}

/** 版の見出し。 */
function labelOf(version: Version): string {
  return version === CURRENT ? '現在の版' : `版 ${version}`;
}

/** 版の本文を取得する。 */
async function loadVersionText(
  documentId: string,
  version: Version,
): Promise<string> {
  if (version === CURRENT) {
    const { document } = await fetchDocument(
      documentId,
      getApiBaseUrl(),
      fetch,
      { includeCredentials: true },
    );
    return document.content;
  }
  return (await fetchRevision(documentId, version)).content;
}

/** 本文の取得の失敗を、失敗した版が分かる文言にする。 */
function textErrorMessageOf(version: Version, error: unknown): string {
  const subject = version === CURRENT ? '現在の版' : `版 ${version} `;
  if (error instanceof ApiError && error.status === 404) {
    return `${subject}の本文が見つかりません。`;
  }
  const reason = getErrorMessage(error, '');
  return reason
    ? `${subject}の本文の取得に失敗しました。${reason}`
    : `${subject}の本文の取得に失敗しました。`;
}

/**
 * 差分の表示形式を選ぶボタンのクラスを返す。
 *
 * @param isSelected - 選択中か。
 * @returns クラス名。
 */
function modeButtonClass(isSelected: boolean): string {
  return `px-2.5 py-1 outline-focus focus-visible:outline-2 focus-visible:-outline-offset-2 disabled:cursor-not-allowed disabled:text-fg-subtle max-sm:min-w-11 pointer-coarse:min-w-11 ${TOUCH_TARGET_CLASS} ${
    isSelected
      ? 'bg-accent/15 text-accent'
      : 'bg-surface text-fg not-disabled:hover:bg-surface-strong'
  }`;
}

/** 履歴の一覧の取得の状態。 */
type ListState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: DocumentRevisionListResponse };

/**
 * 文書の履歴 (更新で置き換えられた版) を一覧し、2 つの版の差分を表示するパネル。
 *
 * 開いたときに初めて履歴の一覧を取得し、比較する版を選んだときに、未取得の版の本文を 1 回ずつ取得する。
 * 比較先の既定は現在の版で、比較元の既定は最も新しい履歴とする。
 * 画面の幅が狭い場合は、Split を選べず、Unified で表示する。
 */
export const RevisionHistoryPanel: FC<RevisionHistoryPanelProps> = (props) => (
  // 文書が変わった場合は、取得済みの本文と選択を捨てるため、作り直す。
  <RevisionHistoryPanelBody key={props.documentId} {...props} />
);

/** 履歴のパネルの本体。文書ごとに作り直す。 */
const RevisionHistoryPanelBody: FC<RevisionHistoryPanelProps> = ({
  documentId,
  canEdit,
  onRequestEnable,
}) => {
  const [list, setList] = useState<ListState>({ status: 'loading' });
  /** 取得済みの本文。キーは版の番号か `current`。 */
  const [texts, setTexts] = useState<Readonly<Record<string, string>>>({});
  /** 本文の取得に失敗した版の、画面に出す文言。キーは版の番号か `current`。 */
  const [textErrors, setTextErrors] = useState<
    Readonly<Record<string, string>>
  >({});
  /** 取得中の版。同じ版の取得を重ねて始めないために持つ。 */
  const inFlightRef = useRef<Set<string>>(new Set());
  const [base, setBase] = useState<number | null>(null);
  const [target, setTarget] = useState<Version>(CURRENT);
  const [mode, setMode] = useState<DiffViewMode>('unified');
  /** 失敗した一覧の取得をやり直すための通し番号。 */
  const [listRetryCount, setListRetryCount] = useState(0);
  /** 「再試行」のボタン。一覧と本文の、どちらかの取得に失敗した場合だけ出る。 */
  const retryButtonRef = useRef<HTMLButtonElement>(null);
  /** 版の一覧か、版が無い旨の案内。取得に成功した後のフォーカスの移動先にする。 */
  const listRef = useRef<HTMLElement | null>(null);
  const setListElement = useCallback((element: HTMLElement | null) => {
    listRef.current = element;
  }, []);
  /** 本文の取得の「再試行」を押し、結果を待っているか。 */
  const isRetryingTextRef = useRef(false);
  const requestFocus = useFocusRequest();
  /** 2 列を選べない理由の `id`。ボタンの `aria-describedby` から参照する。 */
  const splitReasonId = useId();
  const canSplit = useMediaQuery(SPLIT_QUERY);
  const effectiveMode: DiffViewMode = canSplit ? mode : 'unified';

  /** 「再試行」の結果を出した後に、成功なら版の一覧、失敗なら「再試行」へフォーカスを移す。 */
  const focusRetryResult = useCallback(
    () => requestFocus(() => retryButtonRef.current ?? listRef.current),
    [requestFocus],
  );

  useEffect(() => {
    let isCancelled = false;
    setList({ status: 'loading' });
    fetchRevisionList(documentId)
      .then((data) => {
        if (isCancelled) return;
        setList({ status: 'ready', data });
        setBase(data.items[0]?.revisionNumber ?? null);
      })
      .catch((error: unknown) => {
        if (isCancelled) return;
        setList({
          status: 'error',
          message: getErrorMessage(error, '履歴の取得に失敗しました。'),
        });
      })
      .finally(() => {
        // 最初の取得では、選んだタブのフォーカスを動かさない。
        if (!isCancelled && listRetryCount > 0) focusRetryResult();
      });
    return () => {
      isCancelled = true;
    };
  }, [documentId, listRetryCount, focusRetryResult]);

  /** 比較に必要な本文のうち、取得しておらず、失敗してもいないもの。 */
  const missing = useMemo(() => {
    if (base === null) return [];
    return ([base, target] as Version[]).filter(
      (version) =>
        texts[String(version)] === undefined &&
        textErrors[String(version)] === undefined,
    );
  }, [base, target, texts, textErrors]);

  useEffect(() => {
    // 取得の結果は版ごとの記録へ書くだけで冪等なため、取り消さない。
    // 選択を素早く切り替えても、取得済みの本文を捨てない。
    for (const version of new Set(missing)) {
      const key = String(version);
      if (inFlightRef.current.has(key)) continue;
      inFlightRef.current.add(key);
      loadVersionText(documentId, version)
        .then((text) => setTexts((current) => ({ ...current, [key]: text })))
        .catch((error: unknown) =>
          setTextErrors((current) => ({
            ...current,
            [key]: textErrorMessageOf(version, error),
          })),
        )
        .finally(() => {
          inFlightRef.current.delete(key);
          // 2 つの本文を取り直す場合は、両方の結果が出てから移す。
          if (isRetryingTextRef.current && inFlightRef.current.size === 0) {
            isRetryingTextRef.current = false;
            focusRetryResult();
          }
        });
    }
  }, [missing, documentId, focusRetryResult]);

  /** 比較する 2 つの版の本文。どちらかが未取得なら `undefined`。 */
  const oldText = base === null ? undefined : texts[String(base)];
  const newText = texts[String(target)];

  /** 差分の計算の結果。どの本文の組に対する結果かを持ち、本文が変わったら使わない。 */
  const [diffState, setDiffState] = useState<DiffState | null>(null);

  /** 最新の計算の結果。同じ本文の組を再び選んだときに、同じ組の計算を重ねて走らせず、済んだ結果 (失敗を含む) を使い回すために読む。 */
  const readDiffState = useEffectEvent(() => diffState);

  useEffect(() => {
    if (oldText === undefined || newText === undefined) return;
    const current = readDiffState();
    if (
      current !== null &&
      current.oldText === oldText &&
      current.newText === newText
    ) {
      return;
    }
    // 計算は Web Worker で行い、画面を止めない。単語単位の差分は、行が表示された時点で求める。
    const job = startDiff(oldText, newText, {
      deferWordDiff: true,
      maxEditLength: WORKER_MAX_EDIT_LENGTH,
      timeoutMs: WORKER_TIMEOUT_MS,
    });
    let isActive = true;
    job.result.then(
      (result) => {
        if (isActive) {
          setDiffState({ oldText, newText, result, error: null });
        }
      },
      (error: unknown) => {
        if (!isActive || error instanceof DiffCancelledError) return;
        setDiffState({
          oldText,
          newText,
          result: null,
          error:
            error instanceof DiffTooLargeError
              ? error.message
              : '差分の計算に失敗しました。',
        });
      },
    );
    return () => {
      isActive = false;
      job.cancel();
    };
  }, [oldText, newText]);

  const diff =
    diffState !== null &&
    diffState.oldText === oldText &&
    diffState.newText === newText
      ? diffState
      : null;
  /** 2 つの版の本文がそろい、差分を計算している最中か。 */
  const isComputing =
    oldText !== undefined && newText !== undefined && diff === null;

  /** 選択中の版のうち、本文の取得に失敗したものの文言。 */
  const textError =
    base === null
      ? null
      : (textErrors[String(base)] ?? textErrors[String(target)] ?? null);

  const retryList = useCallback(
    () => setListRetryCount((count) => count + 1),
    [],
  );
  /** 選択中の版の取得の失敗を消し、本文の取得をやり直す。 */
  const retryText = () => {
    isRetryingTextRef.current = true;
    setTextErrors((current) => {
      const next = { ...current };
      delete next[String(base)];
      delete next[String(target)];
      return next;
    });
  };

  if (list.status === 'loading') {
    return (
      <p
        role="status"
        className="px-6 py-10 text-center text-sm text-fg-subtle"
      >
        履歴を読み込み中…
      </p>
    );
  }
  if (list.status === 'error') {
    return (
      <div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
        <p role="alert" className="text-sm text-danger">
          {list.message}
        </p>
        <Button ref={retryButtonRef} variant="secondary" onClick={retryList}>
          再試行
        </Button>
      </div>
    );
  }

  const { enabled, items } = list.data;
  if (!enabled) {
    return (
      <div
        ref={setListElement}
        tabIndex={-1}
        className="flex flex-col items-center gap-3 px-6 py-12 text-center text-fg-muted outline-none"
      >
        <HistoryOffIcon className="size-10 text-neutral-500" />
        <p className="text-sm font-semibold text-fg">
          この文書は、履歴を保存していません。
        </p>
        <p className="text-xs">
          更新で置き換えられた版は残らないため、差分を表示できません。
        </p>
        {canEdit && (
          <Button variant="secondary" onClick={onRequestEnable}>
            <HistoryIcon className="size-4" />
            履歴の保存を有効にする
          </Button>
        )}
      </div>
    );
  }
  if (items.length === 0) {
    return (
      <div
        ref={setListElement}
        tabIndex={-1}
        className="flex flex-col items-center gap-3 px-6 py-12 text-center text-fg-muted outline-none"
      >
        <HistoryIcon className="size-10 text-neutral-500" />
        <p className="text-sm font-semibold text-fg">
          履歴を保存しています。まだ更新されていません。
        </p>
        <p className="text-xs">
          次に本文を更新すると、置き換えられた版が履歴に残ります。
        </p>
      </div>
    );
  }

  const stats = diff?.result?.stats;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-4 py-2.5 sm:px-6">
        <label className="inline-flex items-center gap-2 text-xs text-fg-muted">
          比較先
          <select
            value={String(target)}
            onChange={(event) =>
              setTarget(
                event.target.value === CURRENT
                  ? CURRENT
                  : Number(event.target.value),
              )
            }
            className={`rounded-control border border-line-strong bg-surface px-2 py-1 text-xs text-fg outline-focus focus-visible:outline-2 focus-visible:outline-offset-2 ${TOUCH_TARGET_CLASS}`}
          >
            <option value={CURRENT}>現在の版</option>
            {items.map((item) => (
              <option key={item.revisionNumber} value={item.revisionNumber}>
                版 {item.revisionNumber} ({formatShortDateTime(item.createdAt)})
              </option>
            ))}
          </select>
        </label>
        <span className="flex-1" />
        {stats && (
          <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold">
            <span
              className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-300"
              title="追加された行"
            >
              <span className="sr-only">追加された行: </span>+{stats.added}
            </span>
            <span
              className="rounded bg-red-500/15 px-1.5 py-0.5 text-red-300"
              title="削除された行"
            >
              <span className="sr-only">削除された行: </span>−{stats.removed}
            </span>
          </span>
        )}
        <div
          role="group"
          aria-label="差分の表示形式"
          className="inline-flex overflow-hidden rounded-control border border-line-strong text-xs"
        >
          <button
            type="button"
            aria-pressed={effectiveMode === 'unified'}
            onClick={() => setMode('unified')}
            className={modeButtonClass(effectiveMode === 'unified')}
          >
            1 列
          </button>
          <button
            type="button"
            aria-pressed={effectiveMode === 'split'}
            disabled={!canSplit}
            aria-describedby={canSplit ? undefined : splitReasonId}
            onClick={() => setMode('split')}
            className={modeButtonClass(effectiveMode === 'split')}
          >
            2 列
          </button>
        </div>
        {!canSplit && (
          <p
            id={splitReasonId}
            className="basis-full text-right text-xs text-fg-subtle"
          >
            画面の幅が狭いため、2 列は選べません。
          </p>
        )}
      </div>

      <ul
        ref={setListElement}
        tabIndex={-1}
        aria-label="比較元の版"
        className="max-h-44 overflow-y-auto border-b border-line outline-none"
      >
        {items.map((item) => (
          <RevisionRow
            key={item.revisionNumber}
            item={item}
            isSelected={item.revisionNumber === base}
            onSelect={() => setBase(item.revisionNumber)}
          />
        ))}
      </ul>

      {textError !== null ? (
        <div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
          <p role="alert" className="text-sm text-danger">
            {textError}
          </p>
          <Button ref={retryButtonRef} variant="secondary" onClick={retryText}>
            再試行
          </Button>
        </div>
      ) : diff === null ? (
        <p
          role="status"
          className="px-6 py-10 text-center text-sm text-fg-subtle"
        >
          {isComputing ? '差分を計算中…' : '版の本文を取得中…'}
        </p>
      ) : diff.error !== null ? (
        <p role="alert" className="px-6 py-10 text-center text-sm text-danger">
          {diff.error}
        </p>
      ) : diff.result.stats.added + diff.result.stats.removed === 0 ? (
        <p
          role="status"
          className="px-6 py-10 text-center text-sm text-fg-muted"
        >
          {base === target
            ? '同じ版を選んでいます。'
            : '2 つの版に、差分はありません。'}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <RevisionDiffView
            key={`${base}-${target}`}
            oldLabel={labelOf(base as number)}
            newLabel={labelOf(target)}
            result={diff.result}
            mode={effectiveMode}
          />
        </div>
      )}
      <p className="px-4 py-3 text-xs text-fg-subtle sm:px-6">
        本文中の画像は、更新した時点のURLのまま表示します。差分は文字列だけを比べます。
      </p>
    </div>
  );
};

/** 履歴の一覧の 1 行。選ぶと、その版を比較元にする。 */
const RevisionRow: FC<{
  item: DocumentRevisionItem;
  isSelected: boolean;
  onSelect: () => void;
}> = ({ item, isSelected, onSelect }) => (
  <li>
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={isSelected}
      className={`flex w-full items-center gap-3 border-b border-line px-4 py-2 text-left text-xs outline-focus last:border-b-0 focus-visible:outline-2 focus-visible:-outline-offset-2 sm:px-6 ${TOUCH_TARGET_CLASS} ${isSelected ? 'bg-accent/10' : 'hover:bg-surface'}`}
    >
      <span className="min-w-9 font-mono text-fg-subtle">
        版 {item.revisionNumber}
      </span>
      <span className="min-w-0 flex-1 truncate text-fg">{item.title}</span>
      <span className="hidden text-fg-subtle sm:inline">
        {formatShortDateTime(item.createdAt)} に置き換え
      </span>
      <span
        className="shrink-0 rounded-sm border border-line-strong px-2 py-0.5 text-xs text-fg-muted"
        title="この版を置き換えた更新の、実行者と経路"
      >
        {item.createdByKind === 'user' ? '利用者' : 'トークン'} /{' '}
        {item.createdVia === 'mcp' ? 'MCP' : 'API'}
      </span>
    </button>
  </li>
);
