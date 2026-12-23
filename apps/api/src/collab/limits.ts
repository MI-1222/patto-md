/**
 * 同時編集の接続の、無操作と継続時間の上限の判定。
 *
 * 休止をまたいで保つため、接続ごとの時刻は、WebSocket の添付 (`serializeAttachment`) に持たせる。
 * この判定は、接続の記録と現在の時刻だけを入力にする純粋な関数で、Durable Objects の外で検査できる。
 *
 * @module
 */

import {
  COLLAB_CLOSE_IDLE,
  COLLAB_CLOSE_SESSION_LIMIT,
  COLLAB_IDLE_LIMIT_MS,
  COLLAB_SESSION_LIMIT_MS,
} from '@patto-md/shared';

/** 接続の操作の記録。 */
export interface ConnectionActivity {
  /** 接続の識別子。 */
  id: string;
  /** 読み取り専用か。 */
  readOnly: boolean;
  /** 接続を受け付けた時刻 (ミリ秒)。 */
  connectedAt: number;
  /** 最後に操作した時刻 (ミリ秒)。操作が無い間は、接続を受け付けた時刻。 */
  lastActivityAt: number;
}

/** 接続を閉じる理由。 */
export type ExpiryReason = 'idle' | 'session-limit';

/** 閉じる理由ごとの、Close Code と、接続へ伝える文言。 */
export const EXPIRY_CLOSE: Record<
  ExpiryReason,
  { code: number; message: string }
> = {
  idle: { code: COLLAB_CLOSE_IDLE, message: '操作が無いため、切断しました。' },
  'session-limit': {
    code: COLLAB_CLOSE_SESSION_LIMIT,
    message: '接続の継続時間の上限に達したため、切断しました。',
  },
};

/**
 * 閉じるべき接続を判定する。
 *
 * - 継続時間の上限 (`COLLAB_SESSION_LIMIT_MS`) を超えた接続は、役割によらず閉じる。
 * - 編集できる接続は、自分の最後の操作から `COLLAB_IDLE_LIMIT_MS` が過ぎたら閉じる。
 * - 読み取り専用の接続は、入ってからと、編集できるどの接続の最後の操作からも、`COLLAB_IDLE_LIMIT_MS` が過ぎたら閉じる。
 *   他の人の編集を眺めているだけの接続を、編集が続く間は閉じないためである。
 *   閲覧だけの接続の出入りは、他の閲覧だけの接続を延命しない。
 *
 * @param activities - 部屋の全接続の記録。
 * @param now - 現在の時刻 (ミリ秒)。
 * @returns 閉じるべき接続の識別子と、その理由。
 */
export function findExpiredConnections(
  activities: readonly ConnectionActivity[],
  now: number,
): Map<string, ExpiryReason> {
  const expired = new Map<string, ExpiryReason>();
  for (const activity of activities) {
    if (now - activity.connectedAt >= COLLAB_SESSION_LIMIT_MS) {
      expired.set(activity.id, 'session-limit');
    }
  }
  // 部屋が使われている根拠は、編集できる接続の操作だけとする。
  // 継続時間の上限で閉じる接続の操作は、根拠にしない。
  const editorLastActivity = activities
    .filter((activity) => !activity.readOnly && !expired.has(activity.id))
    .reduce((latest, activity) => Math.max(latest, activity.lastActivityAt), 0);
  for (const activity of activities) {
    if (expired.has(activity.id)) {
      continue;
    }
    // 閲覧だけの接続は、入ってからの時間と、編集できる接続の最後の操作の新しい方から数える。
    const lastActivityAt = activity.readOnly
      ? Math.max(activity.connectedAt, editorLastActivity)
      : activity.lastActivityAt;
    if (now - lastActivityAt >= COLLAB_IDLE_LIMIT_MS) {
      expired.set(activity.id, 'idle');
    }
  }
  return expired;
}
