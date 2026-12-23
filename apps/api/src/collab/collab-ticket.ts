/**
 * 同時編集の WebSocket の接続に使う、短命のチケットの発行と検証。
 *
 * ブラウザの WebSocket は `Authorization` ヘッダーを付けられない。そのため、既存の認可 (セッション、
 * `edit` / `modify` トークン) を通した要求にチケットを発行し、接続の要求ではチケットだけを検証する。
 * 署名の鍵は、文書のパスコードのハッシュを含む。パスコードを変更すると、発行済みのチケットは無効になる。
 *
 * @module
 */

import {
  COLLAB_TICKET_TTL_SECONDS as SHARED_COLLAB_TICKET_TTL_SECONDS,
  type CollabRole,
} from '@patto-md/shared';
import { sign, verify } from 'hono/jwt';
import type { AppBindings } from '../types.ts';
import { resolveJwtSecret } from '../lib/auth/view-token.ts';

/** チケットの有効期間 (秒)。発行から接続までの間だけ有効にする。 */
export const COLLAB_TICKET_TTL_SECONDS = SHARED_COLLAB_TICKET_TTL_SECONDS;

/** チケットの持ち主が持つ、編集の権限。 */
export type CollabTicketRole = CollabRole;

/** チケットの署名の対象。 */
interface CollabTicketPayload {
  /** 接続できる文書の識別子。 */
  docId: string;
  /** 用途。他の JWT をチケットとして使えないようにする。 */
  purpose: 'collab';
  /** 認可で確かめた編集の権限。 */
  role: CollabTicketRole;
  /** 発行日時 (Unix 秒)。 */
  iat: number;
  /** 有効期限 (Unix 秒)。 */
  exp: number;
  [key: string]: unknown;
}

/** 署名の鍵を、文書のパスコードのハッシュから導く。 */
function resolveTicketSecret(
  env: Partial<AppBindings>,
  passcodeHash: string | null,
): string {
  return `${resolveJwtSecret(env)}:collab:${passcodeHash ?? ''}`;
}

/**
 * 同時編集のチケットを発行する。
 *
 * @param env - 環境のバインディング。
 * @param docId - 接続する文書の識別子。
 * @param passcodeHash - 文書のパスコードのハッシュ。無い場合は `null`。
 * @param role - 認可で確かめた編集の権限。
 * @returns チケットと、有効期限の日時。
 * @throws {Error} 署名用の秘密鍵を解決できない場合。
 */
export async function createCollabTicket(
  env: Partial<AppBindings>,
  docId: string,
  passcodeHash: string | null,
  role: CollabTicketRole,
): Promise<{ ticket: string; expiresAt: string }> {
  const now = Math.floor(Date.now() / 1000);
  const payload: CollabTicketPayload = {
    docId,
    purpose: 'collab',
    role,
    iat: now,
    exp: now + COLLAB_TICKET_TTL_SECONDS,
  };
  const ticket = await sign(payload, resolveTicketSecret(env, passcodeHash));
  return { ticket, expiresAt: new Date(payload.exp * 1000).toISOString() };
}

/**
 * 同時編集のチケットを検証する。
 *
 * @param env - 環境のバインディング。
 * @param ticket - 検証するチケット。
 * @param docId - 接続しようとしている文書の識別子。
 * @param passcodeHash - 文書の現在のパスコードのハッシュ。無い場合は `null`。
 * @returns 有効なら編集の権限、無効なら `null`。
 * @throws {Error} 署名用の秘密鍵を解決できない場合。
 */
export async function verifyCollabTicket(
  env: Partial<AppBindings>,
  ticket: string,
  docId: string,
  passcodeHash: string | null,
): Promise<CollabTicketRole | null> {
  const secret = resolveTicketSecret(env, passcodeHash);
  let payload: CollabTicketPayload;
  try {
    payload = (await verify(
      ticket,
      secret,
      'HS256',
    )) as unknown as CollabTicketPayload;
  } catch {
    return null;
  }
  if (
    payload.purpose !== 'collab' ||
    payload.docId !== docId ||
    (payload.role !== 'edit' && payload.role !== 'modify')
  ) {
    return null;
  }
  return payload.role;
}
