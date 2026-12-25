/**
 * `manage_folder` ツール。フォルダを作成し、自分が所有するフォルダの名前と説明を変更する。
 *
 * @module
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  type FolderRecord,
  MAX_FOLDERS_PER_OWNER,
  mcpManageFolderBaseSchema,
  mcpManageFolderSchema,
  RATE_LIMIT_EXCEEDED_MESSAGE,
  RATE_LIMIT_FOLDER_CREATE_LIMIT,
  RATE_LIMIT_FOLDER_CREATE_WINDOW_SECONDS,
  RATE_LIMIT_FOLDER_UPDATE_LIMIT,
  RATE_LIMIT_FOLDER_UPDATE_WINDOW_SECONDS,
} from '@patto-md/shared';
import { requireScope, toolError, toolText } from '../tool-result.ts';
import {
  FolderDepthError,
  FolderLimitError,
  FolderNotFoundError,
  FolderParentInvalidError,
  FolderSlugTakenError,
  FolderStaleError,
} from '../../folders/errors.ts';
import { findFolderById } from '../../folders/read.ts';
import { createFolder, updateFolder } from '../../folders/write.ts';
import { formatFolder } from '../mcp-format.ts';
import { MANAGE_FOLDER_GUIDANCE } from '../mcp-guidance.ts';
import { resolveFrontendOrigin } from '../../http/origin.ts';
import { parseUserId, safelyGetExecutionCtx } from '../../auth/pat.ts';
import { checkRateLimit } from '../../http/rate-limit.ts';
import type { McpToolContext } from './context.ts';

/**
 * `manage_folder` ツールを MCP サーバーへ登録する。
 *
 * @param server - 登録先の MCP サーバー。
 * @param context - 要求のコンテキストと、解決済みの利用者。
 */
export function registerManageFolderTool(
  server: McpServer,
  { c, patUser }: McpToolContext,
): void {
  server.registerTool(
    'manage_folder',
    {
      description: `フォルダを作成するか、自分が所有するフォルダの名前と説明を変更します。${MANAGE_FOLDER_GUIDANCE}`,
      inputSchema: mcpManageFolderBaseSchema.shape,
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    async (params) => {
      const scopeError = requireScope(patUser, 'documents:write');
      if (scopeError) {
        return scopeError;
      }

      const parseResult = mcpManageFolderSchema.safeParse(params);
      if (!parseResult.success) {
        return toolError(
          parseResult.error.issues[0]?.message ??
            '入力パラメータの検証に失敗しました。',
        );
      }
      const input = parseResult.data;

      const requester = parseUserId(patUser.userId);
      if (!requester) {
        return toolError(
          'フォルダの管理には、GitHub か Discord のアカウントに紐づく認証トークンが必要です。',
        );
      }
      const owner = {
        ownerProvider: requester.provider,
        ownerUserId: requester.providerUserId,
      };

      // 回数は、REST と同じ値で利用者ごとに数える。作成と変更で、数える対象を分ける。
      const isCreate = input.action === 'create';
      const { allowed } = await checkRateLimit({
        action: isCreate ? 'mcp-create-folder' : 'mcp-update-folder',
        key: patUser.userId,
        limit: isCreate
          ? RATE_LIMIT_FOLDER_CREATE_LIMIT
          : RATE_LIMIT_FOLDER_UPDATE_LIMIT,
        windowSeconds: isCreate
          ? RATE_LIMIT_FOLDER_CREATE_WINDOW_SECONDS
          : RATE_LIMIT_FOLDER_UPDATE_WINDOW_SECONDS,
        executionCtx: safelyGetExecutionCtx(c) as ExecutionContext | undefined,
      });
      if (!allowed) {
        return toolError(RATE_LIMIT_EXCEEDED_MESSAGE);
      }

      const origin = resolveFrontendOrigin(c.req.url, c.env.FRONTEND_ORIGIN);

      try {
        if (input.action === 'create') {
          // 親は、自分が所有するフォルダに限る。存在しない場合と所有者でない場合は区別しない。
          let parent: FolderRecord | undefined;
          if (input.parentId) {
            const found = await findFolderById(c.env.DB, input.parentId);
            if (
              !found ||
              found.owner_provider !== owner.ownerProvider ||
              found.owner_user_id !== owner.ownerUserId
            ) {
              return toolError('親のフォルダが見つかりません。');
            }
            parent = found;
          }
          // 管理用トークンは、AI に渡さない。所有者のアカウントで管理できる。
          const { folder } = await createFolder(c.env.DB, {
            title: input.title ?? '',
            description: input.description ?? null,
            visibility: input.visibility ?? 'unlisted',
            acceptSubmissions: false,
            owner,
            parent,
          });
          return toolText(
            [
              'フォルダを作成しました。',
              '',
              formatFolder({ ...folder, document_count: 0 }, origin),
              '',
              'このフォルダへは、publish_document と update_document の folderId にこの ID を指定して、文書を入れられます。',
            ].join('\n'),
          );
        }

        const folder = await findFolderById(c.env.DB, input.folderId ?? '');
        // 存在しない場合と、他の利用者のフォルダの場合は、区別しない。
        if (
          !folder ||
          folder.owner_provider !== owner.ownerProvider ||
          folder.owner_user_id !== owner.ownerUserId
        ) {
          return toolError('フォルダが見つかりません。');
        }
        const updated = await updateFolder(c.env.DB, folder, {
          title: input.title,
          description: input.description,
        });
        return toolText(
          ['フォルダを更新しました。', '', formatFolder(updated, origin)].join(
            '\n',
          ),
        );
      } catch (error) {
        if (error instanceof FolderLimitError) {
          return toolError(
            `作成できるフォルダは ${MAX_FOLDERS_PER_OWNER} 件までです。MCP からフォルダは削除できないため、人間に整理を依頼してください。`,
          );
        }
        if (error instanceof FolderDepthError) {
          return toolError(error.message);
        }
        if (error instanceof FolderParentInvalidError) {
          return toolError('親のフォルダが見つかりません。');
        }
        if (error instanceof FolderNotFoundError) {
          return toolError('フォルダが見つかりません。');
        }
        if (error instanceof FolderStaleError) {
          return toolError(
            'フォルダが別の操作で変更されました。list_folders で最新の状態を確かめてから、やり直してください。',
          );
        }
        console.error(
          error instanceof FolderSlugTakenError
            ? 'MCP フォルダの URL の発行エラー:'
            : 'MCP フォルダの管理エラー:',
          error,
        );
        return toolError('フォルダの操作に失敗しました。');
      }
    },
  );
}
