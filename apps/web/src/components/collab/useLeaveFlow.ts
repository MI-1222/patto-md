/**
 * 同時編集から退出する (自分だけなら終える) 流れ。
 *
 * @module
 */

import { useCallback, useEffect, useReducer, useRef } from 'react';
import {
  INITIAL_LEAVE_FLOW,
  leaveFlowReducer,
} from '../../lib/collab/leaveFlowState';
import type { CollabSnapshot } from '../../lib/collab/connection';
import type { CollabSession } from '../../lib/collab/session';

/** 退出の前に、未保存の編集の保存の通知を待つ時間の上限 (ミリ秒)。 */
const LEAVE_SAVE_WAIT_MS = 5_000;

/** `useLeaveFlow` の引数。 */
export interface UseLeaveFlowOptions {
  /** 部屋との接続。接続の前は `null`。 */
  session: CollabSession | null;
  /** 部屋との接続の状態。 */
  snapshot: CollabSnapshot;
  /** 未保存の編集があるか。 */
  isDirty: boolean;
  /** 保存を要求できるか。 */
  canSave: boolean;
  /** 退出を確定したときに、保存の前に呼ぶ。 */
  onBeforeLeave: () => void;
  /** 接続を閉じた後に呼ぶ。 */
  onLeave: () => void;
}

/**
 * 退出の確認と、退出の前の保存の待ちを扱う。
 *
 * 未保存の編集は、保存の通知を待ってから離れる。離れた先の閲覧ページで、古い本文が見えないようにするためである。
 * 待ち時間が尽きたら離れる。尽きた場合の未保存の編集は、部屋が最後の接続の終了後に確定を試みる。
 * 保存の失敗や接続の切れは、黙って離れず、確認の画面で知らせて、やり直せるようにする。
 *
 * @param options - 接続と、保存の状態、退出の通知。
 * @returns 確認の表示の状態と操作。
 */
export function useLeaveFlow({
  session,
  snapshot,
  isDirty,
  canSave,
  onBeforeLeave,
  onLeave,
}: UseLeaveFlowOptions) {
  const [{ phase, othersPresent, statusCountAtWait }, dispatch] = useReducer(
    leaveFlowReducer,
    INITIAL_LEAVE_FLOW,
  );
  const onLeaveRef = useRef(onLeave);
  useEffect(() => {
    onLeaveRef.current = onLeave;
  }, [onLeave]);

  /** 接続を閉じて、画面を離れる。 */
  const finish = useCallback(() => {
    session?.connection.disconnect();
    dispatch({ type: 'left' });
    onLeaveRef.current();
  }, [session]);

  const isWaiting = phase === 'waitingSave';

  useEffect(() => {
    if (!isWaiting) {
      return;
    }
    const timer = setTimeout(finish, LEAVE_SAVE_WAIT_MS);
    return () => clearTimeout(timer);
  }, [isWaiting, finish]);

  const connected = snapshot.state === 'connected';
  const saveFailedWhileWaiting =
    snapshot.statusCount > statusCountAtWait &&
    snapshot.status?.type === 'error';
  useEffect(() => {
    if (!isWaiting) {
      return;
    }
    if (!isDirty) {
      finish();
    } else if (!connected || saveFailedWhileWaiting) {
      dispatch({ type: 'saveFailed' });
    }
  }, [isWaiting, isDirty, connected, saveFailedWhileWaiting, finish]);

  /** 確認を開く。 */
  const open = (hasOthers: boolean) =>
    dispatch({ type: 'opened', othersPresent: hasOthers });

  /** 確認を取りやめる。保存を待つ間は、取りやめない。 */
  const cancel = () => dispatch({ type: 'cancelled' });

  /** 退出を確定する。未保存の編集があれば、保存を要求して待つ。 */
  const confirm = () => {
    if (isWaiting) {
      return;
    }
    onBeforeLeave();
    if (session && canSave && isDirty) {
      session.connection.requestSave();
      dispatch({ type: 'waitStarted', statusCount: snapshot.statusCount });
      return;
    }
    finish();
  };

  return {
    /** 退出の確認を開いているか。保存を待つ間と、失敗を知らせる間も含む。 */
    isOpen: phase !== 'idle',
    /** 退出の前の、保存の通知を待っているか。 */
    isWaiting,
    /** 保存の失敗か接続の切れで、退出を止めたか。 */
    hasFailed: phase === 'failed',
    /** 確認を開いた時点で、ほかの参加者がいたか。 */
    othersPresentAtOpen: othersPresent,
    open,
    cancel,
    confirm,
  };
}
