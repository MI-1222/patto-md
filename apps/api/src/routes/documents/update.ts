/**
 * 文書の更新 (`PUT /:id`) のルーター。
 *
 * @module
 */

import {
  DOCUMENT_MODIFIED_REASON,
  documentUpdateRequestSchema,
  RATE_LIMIT_DOCUMENT_UPDATE_LIMIT,
  RATE_LIMIT_DOCUMENT_UPDATE_WINDOW_SECONDS,
  MAX_PASSCODE_LENGTH,
  MIN_PASSCODE_LENGTH,
  resolveExpiryState,
  type DocumentRecord,
  type DocumentUpdateResponse,
} from '@patto-md/shared';
import { Hono, type Context } from 'hono';
import { revokeCollabSessions } from '../../collab/collab-revoke.ts';
import {
  COLLAB_ACTIVE_MESSAGE,
  COLLAB_LEASE_FREE_SQL,
  isCollabLeaseActive,
} from '../../collab/collab-lease.ts';
import { findFolderById } from '../../lib/folders/read.ts';
import {
  buildRevisionStatements,
  discardRevisionObjects,
  prepareRevision,
  resolveRevisionActor,
  type PreparedRevision,
} from '../../lib/documents/document-revisions.ts';
import { hashPasscode } from '../../lib/auth/passcode.ts';
import { createPatUserRateLimitMiddleware } from '../../middlewares/pat-auth.ts';
import {
  resolveDocumentExpectedPrefix,
  resolveR2FallbackCredentials,
} from '../../lib/storage/r2.ts';
import {
  checkOgpImage,
  discardDetachedOgpImages,
  OGP_IMAGE_PROTECTED_MESSAGE,
} from '../../lib/documents/ogp-image.ts';
import {
  buildR2KeysUnusedCondition,
  R2KeyInUseError,
} from '../../lib/documents/document-store.ts';
import { createDocumentAuthMiddleware } from '../../middlewares/auth.ts';
import { createEditScopeMiddleware } from '../../middlewares/edit-scope.ts';
import { createRateLimitMiddleware } from '../../middlewares/rate-limit.ts';
import type { AppEnv } from '../../types.ts';
import { respondIfStorageQuotaExceeded } from './shared.ts';
import {
  parseJsonBody,
  respondDatabaseError,
  errorBody,
} from '../../lib/http/responses.ts';
import { sumAttachmentBytes } from '../../lib/storage/storage-quota.ts';
import {
  findAttachmentObjectError,
  findUploadKeyError,
  verifyContentObject,
} from '../../lib/documents/upload-verification.ts';

