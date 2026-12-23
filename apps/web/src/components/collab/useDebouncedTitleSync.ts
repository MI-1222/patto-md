/**
 * 同時編集の題名の入力と、部屋への送信。
 *
 * @module
 */

import { useCallback, useEffect, useState } from 'react';
import { MAX_TITLE_LENGTH } from '@patto-md/shared';
import type { CollabSession } from '../../lib/collab/session';

/** 題名の送信を、入力のたびに行わず、まとめる時間 (ミリ秒)。 */
const TITLE_SEND_DEBOUNCE_MS = 500;

/**
 * 題名を、入力が止まってから部屋へ送る。
 *
 * 空の題名と長すぎる題名は、部屋が断るため送らない。
 * 保護された文書では、題名が伏せられて空で渡される。入力されるまでは、不正とせず、送らない。
 *
 * @param session - 部屋との接続。接続の前は `null`。
 * @param initialTitle - 開いた時点の題名。
 * @returns 入力中の題名、不正な入力か、入力の受け付けと、待たずに送る操作。
 */
export function useDebouncedTitleSync(
  session: CollabSession | null,
  initialTitle: string,
) {
  const [title, setTitle] = useState(initialTitle);
  /** 部屋へ送っていない入力があるか。 */
  const [isEdited, setIsEdited] = useState(false);
  const titleLength = [...title.trim()].length;
  const isOutOfRange = titleLength === 0 || titleLength > MAX_TITLE_LENGTH;

  /** 送っていない題名があれば、部屋へ送る。 */
  const flush = useCallback(() => {
    if (!session || !isEdited || isOutOfRange) {
      return;
    }
    session.connection.sendMeta({ title: title.trim() });
    setIsEdited(false);
  }, [session, isEdited, isOutOfRange, title]);

  useEffect(() => {
    const timer = setTimeout(flush, TITLE_SEND_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [flush]);

  /** 題名の入力を受け付ける。 */
  const change = (next: string) => {
    setIsEdited(true);
    setTitle(next);
  };

  return {
    /** 入力中の題名。 */
    title,
    /** 入力した題名が、空 (前後の空白は除く) か長すぎるか。入力する前は `false`。 */
    isInvalid: isEdited && isOutOfRange,
    change,
    flush,
  };
}
