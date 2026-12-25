/**
 * `publish_document` ツール。Markdown と添付画像を新規に公開し、閲覧用の URL を発行する。
 *
 * @module
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Buffer } from 'node:buffer';
import {
  type FolderRecord,
  mcpPublishDocumentBaseSchema,
  mcpPublishDocumentSchema,
  RATE_LIMIT_DOCUMENT_COMMIT_LIMIT,
  RATE_LIMIT_DOCUMENT_COMMIT_WINDOW_SECONDS,
  RATE_LIMIT_EXCEEDED_MESSAGE,
} from '@patto-md/shared';
import {
  processAndUploadMcpImages,
  formatImageWarnings,
  replaceMarkdownAssetPaths,
  resolvePublicUrl,
  rollbackUploadedR2Objects,
  type AssetPathMapping,
  type ProcessedMcpAttachmentRecord,
} from '../mcp.ts';
import {
  exceedsStoredContentLimit,
  findEditScopeError,
  findFolderPostError,
  findMcpStorageQuotaError,
  REPLACED_CONTENT_TOO_LARGE_MESSAGE,
} from '../tool-checks.ts';
import { requireScope, toolError, toolText } from '../tool-result.ts';
import { NEVER_EXPIRATION_LOGIN_REQUIRED_MESSAGE } from '../../policy/expiration-policy.ts';
import {
  FOLDER_TAG_LIMIT_MESSAGE,
  isFolderTagLimitError,
} from '../../folders/errors.ts';
import { isForeignKeyError } from '../../d1-errors.ts';
import { findFolderById } from '../../folders/read.ts';
import { toSingleLine } from '../mcp-format.ts';
import { PUBLISH_GUIDANCE } from '../mcp-guidance.ts';
import { parseUserId, safelyGetExecutionCtx } from '../../auth/pat.ts';
import { getExpirationPrefix } from '../../storage/r2.ts';
import {
  createDocument,
  SlugCollisionError,
} from '../../documents/document-store.ts';
import { checkRateLimit } from '../../http/rate-limit.ts';
import type { McpToolContext } from './context.ts';
import { sumAttachmentBytes } from '../../storage/storage-quota.ts';

/**
 * `publish_document` ツールを MCP サーバーへ登録する。
 *
 * @param server - 登録先の MCP サーバー。
 * @param context - 要求のコンテキストと、解決済みの利用者。
 */
