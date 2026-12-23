/**
 * 同時編集の通信で、API とクライアントが共有する型。
 *
 * @module
 */

/** 同時編集に参加する権限の種別。`edit` は文書の管理、`modify` は本文の更新だけを許すトークン (所有者は `edit`)。 */
export type CollabRole = 'edit' | 'modify';

/** 同時編集のチケット発行 (`POST /api/documents/:id/collab/ticket`) のレスポンス。 */
export interface CollabTicketResponse {
  /** WebSocket の接続に使う、短い期限のチケット。 */
  ticket: string;
  /** チケットの有効期限 (ISO 8601)。 */
  expiresAt: string;
  /** チケットが示す権限の種別。 */
  role: CollabRole;
}

/** 保存の状態の通知 (部屋から) の内容。 */
export type CollabSaveStatusPayload =
  /** 文書への保存に成功。`updatedAt` は新しい版の日時 (確定する編集が無かった場合は `null`)。`pending` は、保存後にも未保存の編集があるか。 */
  | { type: 'saved'; updatedAt: string | null; pending: boolean }
  /** 文書への保存に失敗、または題名と概要が不正。保存の失敗では、編集は部屋に残り、後で再試行する。 */
  | {
      type: 'error';
      reason: 'quota' | 'too-large' | 'failed' | 'invalid';
      message: string;
    };

/** 部屋からの状態の通知の内容。保存の状態に加え、接続の役割 (読み取り専用で参加したこと) を伝える。 */
export type CollabStatusPayload =
  | CollabSaveStatusPayload
  /** 接続が読み取り専用で参加した。`full` は、編集できる人数の上限に達していたため。 */
  | { type: 'readonly'; reason: 'full' };
