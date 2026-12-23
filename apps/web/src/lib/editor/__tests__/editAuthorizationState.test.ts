import { describe, it, expect } from 'vitest';
import {
  INITIAL_EDIT_AUTHORIZATION,
  editAuthorizationReducer,
  type EditAuthorizationEvent,
  type EditAuthorizationPhase,
  type EditAuthorizationState,
} from '../editAuthorizationState';

/** 遷移で変わる値。`null` は、状態も値も変えない (無視する) セル。 */
type Transition = Partial<EditAuthorizationState> | null;

/** 遷移の前の照会の回数。無視と保持を見分けるため、初期値と違う値にする。 */
const RECHECK_COUNT_BEFORE = 2;

/** 編集を許可した状態で、トークンで認可した要求が拒否されたときの遷移。 */
const TOKEN_REJECTED: Transition = {
  phase: 'needsToken',
  notice: 'tokenDiscarded',
  recheckCount: 3,
};

/** 編集を許可した状態で、セッションで認可した要求が拒否されたときの遷移。 */
const SESSION_REJECTED: Transition = {
  phase: 'needsToken',
  notice: 'sessionRejected',
};

/** 編集を許可した状態の行。認可の手段によらず、同じ遷移になる。 */
const GRANTED_ROW: Record<EditAuthorizationEvent, Transition> = {
  tokenFound: null,
  recheckStarted: null,
  ownerConfirmed: null,
  ownerDenied: null,
  ownerCheckFailed: null,
  sessionRejected: SESSION_REJECTED,
  tokenRejected: TOKEN_REJECTED,
  manualTokenAccepted: null,
};

/** 状態を行、イベントを列にした遷移表。 */
const TABLE: Record<
  EditAuthorizationPhase,
  Record<EditAuthorizationEvent, Transition>
> = {
  checking: {
    tokenFound: { phase: 'grantedByToken' },
    recheckStarted: null,
    ownerConfirmed: { phase: 'grantedBySession', notice: null },
    ownerDenied: { phase: 'needsToken' },
    ownerCheckFailed: { phase: 'needsToken', notice: 'ownershipCheckFailed' },
    // 編集を許可していない間は、保存も本文の取得もしないため、拒否は届かない。
    sessionRejected: null,
    tokenRejected: null,
    manualTokenAccepted: null,
  },
  needsToken: {
    tokenFound: { phase: 'grantedByToken' },
    recheckStarted: { phase: 'checking' },
    // 照会の結果は、確認中にだけ受け付ける。
    ownerConfirmed: null,
    ownerDenied: null,
    ownerCheckFailed: null,
    sessionRejected: null,
    tokenRejected: null,
    manualTokenAccepted: { phase: 'grantedByToken', notice: null },
  },
  grantedByToken: GRANTED_ROW,
  grantedBySession: GRANTED_ROW,
};

/** 遷移表の全セル。 */
const CELLS = Object.entries(TABLE).flatMap(([phase, row]) =>
  Object.entries(row).map(([event, transition]) => ({
    phase: phase as EditAuthorizationPhase,
    event: event as EditAuthorizationEvent,
    transition,
  })),
);

describe('editAuthorizationReducer', () => {
  it('初期状態は、確認中で、案内が無い。', () => {
    expect(INITIAL_EDIT_AUTHORIZATION).toEqual({
      phase: 'checking',
      notice: null,
      recheckCount: 0,
    });
  });

  it.each(CELLS)('$phase-$event', ({ phase, event, transition }) => {
    // 案内の設定と保持を見分けるため、遷移の後の値と違う案内から始める。
    const before: EditAuthorizationState = {
      phase,
      notice:
        transition?.notice === 'tokenDiscarded'
          ? 'sessionRejected'
          : 'tokenDiscarded',
      recheckCount: RECHECK_COUNT_BEFORE,
    };

    const after = editAuthorizationReducer(before, event);

    if (transition === null) {
      expect(after).toBe(before);
      return;
    }
    expect(after).toEqual({ ...before, ...transition });
  });
});
