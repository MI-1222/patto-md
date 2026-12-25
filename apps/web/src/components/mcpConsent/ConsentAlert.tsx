/**
 * 同意の画面の、失敗の理由の枠。
 *
 * @module
 */

import type React from 'react';

/**
 * 失敗の理由を、読み上げにも通知して示す。
 *
 * @param props - 表示する文言。
 */
export const ConsentAlert: React.FC<{ message: string }> = ({ message }) => (
  <p
    role="alert"
    className="rounded-surface border border-danger/40 bg-danger/10 p-3 text-sm wrap-anywhere text-danger"
  >
    {message}
  </p>
);
