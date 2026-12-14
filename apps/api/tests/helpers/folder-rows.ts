/**
 * テスト用のフォルダの行の挿入。
 *
 * フォルダの行は、経路、深さ、継承の結果の列を持つ。テストの準備では、親を持たない最上位のフォルダを、
 * 公開範囲だけから決まるこれらの列とあわせて挿入する。
 */

import {
  computeFolderPlacement,
  type FolderVisibility,
} from '@patto-md/shared';
import type { DatabaseSync } from 'node:sqlite';

/** 挿入するフォルダの行。省いた項目は、`NULL` または既定値になる。 */
export interface FolderRowInput {
  /** フォルダの ID。 */
  id: string;
  /** slug。 */
  slug: string;
  /** 名前。 */
  title: string;
  /** 公開範囲。省くと `public`。 */
  visibility?: FolderVisibility;
  /** パスコードのハッシュ。 */
  passcodeHash?: string | null;
  /** 投稿の受け付け。 */
  acceptSubmissions?: boolean;
  /** 所有者の利用者 ID。 */
  ownerUserId?: string | null;
  /** 所有者のプロバイダ。 */
  ownerProvider?: string | null;
  /** 管理用トークンのハッシュ。 */
  editTokenHash?: string | null;
}

/**
 * 最上位のフォルダの行を挿入する。
 *
 * @param sqlite - 対象のデータベース。
 * @param input - 挿入するフォルダの行。
 */
export function insertTopLevelFolder(
  sqlite: DatabaseSync,
  input: FolderRowInput,
): void {
  const visibility = input.visibility ?? 'public';
  const computed = computeFolderPlacement({
    id: input.id,
    visibility,
    parent: null,
  });
  if (!computed.ok) {
    throw new Error('最上位のフォルダの配置の計算に失敗しました。');
  }
  const { placement } = computed;
  sqlite
    .prepare(
      `INSERT INTO folders
         (id, slug, title, parent_id, path, depth, visibility, effective_visibility,
          access_root_id, passcode_hash, accept_submissions,
          owner_user_id, owner_provider, edit_token_hash)
       VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.id,
      input.slug,
      input.title,
      placement.path,
      placement.depth,
      visibility,
      placement.effectiveVisibility,
      placement.accessRootId,
      input.passcodeHash ?? null,
      input.acceptSubmissions ? 1 : 0,
      input.ownerUserId ?? null,
      input.ownerProvider ?? null,
      input.editTokenHash ?? null,
    );
}
