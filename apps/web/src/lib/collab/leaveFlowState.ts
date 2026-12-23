/**
 * 同時編集から退出する流れの状態遷移。
 *
 * @module
 */

/** 退出の流れの段階。 */
export type LeaveFlowPhase =
  /** 確認を開いていない。 */
  | 'idle'
  /** 退出の確認を開いている。 */
  | 'confirming'
  /** 退出の前の、未保存の編集の保存を待っている。 */
  | 'waitingSave'
  /** 保存が、失敗または接続の切れで済まなかった。確認を開いたまま知らせる。 */
  | 'failed';

/** 退出の流れの状態。 */
export interface LeaveFlowState {
  /** 段階。 */
  phase: LeaveFlowPhase;
  /** 確認を開いた時点の、ほかの参加者の有無。確認の最中に、文言が入れ替わらないようにする。 */
  othersPresent: boolean;
  /** 保存の待ちを始めた時点の、部屋からの通知の回数。これより後の失敗の通知だけを、待ちの失敗として扱う。 */
  statusCountAtWait: number;
}

/** 退出の流れを進めるイベント。 */
export type LeaveFlowEvent =
  /** 退出の確認を開いた。 */
  | { type: 'opened'; othersPresent: boolean }
  /** 確認を取りやめた。 */
  | { type: 'cancelled' }
  /** 保存を要求し、完了を待ち始めた。 */
  | { type: 'waitStarted'; statusCount: number }
  /** 待っていた保存が、済まなかった。 */
  | { type: 'saveFailed' }
  /** 退出した。 */
  | { type: 'left' };

/** 退出の流れの初期状態。 */
export const INITIAL_LEAVE_FLOW: LeaveFlowState = {
  phase: 'idle',
  othersPresent: false,
  statusCountAtWait: 0,
};

/**
 * 退出の流れの状態を、イベントに応じて進める。
 *
 * @param state - 現在の状態。
 * @param event - 起きたイベント。
 * @returns 次の状態。受け付けないイベントは、`state` をそのまま返す。
 */
export function leaveFlowReducer(
  state: LeaveFlowState,
  event: LeaveFlowEvent,
): LeaveFlowState {
  const isConfirming = state.phase === 'confirming' || state.phase === 'failed';

  switch (event.type) {
    case 'opened':
      return state.phase === 'idle'
        ? {
            ...state,
            phase: 'confirming',
            othersPresent: event.othersPresent,
          }
        : state;
    case 'cancelled':
      return isConfirming ? { ...state, phase: 'idle' } : state;
    case 'waitStarted':
      return isConfirming
        ? {
            ...state,
            phase: 'waitingSave',
            statusCountAtWait: event.statusCount,
          }
        : state;
    case 'saveFailed':
      return state.phase === 'waitingSave'
        ? { ...state, phase: 'failed' }
        : state;
    case 'left':
      return state.phase === 'idle' ? state : { ...state, phase: 'idle' };
    default: {
      const unhandled: never = event;
      return unhandled;
    }
  }
}
