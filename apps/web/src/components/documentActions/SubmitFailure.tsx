/**
 * モーダルの送信の失敗の理由。
 *
 * @module
 */

import { useEffect, useRef, type FC } from 'react';

/** `SubmitFailure` の `props`。 */
export interface SubmitFailureProps {
  /** 失敗の理由。 */
  message: string;
}

/**
 * 送信に失敗した理由を示し、フォーカスを移す。
 *
 * 確定のボタンは送信中に無効になり、フォーカスを失うブラウザがあるためである。
 * 送信中はモーダルの中のほかの入力欄とボタンも無効のため、利用者の移動を奪うことはない。
 *
 * @param props - 失敗の理由。
 */
export const SubmitFailure: FC<SubmitFailureProps> = ({ message }) => {
  const messageRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    messageRef.current?.focus();
  }, [message]);

  return (
    <p
      ref={messageRef}
      role="alert"
      tabIndex={-1}
      className="text-sm text-danger outline-none"
    >
      {message}
    </p>
  );
};
