import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FC,
  type ReactNode,
} from 'react';
import {
  computeWordParts,
  type DiffChangeRow,
  type DiffContextRow,
  type DiffLine,
  type DiffResult,
} from '../../lib/revisions/diff';
import { foldContextRows } from '../../lib/revisions/diffFold';
import { observeVisibleOnce } from '../../lib/revisions/visibilityObserver';
import { TOUCH_TARGET_CLASS } from '../ui/classes';

/** 差分の表示形式。 */
export type DiffViewMode = 'unified' | 'split';

/** 差分の表示の `props` 定義。 */
export interface RevisionDiffViewProps {
  /** 比較元の見出し。Split の左の見出しに使う。 */
  oldLabel: string;
  /** 比較先の見出し。Split の右の見出しに使う。 */
  newLabel: string;
  /** `computeDiff` の計算結果。 */
  result: DiffResult;
  /** 表示形式。 */
  mode: DiffViewMode;
}

/** 展開した折りたたみが無い状態。 */
const EMPTY_INDEXES: ReadonlySet<number> = new Set();

/** 追加された語を強調する配色。 */
const ADDED_MARK_CLASS = 'rounded-sm bg-emerald-500/35 no-underline';
/** 削除された語を強調する配色。 */
const REMOVED_MARK_CLASS = 'rounded-sm bg-red-500/35 no-underline';

/**
 * 行の本文を描画する。対になる行は、変更された語を強調する。
 *
 * @param props.line - 変更された行。
 * @param props.kind - 追加か削除か。強調の配色と要素を決める。
 */
const LineText: FC<{ line: DiffLine; kind: 'added' | 'removed' }> = ({
  line,
  kind,
}) => {
  if (!line.parts) {
    return <>{line.text}</>;
  }
  return (
    <>
      {line.parts.map((part, index) => {
        if (!part.changed) {
          return <span key={index}>{part.text}</span>;
        }
        return kind === 'added' ? (
          <ins key={index} className={ADDED_MARK_CLASS}>
            {part.text}
          </ins>
        ) : (
          <del key={index} className={REMOVED_MARK_CLASS}>
            {part.text}
          </del>
        );
      })}
    </>
  );
};

/** 画面外の行の描画を省くクラス。展開して行数が多くなっても、初回の描画を軽くする。 */
const LAZY_ROW_CLASS =
  '[content-visibility:auto] [contain-intrinsic-size:auto_1.5rem]';

/** 行の本文の共通のクラス。折り返して、行番号の列を崩さない。 */
const CODE_CLASS = 'min-w-0 pr-3 break-words whitespace-pre-wrap';
/** 行番号の共通のクラス。 */
const LINE_NUMBER_CLASS = 'px-1.5 text-right text-fg-subtle select-none';

/**
 * 折りたたまれた行を、展開するボタン。
 *
 * @param props.rows - 折りたたまれた行。ラベルに、比較先の行の範囲を入れる。
 */
const FoldButton: FC<{ rows: DiffContextRow[]; onExpand: () => void }> = ({
  rows,
  onExpand,
}) => (
  <button
    type="button"
    onClick={onExpand}
    aria-label={`変更のない ${rows.length} 行を表示 (比較先の ${rows[0].newLine} から ${rows[rows.length - 1].newLine} 行目)`}
    className={`w-full bg-surface py-1 text-center text-xs text-accent outline-focus hover:bg-surface-strong focus-visible:outline-2 focus-visible:-outline-offset-2 ${TOUCH_TARGET_CLASS}`}
  >
    変更のない {rows.length} 行を表示
  </button>
);

/** 追加か削除かを、色に頼らず伝える、スクリーンリーダー向けの文言。 */
const KindLabel: FC<{ kind: 'added' | 'removed' }> = ({ kind }) => (
  <span className="sr-only">{kind === 'added' ? '追加: ' : '削除: '}</span>
);

/**
 * 変更の行の、単語単位の差分を、行が画面の近くに入った時点で求める。
 *
 * `computeDiff` が単語単位の差分を後回しにした対の行 (`wordDiffPending`) だけが対象で、
 * 求められない対 (行が長いなど) は、そのまま行の本文を出す。求めた結果は行ごとに保持する。
 *
 * @param props.row - 変更の行。
 * @param props.children - 単語単位の差分を反映した行を受け取り、描画する関数。
 */
