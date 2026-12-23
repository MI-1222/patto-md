/**
 * MCP ツールの実行前後に使う、権限と容量の確認。
 *
 * REST と同じ判定を呼び、拒否や失敗の理由をツールのエラーの文言として返す。
 *
 * @module
 */

import { Buffer } from 'node:buffer';
import {
  BYTES_PER_MIB,
  EDIT_OUTSIDE_PROTECTED_FOLDERS_MESSAGE,
  type FolderRecord,
  MAX_MCP_CONTENT_BYTES,
} from '@patto-md/shared';
import type { Context } from 'hono';
import { authorizeFolderPost } from '../folders/folder-access.ts';
import { isEditAllowedInFolder } from '../policy/edit-scope.ts';
import {
  INVALID_SITE_CONFIG_RESPONSE_MESSAGE,
  InvalidSiteConfigError,
} from '../policy/site-config.ts';
import {
  checkOwnerStorageQuota,
  type DocumentOwner,
  type StorageAddition,
} from '../storage/storage-quota.ts';
import type { AppEnv } from '../../types.ts';

/**
 * フォルダへの投稿の可否を確かめ、拒否する場合はツールのエラーの文言を返す。
 *
 * REST と同じ判定 (`authorizeFolderPost`) を使う。拒否の応答の本文から、文言を取り出す。
 * パスコード保護のフォルダへ、所有者以外が投稿する場合は、MCP ではパスコードを照合できない。
 *
 * @param c - 要求のコンテキスト。
 * @param folder - 投稿先のフォルダ。
 * @returns 投稿できる場合は `null`。できない場合は、エラーの文言。
 */
export async function findFolderPostError(
  c: Context<AppEnv>,
  folder: FolderRecord,
): Promise<string | null> {
  const check = await authorizeFolderPost(c, folder);
  if (check.ok) {
    return null;
  }
  let message = 'このフォルダへ投稿する権限がありません。';
  try {
    const body = (await check.response.json()) as {
      error?: { message?: string };
    };
    message = body.error?.message ?? message;
  } catch {
    // 本文を読めない場合は、既定の文言を使う。
  }
  return check.response.status === 401
    ? `${message} MCP からはパスコードを照合できないため、ブラウザから操作するか、フォルダの所有者に依頼してください。`
    : message;
}

/**
 * 編集を保護フォルダに限る設定で、指定のフォルダでの作成と編集が許されない場合に、ツールのエラーの文言を返す。
 *
 * REST と同じ判定 (`isEditAllowedInFolder`) を使う。編集をフォルダで制限していなければ `null` を返し、D1 を読まない。
 * 設定の値が不正な場合は、許可に倒さずエラーの文言を返す。
 *
 * @param c - 要求のコンテキスト。
 * @param folderId - 文書が所属する (所属させる) フォルダの ID。所属しない場合は `null`。
 * @returns 許される場合は `null`。許されない場合と確かめられない場合は、エラーの文言。
 */
export async function findEditScopeError(
  c: Context<AppEnv>,
  folderId: string | null | undefined,
): Promise<string | null> {
  try {
    return (await isEditAllowedInFolder(c.env, folderId))
      ? null
      : EDIT_OUTSIDE_PROTECTED_FOLDERS_MESSAGE;
  } catch (error) {
    if (error instanceof InvalidSiteConfigError) {
      console.error('サイト設定の解決に失敗:', error);
      return INVALID_SITE_CONFIG_RESPONSE_MESSAGE;
    }
    console.error('MCP フォルダの編集の範囲の確認エラー:', error);
    return 'フォルダの編集の範囲の確認に失敗しました。';
  }
}

/**
 * 所有者の保存容量と文書数の上限を確かめ、超える場合や確かめられない場合の文言を返す。
 *
 * @param db - D1 データベース。
 * @param owner - 所有者。
 * @param addition - 要求で増える分。
 * @param excludeDocumentId - 集計から除く文書の ID (更新の対象)。
 * @returns ツールの応答に入れる文言。上限を超えなければ `null`。
 */
export async function findMcpStorageQuotaError(
  db: D1Database,
  owner: DocumentOwner,
  addition: StorageAddition,
  excludeDocumentId?: string,
): Promise<string | null> {
  try {
    return await checkOwnerStorageQuota(db, owner, addition, excludeDocumentId);
  } catch (error) {
    console.error('MCP 保存容量集計エラー:', error);
    return '保存容量の確認に失敗しました。';
  }
}

/** 置換後の本文が上限を超えた場合の、ツールのエラーメッセージ。 */
export const REPLACED_CONTENT_TOO_LARGE_MESSAGE = `画像パスを置換した後の本文は最大${MAX_MCP_CONTENT_BYTES / BYTES_PER_MIB}MiBまでです。`;

/**
 * 画像パスを置換した後の本文が、MCP の本文の上限を超えるかを判定する。
 *
 * 置換で本文は大きくなるため、入力の検査とは別に、保存する直前の本文を検査する。
 *
 * @param markdown - 置換後の Markdown 本文。
 * @returns UTF-8 のバイト数が上限を超える場合は true。
 */
export function exceedsStoredContentLimit(markdown: string): boolean {
  return Buffer.byteLength(markdown, 'utf8') > MAX_MCP_CONTENT_BYTES;
}