/**
 * 文書の更新 (`PUT /api/documents/:id`) のルーター。
 *
 * 更新の判定順と、失敗の応答は次のとおり。
 *
 * ```mermaid
 * flowchart TD
 *   Auth["回数の制限と modify の認可"] --> State["本文を読む前の確認"]
 *   State -- "有効期限切れ" --> Expired["403"]
 *   State -- "同時編集中" --> Lease["409"]
 *   State -- "通過" --> Check["入力を順に確認<br>（形式、権限、expectedUpdatedAt、<br>キー、OGP 画像、R2 の実体、<br>保存容量、パスコード）"]
 *   Check -- "expectedUpdatedAt が<br>現在の値と違う" --> Modified["409（document_modified）"]
 *   Check -- "その他の不正" --> Rejected["400、403"]
 *   Check -- "通過" --> Batch["置き換える版を退避して<br>条件付きで D1 を一括更新"]
 *   Batch -- "更新した" --> Ok["古いデータを削除して<br>部屋へ通知し、200"]
 *   Batch -- "0件" --> Why{"読み直した状態"}
 *   Why -- "削除済み" --> NotFound["404"]
 *   Why -- "凍結" --> Suspended["403"]
 *   Why -- "同時編集の開始、他の更新、<br>キーの使用中" --> Retry["409"]
 * ```
 *
 * `expectedUpdatedAt` を指定した更新が、他の更新との競合で 0 件になった場合も、`document_modified` を返す。
 * D1 の操作と版の退避の失敗は 500 を返す。
 *
 * `modify` または `edit` の権限を持つ要求のみ実行可能。
 * 公開範囲(`visibility`)とパスコード(`passcode`)の指定には `edit` 権限が要り、
 * `modify` で指定した場合は、値が現在と同じでも何も変更せず 403 を返す。
 * 本文用 R2 キーおよび添付アセットの実体存在を確認した上で、公開範囲(`visibility`)や、
 * パスコード(`passcode`)の設定更新、D1 の `documents` レコード更新、および `attachments` レコード群の入れ替えをアトミックに実行する。
 * 他の文書が参照する R2 キーを指定した場合は、何も変更せず 409 を返す。
 * 認可の後に文書が変更された場合 (有効期限の延長など) も、何も変更せず 409 を返す。
 * `expectedUpdatedAt` を指定し、保存済みの更新日時と一致しない場合も、何も変更せず 409 を返す。
 * このときの応答は、`error.details.reason` が `document_modified` である。
 * 未指定の更新は、他の更新を検知せず上書きする。
 * 有効期限を過ぎた文書は、猶予の期間内も含めて 403 を返し、何も変更しない。期限の延長は再公開 (`POST /:id/renew`) で行う。
 * 認可の後に削除された場合は 404、凍結された場合は 403 を返す。
 * 同時編集中 (貸出が有効な間) は、何も変更せず 409 を返す。
 * 回数は、IP と PAT の利用者の単位で制限する。
 * 更新完了後は `Cache-Control: no-store` を返却する。
 */
export const updateRouter = new Hono<AppEnv>();

/**
 * 編集の元にした版の後に文書が更新されていた場合の、409 の応答を返す。
 *
 * @param c - 要求のコンテキスト。
 * @returns 何も変更していない旨と、統合が要る旨を示す応答。
 */
function respondDocumentModified(c: Context<AppEnv>) {
  return c.json(
    {
      error: {
        message:
          '編集の元にした版の後に、文書が更新されています。最新の内容を取得し、他の更新を反映してから更新してください。',
        details: { reason: DOCUMENT_MODIFIED_REASON },
      },
    },
    409,
  );
}

