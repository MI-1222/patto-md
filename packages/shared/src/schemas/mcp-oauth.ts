/**
 * Remote MCP の OAuth クライアントの管理 (`/api/user/oauth-clients`) のスキーマと型。
 *
 * @module
 */

import { z } from 'zod';
import {
  MAX_MCP_OAUTH_CLIENT_NAME_LENGTH,
  MIN_MCP_OAUTH_CLIENT_NAME_LENGTH,
} from '../constants/mcp-oauth.ts';
import { isAllowedMcpOAuthRedirectUri } from '../utils/mcp-oauth.ts';

/** OAuth クライアントの発行要求 (`POST /api/user/oauth-clients`) の `Zod` スキーマ。 */
export const createMcpOAuthClientRequestSchema = z.object({
  /** クライアントの識別表示名。 */
  name: z
    .string()
    .trim()
    .min(MIN_MCP_OAUTH_CLIENT_NAME_LENGTH, 'クライアント名を入力してください。')
    .max(
      MAX_MCP_OAUTH_CLIENT_NAME_LENGTH,
      `クライアント名は${MAX_MCP_OAUTH_CLIENT_NAME_LENGTH}文字以内で入力してください。`,
    ),

  /** 接続する側 (Gemini など) が示したリダイレクト URI。 */
  redirectUri: z
    .string()
    .trim()
    .refine(
      isAllowedMcpOAuthRedirectUri,
      'リダイレクト URI は、接続先の追加画面でコピーした値を入力してください。',
    ),
});

/**
 * OAuth クライアントの発行要求の型。
 *
 * @interface
 */
export type CreateMcpOAuthClientRequest = z.input<
  typeof createMcpOAuthClientRequestSchema
>;

/** 発行済み OAuth クライアントの `Zod` スキーマ。Secret とそのハッシュは含まない。 */
export const mcpOAuthClientItemSchema = z.object({
  /** `client_id`。 */
  id: z.string(),

  /** クライアントの識別表示名。 */
  name: z.string(),

  /** 登録したリダイレクト URI。 */
  redirectUri: z.string(),

  /** 作成日時 (ISO 8601 形式の文字列)。 */
  createdAt: z.iso.datetime(),
});

/**
 * 発行済み OAuth クライアントの型。
 *
 * @interface
 */
export type McpOAuthClientItem = z.infer<typeof mcpOAuthClientItemSchema>;

/** OAuth クライアントの発行応答の `Zod` スキーマ。Client Secret を含む唯一の返却形式。 */
export const createMcpOAuthClientResponseSchema =
  mcpOAuthClientItemSchema.extend({
    /** Client Secret (再取得不可)。 */
    clientSecret: z.string(),
  });

/**
 * OAuth クライアントの発行応答の型。
 *
 * @interface
 */
export type CreateMcpOAuthClientResponse = z.infer<
  typeof createMcpOAuthClientResponseSchema
>;

/** OAuth クライアントの一覧応答 (`GET /api/user/oauth-clients`) の `Zod` スキーマ。 */
export const mcpOAuthClientListResponseSchema = z.object({
  /** 発行済みのクライアント。 */
  clients: z.array(mcpOAuthClientItemSchema),
});

/**
 * OAuth クライアントの一覧応答の型。
 *
 * @interface
 */
export type McpOAuthClientListResponse = z.infer<
  typeof mcpOAuthClientListResponseSchema
>;

/** OAuth クライアントの削除応答 (`DELETE /api/user/oauth-clients/:id`) の `Zod` スキーマ。 */
export const deleteMcpOAuthClientResponseSchema = z.object({
  /** 処理成功フラグ。 */
  success: z.boolean(),
});

/**
 * OAuth クライアントの削除応答の型。
 *
 * @interface
 */
export type DeleteMcpOAuthClientResponse = z.infer<
  typeof deleteMcpOAuthClientResponseSchema
>;
