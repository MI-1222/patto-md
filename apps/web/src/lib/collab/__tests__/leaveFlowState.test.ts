import { describe, it, expect } from 'vitest';
import {
  INITIAL_LEAVE_FLOW,
  leaveFlowReducer,
  type LeaveFlowEvent,
  type LeaveFlowPhase,
  type LeaveFlowState,
} from '../leaveFlowState';

/** 遷移で変わる値。`null` は、状態も値も変えない (無視する) セル。 */
type Transition = Partial<LeaveFlowState> | null;

/** 遷移の前の値。設定と保持を見分けるため、イベントの値と違う値にする。 */
const BEFORE = { othersPresent: false, statusCountAtWait: 3 };

/** テストで送るイベント。 */
const EVENTS: Record<LeaveFlowEvent['type'], LeaveFlowEvent> = {
  opened: { type: 'opened', othersPresent: true },
  cancelled: { type: 'cancelled' },
  waitStarted: { type: 'waitStarted', statusCount: 7 },
  saveFailed: { type: 'saveFailed' },
  left: { type: 'left' },
};

/** 状態を行、イベントを列にした遷移表。 */
const TABLE: Record<
  LeaveFlowPhase,
  Record<LeaveFlowEvent['type'], Transition>
> = {
  idle: {
    opened: { phase: 'confirming', othersPresent: true },
    cancelled: null,
    waitStarted: null,
    saveFailed: null,
    left: null,
  },
  confirming: {
    // 確認の最中は、ほかの操作を受け付けないため、開き直さない。
    opened: null,
    cancelled: { phase: 'idle' },
    waitStarted: { phase: 'waitingSave', statusCountAtWait: 7 },
    saveFailed: null,
    left: { phase: 'idle' },
  },
  waitingSave: {
    opened: null,
    // 保存を待つ間は、取りやめない。
    cancelled: null,
    waitStarted: null,
    saveFailed: { phase: 'failed' },
    left: { phase: 'idle' },
  },
  failed: {
    opened: null,
    cancelled: { phase: 'idle' },
    waitStarted: { phase: 'waitingSave', statusCountAtWait: 7 },
    saveFailed: null,
    left: { phase: 'idle' },
  },
};

/** 遷移表の全セル。 */
const CELLS = Object.entries(TABLE).flatMap(([phase, row]) =>
  Object.entries(row).map(([type, transition]) => ({
    phase: phase as LeaveFlowPhase,
    type: type as LeaveFlowEvent['type'],
    transition,
  })),
);

describe('leaveFlowReducer', () => {
  it('初期状態は、確認を開いていない。', () => {
    expect(INITIAL_LEAVE_FLOW).toEqual({
      phase: 'idle',
      othersPresent: false,
      statusCountAtWait: 0,
    });
  });

  it.each(CELLS)('$phase-$type', ({ phase, type, transition }) => {
    const before: LeaveFlowState = { phase, ...BEFORE };

    const after = leaveFlowReducer(before, EVENTS[type]);

    if (transition === null) {
      expect(after).toBe(before);
      return;
    }
    expect(after).toEqual({ ...before, ...transition });
  });
});
