/**
 * MCP のキュレーション向けツールのテストで使う、環境の準備と応答の読み取り。
 *
 * D1 の代用品に、全マイグレーションを適用した SQLite を使う。
 */

import assert from 'node:assert/strict';
import {
  generateCapabilityToken,
  generatePat,
  hashPat,
  hashToken,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { createMcpAccessToken } from '../../src/lib/auth/mcp-oauth-token.ts';
import { hashPasscode } from '../../src/lib/auth/passcode.ts';
import { mcpRouter } from '../../src/routes/mcp.ts';
import type { AppEnv } from '../../src/types.ts';
import { createMemoryR2 } from './memory-r2.ts';
import { createRacingDb, type RacingDbHooks } from './racing-db.ts';
import { createSqliteD1 } from './sqlite-d1.ts';
import { insertTopLevelFolder } from './folder-rows.ts';

/** 1 日のミリ秒。 */
export const DAY_MS = 24 * 60 * 60 * 1000;

/** 現在から指定の日数後の ISO 8601 文字列を返す。負の値は過去。 */
export function daysFromNow(days: number): string {
  return new Date(Date.now() + days * DAY_MS).toISOString();
}

export type FolderVisibility = 'public' | 'unlisted' | 'protected';

/** ツールの呼び出しの結果。 */
export interface ToolResult {
  isError: boolean;
  text: string;
}

/** 全マイグレーションを適用した SQLite と、MCP を呼び出す手段を返す。 */
export function createMcpApi(envOverrides: Record<string, unknown> = {}) {
  const { db, sqlite } = createSqliteD1();
  const bucket = createMemoryR2();
  const app = new Hono<AppEnv>();
  app.route('/api/mcp', mcpRouter);
  /** `batch` の直前などに実行する処理。確認の後に起きる別の操作を再現する。 */
  const hooks: RacingDbHooks = {};
  const racingDb = createRacingDb(db, hooks);
  const env = {
    DB: racingDb,
    BUCKET: bucket,
    FRONTEND_ORIGIN: 'https://test.patto-md.com',
    JWT_SECRET: 'test-jwt-secret-for-mcp-curation',
    ...envOverrides,
  };

  /** 指定の PAT で、ツールを呼び出す。 */
  const call = async (
    pat: string,
    name: string,
    args: Record<string, unknown> = {},
  ): Promise<ToolResult> => {
    const res = await app.request(
      '/api/mcp',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${pat}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name, arguments: args },
        }),
      },
      env,
    );
    assert.strictEqual(res.status, 200);
    const json = (await res.json()) as {
      result?: {
        content: Array<{ text: string }>;
        isError?: boolean;
      };
      error?: { message: string };
    };
    if (json.error) {
      return { isError: true, text: json.error.message };
    }
    return {
      isError: json.result?.isError === true,
      text: json.result?.content.map((item) => item.text).join('\n') ?? '',
    };
  };

  /** 指定の利用者の PAT を発行して返す。 */
  const issuePat = async (
    userId: string,
    scopes: string[] = [
      'documents:read',
      'documents:write',
      'documents:delete',
    ],
  ) => {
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

  /**
   * OAuth のクライアントと許可を登録し、アクセストークンを返す。
   * PAT と同じく `call` へ渡せる。許可の行は、返す ID で操作できる。
   */
  const issueAccessToken = async (
    userId: string,
    scopes: string[] = [
      'documents:read',
      'documents:write',
      'documents:delete',
    ],
  ) => {
    const clientId = `pmd_oci_${crypto.randomUUID()}`;
    const grantId = crypto.randomUUID();
    sqlite
      .prepare(
        `INSERT INTO oauth_clients
           (id, user_id, name, secret_hash, redirect_uri)
         VALUES (?, ?, 'Gemini', 'hash', 'https://example.test/r/x')`,
      )
      .run(clientId, userId);
    sqlite
      .prepare(
        `INSERT INTO oauth_grants
           (id, client_id, user_id, scopes, refresh_token_hash,
            authorization_code_hash, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        grantId,
        clientId,
        userId,
        JSON.stringify(scopes),
        `refresh-${grantId}`,
        `code-${grantId}`,
        daysFromNow(90),
      );
    const token = await createMcpAccessToken(
      { userId, clientId, grantId },
      env.JWT_SECRET as string,
    );
    return { token, clientId, grantId };
  };

  /** フォルダを登録する。`slug` は ID から決める。 */
  const seedFolder = async (
    id: string,
    options: {
      visibility?: FolderVisibility;
      acceptSubmissions?: boolean;
      ownerUserId?: string;
      slug?: string;
    } = {},
  ) => {
    const visibility = options.visibility ?? 'public';
    insertTopLevelFolder(sqlite, {
      id,
      slug: options.slug ?? `slug-${id}`,
      title: `フォルダ ${id}`,
      visibility,
      passcodeHash:
        visibility === 'protected'
          ? await hashPasscode('folder-pass-1234')
          : null,
      acceptSubmissions: options.acceptSubmissions,
      ownerUserId: options.ownerUserId ?? 'user-a',
      ownerProvider: 'github',
      editTokenHash: await hashToken(generateCapabilityToken('edit')),
    });
  };

  /** 文書を登録する。所有者は既定で `user-a` で、`null` で所有者なし。 */
  const seedDocument = async (
    id: string,
    options: {
      owner?: string | null;
      folderId?: string | null;
      expiresAt?: string | null;
      visibility?: 'public' | 'unlisted' | 'protected';
      status?: string;
      description?: string | null;
      createdAt?: string;
      tags?: string[];
      title?: string;
      provider?: 'github' | 'discord';
      attachments?: number;
      /** 履歴の保存の設定。省くと無効。 */
      revisionsEnabled?: boolean;
    } = {},
  ) => {
    const owner = options.owner === undefined ? 'user-a' : options.owner;
    sqlite
      .prepare(
        `INSERT INTO documents
           (id, title, description, content_r2_key, owner_user_id, owner_provider,
            edit_token_hash, modify_token_hash, folder_id, expires_at,
            visibility, status, created_at, revisions_enabled)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        options.title ?? `題名 ${id}`,
        options.description ?? null,
        `exp-7d/uploads/${id}/content.md`,
        owner,
        owner ? (options.provider ?? 'github') : null,
        await hashToken(generateCapabilityToken('edit')),
        await hashToken(generateCapabilityToken('modify')),
        options.folderId ?? null,
        options.expiresAt === undefined ? daysFromNow(2) : options.expiresAt,
        options.visibility ?? 'public',
        options.status ?? 'published',
        options.createdAt ?? new Date().toISOString(),
        options.revisionsEnabled ? 1 : 0,
      );
    for (let index = 0; index < (options.attachments ?? 0); index++) {
      sqlite
        .prepare(
          `INSERT INTO attachments
             (id, document_id, file_name, file_size, mime_type, r2_key)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          `${id}-att-${index}`,
          id,
          `image${index}.png`,
          10,
          'image/png',
          `exp-7d/uploads/${id}/image${index}.png`,
        );
    }
    for (const tag of options.tags ?? []) {
      sqlite
        .prepare(
          `INSERT INTO document_tags (document_id, tag, doc_created_at)
           SELECT ?, ?, created_at FROM documents WHERE id = ?`,
        )
        .run(id, tag, id);
    }
  };

  return {
    app,
    env,
    call,
    issuePat,
    issueAccessToken,
    seedFolder,
    seedDocument,
    sqlite,
    bucket,
    hooks,
  };
}

/** 一覧の応答から、指定の ID の項目の文面を取り出す。 */
export function blockOf(text: string, id: string): string {
  const block = text
    .split(/\n(?=- ID: )/)
    .find((item) => item.startsWith(`- ID: ${id}\n`));
  assert.ok(block, `ID ${id} の項目が見つかりません。`);
  return block;
}

/** 添付する画像。中身は検査されないため、短い文字列でよい。 */
export const IMAGE = {
  path: './a.png',
  base64Data: Buffer.from('FakeImageDataPNG').toString('base64'),
  mimeType: 'image/png',
};