const ResolvedChangeRow: FC<{
  row: DiffChangeRow;
  children: (row: DiffChangeRow) => ReactNode;
}> = ({ row, children }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [resolved, setResolved] = useState<{
    source: DiffChangeRow;
    row: DiffChangeRow;
  } | null>(null);
  const isPending = row.wordDiffPending === true;

  useEffect(() => {
    const element = ref.current;
    if (!isPending || element === null || !row.removed || !row.added) {
      return;
    }
    const removed = row.removed;
    const added = row.added;
    return observeVisibleOnce(element, () => {
      const parts = computeWordParts(removed.text, added.text);
      setResolved({
        source: row,
        row: {
          ...row,
          wordDiffPending: false,
          removed: { ...removed, parts: parts?.removedParts ?? null },
          added: { ...added, parts: parts?.addedParts ?? null },
        },
      });
    });
  }, [isPending, row]);

  return (
    <div ref={ref} className={LAZY_ROW_CLASS}>
      {children(resolved?.source === row ? resolved.row : row)}
    </div>
  );
};

/** Unified 形式の、変更の無い行。 */
const UnifiedContext: FC<{ row: DiffContextRow }> = memo(({ row }) => (
  <div
    className={`grid grid-cols-[2.75rem_2.75rem_1.25rem_1fr] text-neutral-400 ${LAZY_ROW_CLASS}`}
  >
    <span className={LINE_NUMBER_CLASS}>{row.oldLine}</span>
    <span className={LINE_NUMBER_CLASS}>{row.newLine}</span>
    <span />
    <span className={CODE_CLASS}>{row.text}</span>
  </div>
));
UnifiedContext.displayName = 'UnifiedContext';

/** Unified 形式の、削除または追加の行。 */
const UnifiedChange: FC<{ line: DiffLine; kind: 'added' | 'removed' }> = memo(
  ({ line, kind }) => (
    <div
      className={`grid grid-cols-[2.75rem_2.75rem_1.25rem_1fr] ${
        kind === 'added' ? 'bg-emerald-500/12' : 'bg-red-500/12'
      }`}
      data-diff-row={kind}
    >
      <span className={LINE_NUMBER_CLASS}>
        {kind === 'removed' ? line.lineNumber : ''}
      </span>
      <span className={LINE_NUMBER_CLASS}>
        {kind === 'added' ? line.lineNumber : ''}
      </span>
      <span
        className={`text-center select-none ${
          kind === 'added' ? 'text-emerald-300' : 'text-red-300'
        }`}
        aria-hidden="true"
      >
        {kind === 'added' ? '+' : '−'}
      </span>
      <span className={CODE_CLASS}>
        <KindLabel kind={kind} />
        <LineText line={line} kind={kind} />
      </span>
    </div>
  ),
);
UnifiedChange.displayName = 'UnifiedChange';

/** Split 形式の片側のセル。行が無い側は、斜線で埋める。 */
const SplitCell: FC<{
  line: DiffLine | null;
  kind: 'added' | 'removed';
}> = memo(({ line, kind }) => {
  if (!line) {
    return (
      <div
        className="grid grid-cols-[2.5rem_1fr] bg-[repeating-linear-gradient(135deg,transparent_0_6px,rgb(64_64_64/0.4)_6px_7px)]"
        aria-hidden="true"
      >
        <span />
        <span>&nbsp;</span>
      </div>
    );
  }
  return (
    <div
      className={`grid grid-cols-[2.5rem_1.25rem_1fr] ${
        kind === 'added' ? 'bg-emerald-500/12' : 'bg-red-500/12'
      }`}
      data-diff-row={kind}
    >
      <span className={LINE_NUMBER_CLASS}>{line.lineNumber}</span>
      <span
        className={`text-center select-none ${
          kind === 'added' ? 'text-emerald-300' : 'text-red-300'
        }`}
        aria-hidden="true"
      >
        {kind === 'added' ? '+' : '−'}
      </span>
      <span className={CODE_CLASS}>
        <KindLabel kind={kind} />
        <LineText line={line} kind={kind} />
      </span>
    </div>
  );
});
SplitCell.displayName = 'SplitCell';

/** Split 形式の、変更の無い行の片側のセル。 */
const SplitContextCell: FC<{ lineNumber: number; text: string }> = ({
  lineNumber,
  text,
}) => (
  <div className="grid grid-cols-[2.5rem_1.25rem_1fr] text-neutral-400">
    <span className={LINE_NUMBER_CLASS}>{lineNumber}</span>
    <span />
    <span className={CODE_CLASS}>{text}</span>
  </div>
);

/**
 * Split 形式の、変更の無い行。左右に同じ本文を置くため、右側は読み上げの対象から外す。
 *
 * @param props.row - 変更の無い行。
 */
const SplitContextRow: FC<{ row: DiffContextRow }> = memo(({ row }) => (
  <div
    className={`grid grid-cols-2 divide-x divide-neutral-800 ${LAZY_ROW_CLASS}`}
  >
    <SplitContextCell lineNumber={row.oldLine} text={row.text} />
    <div aria-hidden="true">
      <SplitContextCell lineNumber={row.newLine} text={row.text} />
    </div>
  </div>
));
SplitContextRow.displayName = 'SplitContextRow';

