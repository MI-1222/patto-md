/**
 * アクションバーと、文書の一覧の行の操作の結果の通知。
 *
 * @module
 */

import { useCallback, useRef, useState } from 'react';
import { LIVE_REGION_REANNOUNCE_DELAY_MS } from '../../lib/ui/liveRegion';
import { useResettableTimeout } from '../../lib/ui/useResettableTimeout';

/** 通知を表示しておく時間 (ミリ秒)。 */
const FEEDBACK_DISPLAY_MS = 2000;

/** 通知の対象のボタン。 */
export type FeedbackTarget =
  | 'markdown'
  | 'url'
  | 'admin-url'
  | 'download-archive'
  | 'download-markdown'
  | 'action'
  | 'claim'
  | null;

/**
 * 操作の結果の通知を、一定時間だけ持つ。
 *
 * @returns 通知の対象のボタン `target` と文言 `message` (無ければ `null`)、失敗か `isError`、通知する `notify`。
 *   `notify` は描画をまたいで同じ関数である。
 */
export function useActionFeedback() {
  /**
   * 表示中の通知。対象のボタンと文言を持つ。通知が無ければ `null`。
   * 同じ文言を入れ直すまでの間は、対象を保ったまま文言だけを `null` にする。
   */
  const [feedback, setFeedback] = useState<{
    target: FeedbackTarget;
    message: string | null;
    isError: boolean;
  } | null>(null);
  /** 通知を消すタイマーと、同じ文言を入れ直すタイマーを兼ねる。予約は常に 1 つだけ持つ。 */
  const feedbackTimeout = useResettableTimeout();
  /**
   * 表示中、または入れ直しを待っている通知の文言。
   *
   * 固定の `notify` から、同じ文言の通知し直しかを判定するために持つ。
   * 入れ直しを待つ間も文言を持ち続け、その間の同じ文言の通知でも、空の時間を置いてから入れ直す。
   */
  const feedbackMessageRef = useRef<string | null>(null);

  /**
   * 通知の文言と対象のボタンを設定し、一定時間の後に消す。
   *
   * 表示中に呼び直すと、前の通知を消す予約を取り消し、この呼び出しから数え直す。
   * 表示中の文言と同じ文言で呼ぶと、文言をいったん空にし、少し後に入れ直す。
   * 文言が変わらないとライブリージョンの変化にならず、スクリーンリーダーが読み上げ直さない場合があるためである。
   * 対象のボタンの完了の表示は、入れ直すまでの間も続ける。
   * 失敗と、一部だけの成功は、`isError` を真にして、成功と見分けられるようにする。
   */
  const notify = useCallback(
    (target: FeedbackTarget, message: string, isError = false) => {
      const hideFeedback = () => {
        feedbackMessageRef.current = null;
        setFeedback(null);
      };
      const showMessage = () => {
        feedbackMessageRef.current = message;
        setFeedback({ target, message, isError });
        feedbackTimeout.schedule(hideFeedback, FEEDBACK_DISPLAY_MS);
      };

      if (feedbackMessageRef.current === message) {
        setFeedback({ target, message: null, isError });
        feedbackTimeout.schedule(showMessage, LIVE_REGION_REANNOUNCE_DELAY_MS);
        return;
      }
      showMessage();
    },
    [feedbackTimeout],
  );

  return {
    /** 表示中の通知の対象のボタン。通知が無ければ `null`。 */
    target: feedback?.target ?? null,
    /** 表示中の通知の文言。通知が無い間と、同じ文言を入れ直すまでの間は `null`。 */
    message: feedback?.message ?? null,
    /** 表示中の通知が失敗 (一部だけの成功を含む) か。 */
    isError: feedback?.isError ?? false,
    notify,
  };
}
