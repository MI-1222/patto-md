/**
 * 同意の画面の、失敗の理由の枠。
 *
 * @module
 */

import type React from 'react';

/** `ConsentAlert` の `props`。 */
export interface ConsentAlertProps {
  /** 表示する文言。 */
  message: string;
  /** 枠の要素。操作の失敗の後に、フォーカスを移す場合に渡す。 */
  ref?: React.Ref<HTMLParagraphElement>;
}

/**
 * 失敗の理由を、読み上げにも通知して示す。
 *
 * @param props - 表示する文言と、枠の要素の参照。
 */
export const ConsentAlert: React.FC<ConsentAlertProps> = ({ message, ref }) => (
  <p
    ref={ref}
    role="alert"
    tabIndex={ref ? -1 : undefined}
    className="rounded-surface border border-danger/40 bg-danger/10 p-3 text-sm wrap-anywhere text-danger outline-none"
  >
    {message}
  </p>
);