export function registerPublishDocumentTool(
  server: McpServer,
  { c, patUser }: McpToolContext,
): void {
  server.registerTool(
    'publish_document',
    {
      description: `Markdown文書および添付画像を patto-md へ新規公開し、閲覧用パーマリンクURLを発行します。folderId でフォルダへ所属させ、tags でタグを付けられます。${PUBLISH_GUIDANCE}`,
      inputSchema: mcpPublishDocumentBaseSchema.shape,
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async (params) => {
      const scopeError = requireScope(patUser, 'documents:write');
      if (scopeError) {
        return scopeError;
      }

      // 保存の回数を、REST と同じ値で利用者ごとに数える。MCP 全体の制限は、書き込みに対して緩い。
      const { allowed } = await checkRateLimit({
        action: 'mcp-publish-document',
        key: patUser.userId,
        limit: RATE_LIMIT_DOCUMENT_COMMIT_LIMIT,
        windowSeconds: RATE_LIMIT_DOCUMENT_COMMIT_WINDOW_SECONDS,
        executionCtx: safelyGetExecutionCtx(c) as ExecutionContext | undefined,
      });
      if (!allowed) {
        return toolError(RATE_LIMIT_EXCEEDED_MESSAGE);
      }

      const parseResult = mcpPublishDocumentSchema.safeParse(params);
      if (!parseResult.success) {
        return toolError(
          parseResult.error.issues[0]?.message ??
            '入力パラメータの検証に失敗しました。',
        );
      }

      const {
        title,
        content,
        description,
        expiration,
        visibility,
        passcode,
        images = [],
        folderId: requestedFolderId,
        tags,
      } = parseResult.data;

      const parsedUser = parseUserId(patUser.userId);
      const ownerUserId = parsedUser?.providerUserId ?? null;
      const ownerProvider = parsedUser?.provider ?? null;

      // 編集を保護フォルダに限る設定では、保護フォルダの外への公開を、R2 への保存より前に断る。
      const publishScopeError = await findEditScopeError(c, requestedFolderId);
      if (publishScopeError) {
        return toolError(publishScopeError);
      }

      // 投稿先のフォルダは、R2 への保存より前に確かめる。投稿できない要求で、画像を保存しない。
      let folder: FolderRecord | null = null;
      if (requestedFolderId) {
        try {
          folder = await findFolderById(c.env.DB, requestedFolderId);
        } catch (error) {
          console.error('MCP フォルダ参照エラー:', error);
          return toolError('フォルダ情報の参照に失敗しました。');
        }
        if (!folder) {
          return toolError('フォルダが見つかりません。');
        }
        let postError: string | null;
        try {
          postError = await findFolderPostError(c, folder);
        } catch (error) {
          console.error('MCP フォルダの投稿権限の確認エラー:', error);
          return toolError('フォルダの投稿権限の確認に失敗しました。');
        }
        if (postError) {
          return toolError(postError);
        }
      }

      // 無期限の文書は R2 のライフサイクルで消えないため、所有者を特定できる場合に限る。
      if (expiration === 'never' && !ownerUserId) {
        return toolError(NEVER_EXPIRATION_LOGIN_REQUIRED_MESSAGE);
      }

      const expectedPrefix = getExpirationPrefix(expiration);
      const docUuid = crypto.randomUUID();
      const contentR2Key = `${expectedPrefix}uploads/${docUuid}/content.md`;
      const createdAt = new Date().toISOString();

      let pathMappings: AssetPathMapping[] = [];
      let attachmentRecords: ProcessedMcpAttachmentRecord[] = [];
      let uploadedImageKeys: string[] = [];

      if (images.length > 0) {
        const uploadResult = await processAndUploadMcpImages(
          c.env.BUCKET,
          images,
          expectedPrefix,
        );

        if (!uploadResult.success) {
          return toolError(uploadResult.error);
        }

        pathMappings = uploadResult.data.pathMappings;
        attachmentRecords = uploadResult.data.attachmentRecords;
        uploadedImageKeys = uploadResult.data.uploadedR2Keys;
      }

      const replacement = replaceMarkdownAssetPaths(content, pathMappings);
      const finalMarkdown = replacement.content;

      if (exceedsStoredContentLimit(finalMarkdown)) {
        await rollbackUploadedR2Objects(c.env.BUCKET, uploadedImageKeys);
        return toolError(REPLACED_CONTENT_TOO_LARGE_MESSAGE);
      }

      /** 本文の大きさ (バイト)。 */
      const contentSize = Buffer.byteLength(finalMarkdown, 'utf8');

      // 所有者のいる文書は、保存容量と文書数の上限を確かめる。超える場合は、保存した画像を消す。
      if (ownerUserId && ownerProvider) {
        const quotaError = await findMcpStorageQuotaError(
          c.env.DB,
          { ownerProvider, ownerUserId },
          {
            documents: 1,
            bytes: contentSize + sumAttachmentBytes(attachmentRecords),
          },
        );
        if (quotaError) {
          await rollbackUploadedR2Objects(c.env.BUCKET, uploadedImageKeys);
          return toolError(quotaError);
        }
      }

      try {
        await c.env.BUCKET.put(contentR2Key, finalMarkdown, {
          httpMetadata: { contentType: 'text/markdown; charset=utf-8' },
        });
      } catch (error) {
        console.error('MCP 本文保存エラー:', error);
        await rollbackUploadedR2Objects(c.env.BUCKET, uploadedImageKeys);
        return toolError('Markdown 本文の保存処理中にエラーが発生しました。');
      }

      let createResult;
      try {
        createResult = await createDocument(c.env.DB, {
          title,
          description,
          contentR2Key,
          contentSize,
          expiration,
          visibility,
          passcode,
          ownerUserId,
          ownerProvider,
          attachments: attachmentRecords,
          folderId: folder?.id,
          tags,
          createdAt,
        });
      } catch (error) {
        await rollbackUploadedR2Objects(c.env.BUCKET, [
          ...uploadedImageKeys,
          contentR2Key,
        ]);

        if (error instanceof SlugCollisionError) {
          return toolError(
            '文書IDの採番に失敗しました。時間をおいて再試行してください。',
          );
        }

        // 確認の後にフォルダが削除された場合は、外部キーの違反になる。
        if (folder && isForeignKeyError(error)) {
          return toolError('フォルダが見つかりません。');
        }

        if (isFolderTagLimitError(error)) {
          return toolError(FOLDER_TAG_LIMIT_MESSAGE);
        }

        console.error('MCP D1 書き込みエラー:', error);
        return toolError('文書情報の永続化に失敗しました。');
      }

      const publicUrl = resolvePublicUrl(
        c.req.url,
        c.env.FRONTEND_ORIGIN,
        createResult.slug,
      );

      return toolText(
        [
          '文書を正常に公開しました。',
          '',
          `- タイトル: ${title}`,
          `- 公開URL: ${publicUrl}`,
          `- 文書ID: ${createResult.slug}`,
          `- 更新日時: ${createResult.updatedAt}`,
          `- 公開範囲: ${visibility}`,
          `- 有効期限: ${createResult.expiresAt ?? '無期限'}`,
          folder
            ? `- フォルダ: ${toSingleLine(folder.title)} (ID: ${folder.id})`
            : null,
          tags && tags.length > 0 ? `- タグ: ${tags.join(', ')}` : null,
          images.length > 0 ? `- 添付画像数: ${images.length}件` : null,
          '',
          'このパーマリンクを共有することでWebブラウザから閲覧可能です。',
          ...formatImageWarnings(replacement),
        ]
          .filter((line) => line !== null)
          .join('\n'),
      );
    },
  );
}
