/**
 * 文書の API のルーターが共有する補助。
 *
 * @module
 */

import type { Context } from 'hono';
import {
  checkOwnerStorageQuota,
  type DocumentOwner,
  type StorageAddition,
} from '../../lib/storage/storage-quota.ts';
import type { AppEnv } from '../../types.ts';
import { respondDatabaseError, errorBody } from '../../lib/http/responses.ts';

/**
 * 所有者の保存容量と文書数の上限を確かめ、超える場合は 403、確かめられない場合は 500 の応答を返す。
 *
 * @param c - 要求のコンテキスト。
 * @param owner - 所有者。
 * @param addition - 要求で増える分。
 * @param excludeDocumentId - 集計から除く文書の ID (更新と再公開の対象)。
 * @returns 拒否の応答。上限を超えなければ `null`。
 */
export async function respondIfStorageQuotaExceeded(
  c: Context<AppEnv>,
  owner: DocumentOwner,
  addition: StorageAddition,
  excludeDocumentId?: string,
): Promise<Response | null> {
  let violation: string | null;
  try {
    violation = await checkOwnerStorageQuota(
      c.env.DB,
      owner,
      addition,
      excludeDocumentId,
    );
  } catch (error) {
    console.error('D1保存容量集計エラー:', error);
    return respondDatabaseError(c);
  }
  return violation ? c.json(errorBody(violation), 403) : null;
}
