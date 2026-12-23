/**
 * 文書一覧の絞り込みのテストで使う、環境の準備と Cookie の組み立て。
 *
 * 全マイグレーションを適用した SQLite を D1 の形で包んで使う。
 */

import assert from 'node:assert/strict';
import {
  type DocumentListResponse,
  type FolderPlacement,
  computeFolderPlacement,
  generateCapabilityToken,
  generatePat,
  hashPat,
  hashToken,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { hashPasscode } from '../../src/lib/auth/passcode.ts';
import {
  buildFolderPasscodeSetCookieHeader,
  createViewToken,
  getFolderViewSubject,
  resolveViewTokenSecret,
} from '../../src/lib/auth/view-token.ts';
import { documentsRouter } from '../../src/routes/documents/index.ts';
import type { AppEnv } from '../../src/types.ts';
import { createSqliteD1 } from './sqlite-d1.ts';
import { insertTopLevelFolder } from './folder-rows.ts';
import { createSessionCookie } from './session.ts';
import { insertDocumentRow } from './document-rows.ts';

export const JWT_SECRET = 'test-jwt-secret-for-list-filter';

export type FolderVisibility = 'public' | 'unlisted' | 'protected';

/** 全マイグレーションを適用した SQLite を D1 の形で包み、API と準備の手段を返す。 */
export function createApi() {
  const { db, sqlite } = createSqliteD1();
  const bucket = { get: async () => ({ text: async () => '# 本文' }) };
  const app = new Hono<AppEnv>();
  app.route('/api/documents', documentsRouter);
  const env = { DB: db, BUCKET: bucket, JWT_SECRET };

  /** フォルダを登録し、パスコードのハッシュと管理用トークンを返す。slug は `slug-<id>`。 */
  const seedFolder = async (id: string, visibility: FolderVisibility) => {
    const passcodeHash =
      visibility === 'protected'
        ? await hashPasscode('folder-pass-1234')
        : null;
    const editToken = generateCapabilityToken('edit');
    insertTopLevelFolder(sqlite, {
      id,
      slug: `slug-${id}`,
      title: `フォルダ ${id}`,
      visibility,
      passcodeHash,
      ownerUserId: 'folder-owner',
      ownerProvider: 'github',
      editTokenHash: await hashToken(editToken),
    });
    return { passcodeHash, editToken };
  };

  /** 文書を登録する。作成日時は連番で、後に登録した文書ほど新しい。 */
  let sequence = 0;
  const seedDocument = (
    id: string,
    options: {
      folderId?: string | null;
      tags?: string[];
      visibility?: 'public' | 'unlisted' | 'protected';
      ownerUserId?: string;
      title?: string;
      /** 有効期限 (ISO 8601 文字列)。省くと無期限。 */
      expiresAt?: string | null;
    } = {},
  ) => {
    sequence++;
    insertDocumentRow(sqlite, {
      id,
      title: options.title ?? `題名 ${id}`,
      description: `概要 ${id}`,
      visibility: options.visibility ?? 'public',
      content_r2_key: `exp-7d/uploads/${id}/content.md`,
      owner_user_id: options.ownerUserId ?? 'doc-owner',
      owner_provider: 'github',
      folder_id: options.folderId ?? null,
      created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, sequence)).toISOString(),
      expires_at: options.expiresAt ?? null,
    });
    for (const tag of options.tags ?? []) {
      sqlite
        .prepare(
          `INSERT INTO document_tags (document_id, tag, doc_created_at)
           SELECT ?, ?, created_at FROM documents WHERE id = ?`,
        )
        .run(id, tag, id);
    }
  };

  /** 親の下に、公開の子フォルダを挿入する。slug は `slug-<id>`。 */
  const seedChildFolder = (parentId: string, id: string) => {
    const parent = sqlite
      .prepare(
        'SELECT path, depth, effective_visibility AS effectiveVisibility, access_root_id AS accessRootId FROM folders WHERE id = ?',
      )
      .get(parentId) as unknown as FolderPlacement;
    const computed = computeFolderPlacement({
      id,
      visibility: 'public',
      parent,
    });
    if (!computed.ok) throw new Error('子フォルダの配置の計算に失敗しました。');
    const { placement } = computed;
    sqlite
      .prepare(
        `INSERT INTO folders
           (id, slug, title, parent_id, path, depth, visibility, effective_visibility, access_root_id,
            owner_user_id, owner_provider)
         VALUES (?, ?, ?, ?, ?, ?, 'public', ?, ?, 'folder-owner', 'github')`,
      )
      .run(
        id,
        `slug-${id}`,
        `フォルダ ${id}`,
        parentId,
        placement.path,
        placement.depth,
        placement.effectiveVisibility,
        placement.accessRootId,
      );
  };

  const addAlias = (folderId: string, alias: string) =>
    sqlite
      .prepare(
        'INSERT INTO folder_aliases (alias_slug, folder_id) VALUES (?, ?)',
      )
      .run(alias, folderId);

  const list = (query: string, headers: Record<string, string> = {}) =>
    app.request(`/api/documents?${query}`, { headers }, env);
  const get = (id: string, headers: Record<string, string> = {}) =>
    app.request(`/api/documents/${id}`, { headers }, env);

  /** 指定の利用者の PAT を発行して返す。 */
  const issuePat = async (userId: string, scopes: string[]) => {
    const pat = generatePat();
    sqlite
      .prepare(
        `INSERT INTO user_api_tokens
           (id, user_id, name, token_hash, token_last4, scopes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        crypto.randomUUID(),
        userId,
        'テスト',
        await hashPat(pat),
        pat.slice(-4),
        JSON.stringify(scopes),
        new Date().toISOString(),
      );
    return pat;
  };

  return {
    seedFolder,
    seedChildFolder,
    seedDocument,
    addAlias,
    list,
    get,
    issuePat,
    sqlite,
  };
}

/** 一覧のレスポンスを読み、文書の ID の一覧を返す。 */
export async function listIds(res: Response) {
  assert.equal(res.status, 200);
  const body = (await res.json()) as DocumentListResponse;
  return body.items.map((item) => item.id);
}

/** 指定の利用者のセッションの Cookie ヘッダーを返す。 */
export const sessionCookie = createSessionCookie(JWT_SECRET);

/** 保護のフォルダの閲覧認証を済ませた Cookie ヘッダーを返す。 */
export async function folderViewCookie(
  folderId: string,
  passcodeHash: string | null,
) {
  assert.ok(passcodeHash, '保護のフォルダのパスコードハッシュが未設定です。');
  const { token } = await createViewToken(
    getFolderViewSubject(folderId),
    resolveViewTokenSecret({ JWT_SECRET }, passcodeHash),
  );
  return {
    Cookie: buildFolderPasscodeSetCookieHeader(folderId, token).split(';')[0],
  };
}