/** 展開した折りたたみの状態。どの計算結果に対する展開かを持ち、結果が変わったら捨てる。 */
interface ExpandedState {
  source: DiffResult;
  /** 展開した折りたたみの、折りたたみの並びの中での番号。 */
  indexes: ReadonlySet<number>;
  /** 直近に展開した折りたたみの番号。フォーカスを移す先を決める。 */
  latest: number | null;
}

/**
 * 2 つの版の差分を、Unified または Split で描画する。
 *
 * 変更の無い行が長く続く部分は折りたたみ、押すと展開する。展開した先頭へフォーカスを移す。
 * Split は、左右の行を同じ行の入れ物に置き、折り返しで高さが変わっても左右がずれないようにする。
 * 計算結果が変わると、展開の状態は捨てる。
 */
export const RevisionDiffView: FC<RevisionDiffViewProps> = ({
  oldLabel,
  newLabel,
  result,
  mode,
}) => {
  const folded = useMemo(() => foldContextRows(result.rows), [result]);
  const [expandedState, setExpandedState] = useState<ExpandedState>({
    source: result,
    indexes: new Set(),
    latest: null,
  });
  const expandedIndexes =
    expandedState.source === result ? expandedState.indexes : EMPTY_INDEXES;
  const rootRef = useRef<HTMLDivElement>(null);

  const expand = (foldIndex: number) =>
    setExpandedState({
      source: result,
      indexes: new Set(expandedIndexes).add(foldIndex),
      latest: foldIndex,
    });

  // ボタンは展開すると消えるため、フォーカスを展開した行の入れ物へ移す。
  useEffect(() => {
    if (expandedState.source !== result || expandedState.latest === null) {
      return;
    }
    rootRef.current
      ?.querySelector<HTMLElement>(
        `[data-fold-expanded="${expandedState.latest}"]`,
      )
      ?.focus();
  }, [expandedState, result]);

  let foldIndex = -1;
  const body = folded.flatMap((row, index) => {
    if (row.kind === 'fold') {
      foldIndex++;
      const currentFold = foldIndex;
      if (!expandedIndexes.has(currentFold)) {
        return [
          <FoldButton
            key={`fold-${index}`}
            rows={row.hiddenRows}
            onExpand={() => expand(currentFold)}
          />,
        ];
      }
      return [
        <div
          key={`fold-${index}`}
          role="group"
          aria-label={`展開した変更のない ${row.hiddenRows.length} 行`}
          tabIndex={-1}
          data-fold-expanded={currentFold}
          className="outline-none focus-visible:ring-1 focus-visible:ring-blue-400/60 focus-visible:ring-inset"
        >
          {row.hiddenRows.map((hidden, hiddenIndex) =>
            mode === 'split' ? (
              <SplitContextRow key={hiddenIndex} row={hidden} />
            ) : (
              <UnifiedContext key={hiddenIndex} row={hidden} />
            ),
          )}
        </div>,
      ];
    }
    if (row.kind === 'context') {
      return [
        mode === 'split' ? (
          <SplitContextRow key={`row-${index}`} row={row} />
        ) : (
          <UnifiedContext key={`row-${index}`} row={row} />
        ),
      ];
    }
    if (mode === 'split') {
      return [
        <ResolvedChangeRow key={`row-${index}`} row={row}>
          {(resolved) => (
            <div className="grid grid-cols-2 divide-x divide-neutral-800">
              <SplitCell line={resolved.removed} kind="removed" />
              <SplitCell line={resolved.added} kind="added" />
            </div>
          )}
        </ResolvedChangeRow>,
      ];
    }
    return [
      <ResolvedChangeRow key={`row-${index}`} row={row}>
        {(resolved) => (
          <>
            {resolved.removed && (
              <UnifiedChange line={resolved.removed} kind="removed" />
            )}
            {resolved.added && (
              <UnifiedChange line={resolved.added} kind="added" />
            )}
          </>
        )}
      </ResolvedChangeRow>,
    ];
  });

  return (
    <div
      ref={rootRef}
      role="group"
      aria-label={`${oldLabel} と ${newLabel} の差分`}
      className="font-mono text-[12.5px] leading-relaxed text-neutral-200"
      data-diff-mode={mode}
    >
      {mode === 'split' && (
        <div className="grid grid-cols-2 divide-x divide-neutral-800 border-b border-neutral-800 font-sans text-xs text-neutral-400">
          <div className="px-3 py-1.5">{oldLabel}</div>
          <div className="px-3 py-1.5">{newLabel}</div>
        </div>
      )}
      {body}
    </div>
  );
};
