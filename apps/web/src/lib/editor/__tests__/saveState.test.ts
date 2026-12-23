import { describe, it, expect } from 'vitest';
import {
  INITIAL_SAVE_STATE,
  saveReducer,
  type SaveEvent,
  type SavePhase,
  type SaveState,
} from '../saveState';

/** 遷移で変わる値。`null` は、状態も値も変えない (無視する) セル。 */
type Transition = Partial<SaveState> | null;

/** 遷移の前の値。消去と保持を見分けるため、すべての値を、初期値と違う値にする。 */
const BEFORE: Omit<SaveState, 'phase'> = {
  progressMessage: '送信中',
  progressPercent: 40,
  errorMessage: '前回のエラー',
  unresolvedPaths: ['a.png'],
  allowedMissingPaths: new Set(['a.png']),
};

/** テストで送るイベント。 */
const EVENTS: Record<SaveEvent['type'], SaveEvent> = {
  started: { type: 'started' },
  progressed: { type: 'progressed', message: '完了処理中', percent: 90 },
  stopped: { type: 'stopped', errorMessage: '保存に失敗しました。' },
  unresolvedFound: {
    type: 'unresolvedFound',
    paths: ['b.png', 'c.png'],
    errorMessage: '画像がありません。',
  },
  consentChanged: { type: 'consentChanged', allowed: false },
  noticed: { type: 'noticed', message: '保存し直してください。' },
};

/** 中止は、どの段階からでも、一覧と同意を消して待機に戻る。 */
const STOPPED: Transition = {
  phase: 'idle',
  errorMessage: '保存に失敗しました。',
  unresolvedPaths: null,
  allowedMissingPaths: null,
};

/** 状態を行、イベントを列にした遷移表。 */
const TABLE: Record<SavePhase, Record<SaveEvent['type'], Transition>> = {
  idle: {
    started: {
      phase: 'saving',
      progressMessage: '更新処理を開始中...',
      progressPercent: 5,
      errorMessage: null,
      unresolvedPaths: null,
    },
    // 中止の後に遅れて届いた進捗。
    progressed: null,
    stopped: STOPPED,
    // 未解決の画像は、保存の途中でだけ見つかる。
    unresolvedFound: null,
    consentChanged: { allowedMissingPaths: null },
    noticed: { errorMessage: '保存し直してください。' },
  },
  saving: {
    // 保存の間は、保存を始められない。
    started: null,
    progressed: { progressMessage: '完了処理中', progressPercent: 90 },
    stopped: STOPPED,
    unresolvedFound: {
      phase: 'idle',
      errorMessage: '画像がありません。',
      unresolvedPaths: ['b.png', 'c.png'],
      allowedMissingPaths: null,
    },
    // 保存の間は、同意の欄を表示しない。
    consentChanged: null,
    noticed: { errorMessage: '保存し直してください。' },
  },
};

/** 遷移表の全セル。 */
const CELLS = Object.entries(TABLE).flatMap(([phase, row]) =>
  Object.entries(row).map(([type, transition]) => ({
    phase: phase as SavePhase,
    type: type as SaveEvent['type'],
    transition,
  })),
);

describe('saveReducer', () => {
  it('初期状態は、待機中で、エラーも同意も無い。', () => {
    expect(INITIAL_SAVE_STATE).toEqual({
      phase: 'idle',
      progressMessage: '',
      progressPercent: 0,
      errorMessage: null,
      unresolvedPaths: null,
      allowedMissingPaths: null,
    });
  });

  it.each(CELLS)('$phase-$type', ({ phase, type, transition }) => {
    const before: SaveState = { phase, ...BEFORE };

    const after = saveReducer(before, EVENTS[type]);

    if (transition === null) {
      expect(after).toBe(before);
      return;
    }
    expect(after).toEqual({ ...before, ...transition });
  });

  it('同意すると、示している未解決のパスに限って許可する。', () => {
    const before: SaveState = {
      ...INITIAL_SAVE_STATE,
      unresolvedPaths: ['b.png', 'c.png'],
    };

    const after = saveReducer(before, {
      type: 'consentChanged',
      allowed: true,
    });

    expect(after.allowedMissingPaths).toEqual(new Set(['b.png', 'c.png']));
  });

  it('進捗の割合を省いた場合は、割合を保って、文言だけを変える。', () => {
    const before: SaveState = { phase: 'saving', ...BEFORE };

    const after = saveReducer(before, {
      type: 'progressed',
      message: '最新の本文を取得中...',
    });

    expect(after).toEqual({
      ...before,
      progressMessage: '最新の本文を取得中...',
    });
  });
});