updateRouter.put(
  '/:id',
  createRateLimitMiddleware({
    action: 'document-update',
    limit: RATE_LIMIT_DOCUMENT_UPDATE_LIMIT,
    windowSeconds: RATE_LIMIT_DOCUMENT_UPDATE_WINDOW_SECONDS,
  }),
  createPatUserRateLimitMiddleware({
    action: 'document-update-pat-user',
    limit: RATE_LIMIT_DOCUMENT_UPDATE_LIMIT,
    windowSeconds: RATE_LIMIT_DOCUMENT_UPDATE_WINDOW_SECONDS,
  }),
  createDocumentAuthMiddleware('modify'),
  createEditScopeMiddleware(),
  async (c) => {
    const authDoc = c.get('authDoc')!;
    const id = authDoc.id;

    // 有効期限を過ぎた文書は、猶予の期間内も含めて更新させない。延長は再公開の経路だけで行う。
    // 日時が不正な文書は、閲覧側と同じく猶予も過ぎたものとして扱う。
    const expiryState = resolveExpiryState(authDoc.expires_at, new Date());
    if (expiryState !== 'permanent' && expiryState !== 'active') {
      return c.json(errorBody('このドキュメントは有効期限切れです。'), 403);
    }

    // 同時編集中は、本文のキーを変える更新を断る。部屋が基準にした本文を、部屋の外から書き換えさせない。
    if (isCollabLeaseActive(authDoc.collab_until)) {
      return c.json(errorBody(COLLAB_ACTIVE_MESSAGE), 409);
    }

    const parsed = await parseJsonBody(
      c,
      documentUpdateRequestSchema,
      'リクエストパラメータの検証に失敗しました。',
    );
    if (!parsed.ok) {
      return parsed.response;
    }

    const {
      title,
      description,
      contentR2Key,
      attachments,
      visibility,
      passcode,
      ogpImage,
      expectedUpdatedAt,
    } = parsed.data;

    // 指定を黙って無視すると、変更に成功したように見えるため、拒否する。
    if (
      c.get('tokenRole') !== 'edit' &&
      (visibility !== undefined || passcode !== undefined)
    ) {
      return c.json(
        errorBody('公開範囲とパスコードを変更する権限がありません。'),
        403,
      );
    }

    // 編集の元にした版の後に更新されている場合は、他の検証や書き込みより前に断る。
    if (
      expectedUpdatedAt !== undefined &&
      expectedUpdatedAt !== authDoc.updated_at
    ) {
      return respondDocumentModified(c);
    }

    /** 既存ドキュメントの失効設定から期待されるR2プレフィックス。 */
    const expectedPrefix = resolveDocumentExpectedPrefix(authDoc);

    const keyError = findUploadKeyError({
      contentR2Key,
      attachments,
      expectedPrefix,
    });
    if (keyError) {
      return c.json(errorBody(keyError), 400);
    }

    // 保護された文書の情報は画像に出せないため、OGP 画像は公開と限定公開の文書に限る。
    if (ogpImage) {
      let isFolderProtected = false;
      if (authDoc.folder_id) {
        try {
          const folder = await findFolderById(c.env.DB, authDoc.folder_id);
          isFolderProtected = folder?.effective_visibility === 'protected';
        } catch (error) {
          console.error('D1フォルダ参照エラー:', error);
          return respondDatabaseError(c);
        }
      }
      if (
        (visibility ?? authDoc.visibility) === 'protected' ||
        isFolderProtected
      ) {
        return c.json(errorBody(OGP_IMAGE_PROTECTED_MESSAGE), 400);
      }
    }

    const r2Creds = resolveR2FallbackCredentials(c.env);

    const storage = { bucket: c.env.BUCKET, credentials: r2Creds };
    const contentResult = await verifyContentObject(storage, contentR2Key);
    if (!contentResult.ok) {
      return c.json(errorBody(contentResult.message), 400);
    }

    const attachmentError = await findAttachmentObjectError(
      storage,
      attachments,
    );
    if (attachmentError) {
      return c.json(errorBody(attachmentError), 400);
    }

    if (ogpImage) {
      const rejection = await checkOgpImage({
        bucket: c.env.BUCKET,
        credentials: r2Creds,
        ogpImage,
        expectedPrefix,
        reservedKeys: [
          contentR2Key,
          ...attachments.map((attachment) => attachment.r2Key),
        ],
      });
      if (rejection) {
        return c.json(errorBody(rejection), 400);
      }
    }

    // 所有者のいる文書は、この文書の以前の分を除いた使用量に、新しい本文と添付と OGP 画像を足して確かめる。
    if (authDoc.owner_user_id && authDoc.owner_provider) {
      const rejected = await respondIfStorageQuotaExceeded(
        c,
        {
          ownerProvider: authDoc.owner_provider,
          ownerUserId: authDoc.owner_user_id,
        },
        {
          documents: 0,
          bytes:
            contentResult.size +
            sumAttachmentBytes(attachments) +
            (ogpImage?.fileSize ?? 0) +
            // 履歴を保存する文書は、置き換える版がリビジョンとして増える。
            (authDoc.revisions_enabled === 1 ? (authDoc.content_size ?? 0) : 0),
        },
        id,
      );
      if (rejected) {
        return rejected;
      }
    }

    const finalVisibility = visibility ?? authDoc.visibility;
    let finalPasscodeHash = authDoc.passcode_hash;

    if (visibility !== undefined) {
      if (finalVisibility === 'protected') {
        if (passcode) {
          finalPasscodeHash = await hashPasscode(passcode);
        } else if (!finalPasscodeHash) {
          return c.json(
            errorBody(
              `パスコード保護設定時は${MIN_PASSCODE_LENGTH}〜${MAX_PASSCODE_LENGTH}文字のパスコードが必須です。`,
            ),
            400,
          );
        }
      } else {
        finalPasscodeHash = null;
      }
    } else if (passcode) {
      if (finalVisibility === 'protected') {
        finalPasscodeHash = await hashPasscode(passcode);
      }
    }

    const updatedAt = new Date().toISOString();

    // 保護の設定を変えない更新では、対象の列を書かない。
    // 認可の時点で読んだ値を書き戻すと、処理中に行われた変更が失われる。
    const changesProtection =
      visibility !== undefined ||
      (Boolean(passcode) && finalVisibility === 'protected');

    // 他の文書が参照するキーを含む場合は、どの文も行を変更しない。
    const keysUnused = buildR2KeysUnusedCondition(id, [
      contentR2Key,
      ...attachments.map((attachment) => attachment.r2Key),
      ...(ogpImage ? [ogpImage.r2Key] : []),
    ]);

    // 認可した後に文書が変更された場合や、公開中でなくなった場合は、どの文も行を変更しない。
    // 有効期限の延長などが付け替えたキーや、別の操作が変えた保護の設定を、古い読み取りで上書きしないためである。
    // 文書の更新は `updated_at` を変えるため、batch の最後に置く。
    const unchanged = {
      sql: `EXISTS (
        SELECT 1 FROM documents
        WHERE id = ? AND updated_at = ? AND status = 'published'
          AND ${COLLAB_LEASE_FREE_SQL}
      )`,
      params: [id, authDoc.updated_at, new Date().toISOString()],
    };

    const documentStatement = c.env.DB.prepare(
      `UPDATE documents
      SET title = ?,
          description = ?,
          content_r2_key = ?,
          ${changesProtection ? 'visibility = ?, passcode_hash = ?,' : ''}
          updated_at = ?,
          content_size = ?,
          ogp_image_key = ?,
          ogp_image_size = ?
      WHERE id = ? AND ${keysUnused.sql} AND ${unchanged.sql}`,
    ).bind(
      title,
      description ?? null,
      contentR2Key,
      ...(changesProtection ? [finalVisibility, finalPasscodeHash] : []),
      updatedAt,
      contentResult.size,
      // 省略された更新は、題名や説明と食い違う古い画像を外す。
      ogpImage?.r2Key ?? null,
      ogpImage?.fileSize ?? 0,
      id,
      ...keysUnused.params,
      ...unchanged.params,
    );

    const deleteAttachmentsStatement = c.env.DB.prepare(
      `DELETE FROM attachments
      WHERE document_id = ? AND ${keysUnused.sql} AND ${unchanged.sql}`,
    ).bind(id, ...keysUnused.params, ...unchanged.params);

    const insertAttachmentStatements = attachments.map((att) => {
      return c.env.DB.prepare(
        `INSERT INTO attachments (
          id,
          document_id,
          file_name,
          file_size,
          mime_type,
          r2_key,
          created_at
        ) SELECT ?, ?, ?, ?, ?, ?, ?
        WHERE ${keysUnused.sql} AND ${unchanged.sql}`,
      ).bind(
        att.id,
        id,
        att.fileName,
        att.fileSize,
        att.mimeType,
        att.r2Key,
        updatedAt,
        ...keysUnused.params,
        ...unchanged.params,
      );
    });

    // 置き換える現行の版を、リビジョンとして退避する。
    // 文の書き込みの条件は文書の更新と同じで、文書が更新されない場合は、リビジョンも追加しない。
    let revision: PreparedRevision | null = null;
    let revisionStatements: D1PreparedStatement[] = [];
    try {
      // 履歴の保存が無効な文書は、置き換える版を残さない。
      revision =
        authDoc.revisions_enabled === 1
          ? await prepareRevision(
              c.env.DB,
              c.env.BUCKET,
              authDoc,
              expectedPrefix,
            )
          : null;
      if (revision) {
        revisionStatements = buildRevisionStatements(c.env.DB, revision, {
          documentId: id,
          createdAt: updatedAt,
          actor: await resolveRevisionActor(c, {
            provider: authDoc.owner_provider,
            userId: authDoc.owner_user_id,
          }),
          via: 'api',
          guard: {
            sql: `${keysUnused.sql} AND ${unchanged.sql}`,
            params: [...keysUnused.params, ...unchanged.params],
          },
        });
      }
    } catch (error) {
      console.error('更新前の版の退避エラー:', error);
      if (revision) {
        await discardRevisionObjects(c.env.DB, c.env.BUCKET, [
          revision.contentR2Key,
        ]);
      }
      return c.json(errorBody('更新前の版の退避に失敗しました。'), 500);
    }

    try {
      const batchResults = await c.env.DB.batch([
        ...revisionStatements,
        deleteAttachmentsStatement,
        ...insertAttachmentStatements,
        documentStatement,
      ]);
      if (batchResults.at(-1)?.meta.changes === 0) {
        // 退避した本文は、どのリビジョンも参照しないため削除する。
        if (revision) {
          await discardRevisionObjects(c.env.DB, c.env.BUCKET, [
            revision.contentR2Key,
          ]);
        }
        // どの文も書き込まれていない。原因を読み直して、応答を分ける。
        const current = await c.env.DB.prepare(
          'SELECT status, updated_at, collab_until FROM documents WHERE id = ?',
        )
          .bind(id)
          .first<{
            status: DocumentRecord['status'];
            updated_at: string;
            collab_until: string | null;
          }>();

        if (!current || current.status === 'deleted') {
          return c.json(errorBody('ドキュメントが見つかりません。'), 404);
        }
        if (current.status === 'suspended') {
          return c.json(
            errorBody('規約違反の通報により凍結されています。'),
            403,
          );
        }
        // 認可の後に、同時編集が始まった。
        if (isCollabLeaseActive(current.collab_until)) {
          return c.json(errorBody(COLLAB_ACTIVE_MESSAGE), 409);
        }
        if (
          current.status !== 'published' ||
          current.updated_at !== authDoc.updated_at
        ) {
          // 編集の元にした版を示した更新は、後の更新との統合が要るため、他の競合と区別して返す。
          if (expectedUpdatedAt !== undefined) {
            return respondDocumentModified(c);
          }
          return c.json(
            errorBody(
              '他の操作と競合したため、更新を中止しました。再度お試しください。',
            ),
            409,
          );
        }
        return c.json(errorBody(new R2KeyInUseError().message), 409);
      }
    } catch (error) {
      console.error('D1ドキュメント更新エラー:', error);
      // 確定した後に届いた失敗の可能性があるため、参照の無い本文だけを削除する。
      if (revision) {
        await discardRevisionObjects(c.env.DB, c.env.BUCKET, [
          revision.contentR2Key,
        ]);
      }
      return c.json(errorBody('データベースの更新に失敗しました。'), 500);
    }

    // 上限を超えて D1 から外れた古い版の本文と、確定の直前に履歴が無効になって参照されなくなった退避の本文を削除する。
    // どのリビジョンも参照しないキーだけが削除される。失敗は応答に影響しない。
    if (revision) {
      await discardRevisionObjects(c.env.DB, c.env.BUCKET, [
        revision.contentR2Key,
        ...revision.purgedR2Keys,
      ]);
    }

    // 文書から外れた古い OGP 画像を削除する。同じキーの指定し直しは、削除しない。
    if (authDoc.ogp_image_key && authDoc.ogp_image_key !== ogpImage?.r2Key) {
      await discardDetachedOgpImages(c.env.DB, c.env.BUCKET, [
        authDoc.ogp_image_key,
      ]);
    }

    // 貸出の期限が切れたまま接続が残る部屋は、基準の本文を失うため、部屋を捨てて接続を切る。
    await revokeCollabSessions(c.env, authDoc, 'changed');

    c.header('Cache-Control', 'no-store');

    const responsePayload: DocumentUpdateResponse = {
      id,
      url: `/p/${id}`,
      title,
      visibility: finalVisibility,
      description: description ?? null,
      expiresAt: authDoc.expires_at,
      createdAt: authDoc.created_at,
      updatedAt,
    };

    return c.json(responsePayload, 200);
  },
);
