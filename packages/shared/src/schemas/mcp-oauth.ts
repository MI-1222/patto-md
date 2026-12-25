/**
 * Remote MCP の OAuth クライアントの管理 (`/api/user/oauth-clients`) と、
 * 同意 (`/api/oauth/authorize`) のスキーマと型。
 *
 * @module
 */

import { z } from 'zod';
import {
  MAX_MCP_OAUTH_AUTHORIZATION_QUERY_LENGTH,
  MAX_MCP_OAUTH_CLIENT_NAME_LENGTH,
  MIN_MCP_OAUTH_CLIENT_NAME_LENGTH,
} from '../constants/mcp-oauth.ts';
import { isAllowedMcpOAuthRedirectUri } from '../utils/mcp-oauth.ts';
import { tokenScopeSchema } from './pat.ts';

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
      'リダイレクトURIは、接続先の追加画面でコピーした値を入力してください。',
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

/**
 * 接続元への戻り先。画面がそのまま遷移先にするため、`https://` で始まる URL だけを受け付ける。
 * `z.url` は `//` の無い `https:host` の形も受け付けるため、先頭も確かめる。
 */
const clientRedirectUrlSchema = z
  .url({ protocol: /^https$/ })
  .startsWith('https://');

/**
 * 同意の画面に出す内容 (`GET /api/oauth/authorize`) の `Zod` スキーマ。
 *
 * クライアントと戻り先は正しいが、要求のほかの値に誤りがある場合は `rejected` となり、
 * 誤りを接続元へ伝える URL を持つ。
 */
export const mcpOAuthAuthorizationInfoSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('consent'),

    /** クライアントの識別表示名。 */
    clientName: z.string(),

    /** 許可した後に戻る先のホスト名。 */
    redirectHost: z.string(),

    /** 要求された権限。 */
    scopes: z.array(tokenScopeSchema),
  }),
  z.object({
    status: z.literal('rejected'),

    /** 画面に出す誤りの内容。 */
    message: z.string(),

    /** 誤りの種類を付けた、接続元への戻り先。 */
    redirectUrl: clientRedirectUrlSchema,
  }),
]);

/**
 * 同意の画面に出す内容の型。
 *
 * @useDeclaredType
 */
export type McpOAuthAuthorizationInfo = z.infer<
  typeof mcpOAuthAuthorizationInfoSchema
>;

/** 同意の画面の選択 (`POST /api/oauth/authorize`) の `Zod` スキーマ。 */
export const mcpOAuthDecisionRequestSchema = z.object({
  /** 認可の画面が受けたクエリ文字列 (先頭の `?` を除く)。API が改めて検証する。 */
  query: z.string().min(1).max(MAX_MCP_OAUTH_AUTHORIZATION_QUERY_LENGTH),

  /** 許可か拒否か。 */
  decision: z.enum(['allow', 'deny']),

  /** 利用者が許可する権限。拒否の場合は使わない。重複はまとめる。 */
  scopes: z
    .array(tokenScopeSchema)
    .transform((scopes) => Array.from(new Set(scopes))),
});

/**
 * 同意の画面の選択の型。
 *
 * @interface
 */
export type McpOAuthDecisionRequest = z.input<
  typeof mcpOAuthDecisionRequestSchema
>;

/** 同意の画面の選択への応答の `Zod` スキーマ。 */
export const mcpOAuthDecisionResponseSchema = z.object({
  /** 認可コードか拒否を付けた、接続元への戻り先。 */
  redirectUrl: clientRedirectUrlSchema,
});

/**
 * 同意の画面の選択への応答の型。
 *
 * @interface
 */
export type McpOAuthDecisionResponse = z.infer<
  typeof mcpOAuthDecisionResponseSchema
>;
