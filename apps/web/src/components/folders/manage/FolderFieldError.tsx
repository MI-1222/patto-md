import type { FC } from 'react';

/** `FolderFieldError` の `props` 定義。 */
interface FolderFieldErrorProps {
  /** 誤りの文言。 */
  message: string | undefined;
}

/**
 * フォルダの設定の、項目や操作の誤りの表示。
 *
 * @param props - 誤りの文言。
 * @returns 誤りの表示。誤りが無ければ `null`。
 */
export const FolderFieldError: FC<FolderFieldErrorProps> = ({ message }) =>
  message ? (
    <p role="alert" className="mt-1 text-xs text-red-400">
      {message}
    </p>
  ) : null;
