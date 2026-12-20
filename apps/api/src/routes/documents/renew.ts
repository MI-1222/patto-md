/**
 * 文書の再公開 (`POST /:id/renew`) のルーター。
 */

import { Buffer } from 'node:buffer';
import {
  documentRenewRequestSchema,
  MAX_SINGLE_FILE_SIZE,
  RATE_LIMIT_DOCUMENT_RENEW_LIMIT,
  RATE_LIMIT_DOCUMENT_RENEW_WINDOW_SECONDS,
  type DocumentRenewResponse,
  z,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { revokeCollabSessions } from '../../collab/collab-revoke.ts';
import {
  COLLAB_ACTIVE_MESSAGE,
  COLLAB_LEASE_FREE_SQL,
  isCollabLeaseActive,
} from '../../collab/collab-lease.ts';
import { calculateExpiresAt } from '../../lib/documents/date.ts';
import { NEVER_EXPIRATION_OWNER_REQUIRED_MESSAGE } from '../../lib/policy/expiration-policy.ts';
import {
  findReferencedRevisionKeys,
  relocateRevisionR2Key,
} from '../../lib/documents/document-revisions.ts';
import {
  copyR2Object,
  createUniqueR2Key,
  getExpirationPrefix,
  getR2Text,
  R2ContentTooLargeError,
  readR2ObjectText,
  relocateR2Key,
  resolveR2FallbackCredentials,
} from '../../lib/storage/r2.ts';
import { findReferencedR2Keys } from '../../lib/documents/document-store.ts';
import { createDocumentAuthMiddleware } from '../../middlewares/auth.ts';
import { createEditScopeMiddleware } from '../../middlewares/edit-scope.ts';
import { createRateLimitMiddleware } from '../../middlewares/rate-limit.ts';
import type { AppEnv } from '../../types.ts';
import { respondIfStorageQuotaExceeded } from './shared.ts';

export const renewRouter = new Hono<AppEnv>();

/**
 * ドキュメント再公開および有効期限延長エンドポイント(`POST /api/documents/:id/renew`)。
 *
 * 特権 `edit` トークン保持者のみ実行可能。
 * 現在時刻を起点に指定プリセットから有効期限を再計算し、`status = 'published'` に復帰させる。
 * R2 上の Markdown 本文および添付アセットをコピーして起算日(Creation Time)を更新する。
 * 有効期限のプレフィックスが変わるオブジェクトは新しいキーへコピーし(添付が移る場合は本文も移す)、
 * 本文中の画像参照 URL (`/api/assets/...`) を新キーへ一括置換した上で、D1 のドキュメント情報および添付キーをアトミックに更新する。
 * 旧キーの実体は D1 の更新後に削除し、いずれかの文書が参照するキーは残す。削除の失敗は応答に影響しない。
 *
 * 本文か添付の実体が無い場合は 410、処理中に文書が変更された場合は 409 を返す。
 * OGP 画像は本文から再生成できる派生物のため、実体が無い場合は再公開を止めず、画像だけを外す。
 * 本文が上限を超える場合 (画像の URL の置換で超える場合を含む) は、何も書き込まずに 413 を返す。
 * 所有者のいない文書を無期限 (`never`) へ再公開する要求は、何も書き込まずに 403 を返す。
 * いずれの場合も D1 は変更せず、旧キーを削除しない。中止した場合は、この要求が作ったコピー先を削除する。
 * `permanent/` に置かれたままの添付は書き直さず、キーが変わらない添付の D1 の行も更新しない。
 * リビジョンの本文も、添付と同じ規則で新しいプレフィックスへ移す。実体の無いリビジョンは、再公開を止めずに、そのまま残す。
 * 過去のリビジョンの本文中の画像の URL は、書き換えない。
 */
renewRouter.post(
  '/:id/renew',
  createRateLimitMiddleware({
    action: 'document-renew',
    limit: RATE_LIMIT_DOCUMENT_RENEW_LIMIT,
    windowSeconds: RATE_LIMIT_DOCUMENT_RENEW_WINDOW_SECONDS,
  }),
  createDocumentAuthMiddleware('edit'),
  createEditScopeMiddleware(),
  async (c) => {
    const authDoc = c.get('authDoc')!;
    const id = authDoc.id;

    // 再公開は、有効期限の変更で本文のキーを付け替えるため、同時編集中は断る。
    if (isCollabLeaseActive(authDoc.collab_until)) {
      return c.json({ error: { message: COLLAB_ACTIVE_MESSAGE } }, 409);
    }

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json(
        {
          error: {
            message: '不正なJSON形式のリクエスト。',
          },
        },
        400,
      );
    }

    const parsed = documentRenewRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        {
          error: {
            message: 'リクエストパラメータの検証に失敗しました。',
            details: z.flattenError(parsed.error),
          },
        },
        400,
      );
    }

    const { expiration } = parsed.data;

    // 匿名の文書を無期限にすると、R2 のライフサイクルで消えなくなる。
    // 編集用トークンを持っていても、文書をアカウントに保存してからに限る。
    if (expiration === 'never' && !authDoc.owner_user_id) {
      return c.json(
        { error: { message: NEVER_EXPIRATION_OWNER_REQUIRED_MESSAGE } },
        403,
      );
    }

    const now = new Date();
    const newExpiresAt = calculateExpiresAt(expiration, now);
    const updatedAt = now.toISOString();

    /** 延長後の有効期限プリセットに対応する新プレフィックス。 */
    const newPrefix = getExpirationPrefix(expiration);
    /** ライフサイクルで消えない、無期限のプレフィックス。 */
    const permanentPrefix = getExpirationPrefix('never');
    const oldContentKey = authDoc.content_r2_key;
    const r2Creds = resolveR2FallbackCredentials(c.env);
    const conflictBody = {
      error: {
        message:
          '他の操作と競合したため、再公開を中止しました。再度お試しください。',
      },
    };

    /**
     * コピー元が無い場合の応答を返す。
     * 別の操作が文書を更新して旧キーを削除した場合は、欠落ではなく競合とする。
     */
    const respondMissingSource = async () => {
      const current = await c.env.DB.prepare(
        'SELECT updated_at FROM documents WHERE id = ?',
      )
        .bind(id)
        .first<{ updated_at: string }>();
      if (current && current.updated_at !== authDoc.updated_at) {
        return c.json(conflictBody, 409);
      }
      return c.json(
        {
          error: {
            message: '再公開に必要なファイルがストレージに存在しません。',
          },
        },
        410,
      );
    };

    /** 本文が上限を超える場合の応答。 */
    const respondContentTooLarge = () =>
      c.json(
        {
          error: {
            message: `本文が上限 (${MAX_SINGLE_FILE_SIZE / (1024 * 1024)}MB) を超えるため、再公開できません。`,
          },
        },
        413,
      );

    /** 参照を付け替えた後に削除する旧キー。 */
    let replacedKeys: string[] = [];

    /** この要求が新しく作るコピー先のキー。中止した場合に、どの文書も参照していなければ削除する。 */
    const createdKeys: string[] = [];

    /** D1 の更新が確定した後は `true`。 */
    let isCommitted = false;

    /**
     * 中止した場合に、この要求が作ったコピー先を削除する。
     *
     * D1 の更新が確定していた場合は削除しない。確定したかどうかが分からない失敗では、
     * 文書がコピー先を参照しているかを読み直して確かめる。
     * 参照を確かめられない場合も削除せず、残すことを選ぶ。削除の失敗は記録に留める。
     */
    const discardCreatedKeys = async () => {
      if (isCommitted || createdKeys.length === 0) {
        return;
      }
      try {
        const referenced = new Set([
          ...(await findReferencedR2Keys(c.env.DB, createdKeys)),
          ...(await findReferencedRevisionKeys(c.env.DB, createdKeys)),
        ]);
        const deletions = await Promise.allSettled(
          createdKeys
            .filter((key) => !referenced.has(key))
            .map((key) => c.env.BUCKET.delete(key)),
        );
        const failure = deletions.find(
          (result) => result.status === 'rejected',
        );
        if (failure) {
          throw failure.reason;
        }
      } catch (error) {
        console.warn('中止した再公開のコピー先の削除に失敗しました。', error);
      }
    };

    try {
      // 読み取りの失敗を欠落と扱わないように、バインディングの例外はそのまま送出させる。
      const contentObject = await c.env.BUCKET.get(oldContentKey);
      /** 置換対象となる Markdown 本文テキスト。 */
      let updatedContentText = contentObject
        ? await readR2ObjectText(oldContentKey, contentObject)
        : await getR2Text(c.env.BUCKET, oldContentKey, r2Creds);
      if (updatedContentText === null) {
        return await respondMissingSource();
      }

      const { results: attachments } = await c.env.DB.prepare(
        'SELECT id, r2_key, file_size FROM attachments WHERE document_id = ?',
      )
        .bind(id)
        .all<{ id: string; r2_key: string; file_size: number }>();

      const { results: revisions } = await c.env.DB.prepare(
        `SELECT id, revision_number, content_r2_key
        FROM document_revisions WHERE document_id = ?`,
      )
        .bind(id)
        .all<{
          id: string;
          revision_number: number;
          content_r2_key: string;
        }>();

      /** 旧キーから新キーへの対応。同じキーを複数回持つ文書があるため、重複を除く。 */
      const keyMigrations = new Map(
        attachments.map((att) => [
          att.r2_key,
          relocateR2Key(att.r2_key, newPrefix),
        ]),
      );
      // 添付が移る場合は本文の画像 URL が変わる。公開中の本文を D1 の確定前に
      // 書き換えないように、本文のプレフィックスが同じでも新しいキーへ保存する。
      const attachmentsMove = [...keyMigrations].some(
        ([oldKey, newKey]) => oldKey !== newKey,
      );
      /** 本文の保存先の R2 オブジェクトキー。 */
      const newContentKey = attachmentsMove
        ? createUniqueR2Key(oldContentKey, newPrefix)
        : relocateR2Key(oldContentKey, newPrefix);
      keyMigrations.set(oldContentKey, newContentKey);
      /** 添付ファイルの新キー移行情報一覧。 */
      const attachmentMigrations = attachments.map((att) => ({
        id: att.id,
        oldR2Key: att.r2_key,
        newR2Key: keyMigrations.get(att.r2_key)!,
      }));

      for (const { oldR2Key, newR2Key } of attachmentMigrations) {
        if (oldR2Key !== newR2Key) {
          updatedContentText = updatedContentText
            .replaceAll(`/api/assets/${oldR2Key}`, `/api/assets/${newR2Key}`)
            .replaceAll(
              `/api/assets/${encodeURI(oldR2Key)}`,
              `/api/assets/${encodeURI(newR2Key)}`,
            );
        }
      }

      // 画像の URL のプレフィックスが長くなると、本文が大きくなる。上限を超える本文は読み込めなくなるため、
      // コピーの前に断り、何も書き込まない。
      /** 置換した後の本文の大きさ (バイト)。 */
      const newContentSize = Buffer.byteLength(updatedContentText, 'utf8');
      if (newContentSize > MAX_SINGLE_FILE_SIZE) {
        return respondContentTooLarge();
      }

      // 再公開する文書は、集計から除いて、新しい本文と添付の分を足す。猶予の期間も過ぎた文書を戻す場合は、文書数も増える。
      // コピーの前に確かめ、何も書き込まない。
      if (authDoc.owner_user_id && authDoc.owner_provider) {
        const rejected = await respondIfStorageQuotaExceeded(
          c,
          {
            ownerProvider: authDoc.owner_provider,
            ownerUserId: authDoc.owner_user_id,
          },
          {
            documents: 1,
            bytes:
              newContentSize +
              attachments.reduce((sum, att) => sum + att.file_size, 0) +
              (authDoc.ogp_image_size ?? 0),
          },
          id,
        );
        if (rejected) {
          return rejected;
        }
      }

      /** OGP 画像の移動先のキー。画像が無い文書では `null`。 */
      const oldOgpKey = authDoc.ogp_image_key ?? null;
      let newOgpKey = oldOgpKey ? relocateR2Key(oldOgpKey, newPrefix) : null;

      /** 本文以外の添付。本文は画像 URL を置換して保存するため、別に扱う。 */
      const attachmentEntries = [...keyMigrations].filter(
        ([oldKey]) => oldKey !== oldContentKey,
      );
      /**
       * `permanent/` に置かれたままの添付。ライフサイクルの起点を更新する必要が無いため書き直さず、実体の存在だけを確かめる。
       */
      const permanentEntries = attachmentEntries.filter(
        ([oldKey, newKey]) =>
          oldKey === newKey && newKey.startsWith(permanentPrefix),
      );
      const attachmentCopies = attachmentEntries.filter(
        (entry) => !permanentEntries.includes(entry),
      );
      createdKeys.push(
        ...attachmentCopies
          .filter(([oldKey, newKey]) => oldKey !== newKey)
          .map(([, newKey]) => newKey),
      );
      if (newContentKey !== oldContentKey) {
        createdKeys.push(newContentKey);
      }
      if (oldOgpKey && newOgpKey && oldOgpKey !== newOgpKey) {
        createdKeys.push(newOgpKey);
      }

      // 1 件の失敗で先に抜けると、実行中のコピーが中止の後始末より後に書き込まれ、参照の無い実体が残る。
      // 全件の完了を待ってから、失敗を送出する。
      const copyResults = await Promise.allSettled([
        ...attachmentCopies.map(([oldKey, newKey]) =>
          copyR2Object(c.env.BUCKET, oldKey, newKey),
        ),
        // 読み取りの失敗を欠落と扱わないように、バインディングの例外はそのまま送出させる。
        ...permanentEntries.map(
          async ([key]) => (await c.env.BUCKET.head(key)) !== null,
        ),
      ]);
      // OGP 画像は本文から再生成できる派生物のため、実体が無くても再公開は止めず、画像だけを外す。
      // 期限切れの文書は、ライフサイクルで画像が先に消えていることがある。
      const ogpResult =
        oldOgpKey && newOgpKey
          ? await Promise.allSettled([
              oldOgpKey === newOgpKey && newOgpKey.startsWith(permanentPrefix)
                ? c.env.BUCKET.head(oldOgpKey).then((object) => object !== null)
                : copyR2Object(c.env.BUCKET, oldOgpKey, newOgpKey),
            ])
          : [];
      const copyFailure = [...copyResults, ...ogpResult].find(
        (result) => result.status === 'rejected',
      );
      if (copyFailure) {
        throw copyFailure.reason;
      }
      const copied = copyResults.map(
        (result) => result.status === 'fulfilled' && result.value,
      );
      if (copied.includes(false)) {
        await discardCreatedKeys();
        return await respondMissingSource();
      }

      // リビジョンの本文も、文書と同じプレフィックスへ移し、ライフサイクルの起点を更新する。
      // 履歴の欠落で再公開を止めないように、実体の無い版は移さず、行も書き換えない。
      const revisionEntries = revisions.map((revision) => ({
        id: revision.id,
        oldKey: revision.content_r2_key,
        newKey: relocateRevisionR2Key(
          revision.content_r2_key,
          newPrefix,
          id,
          revision.revision_number,
        ),
      }));
      createdKeys.push(
        ...revisionEntries
          .filter(({ oldKey, newKey }) => oldKey !== newKey)
          .map(({ newKey }) => newKey),
      );
      // 1 件の失敗で先に抜けると、実行中のコピーが中止の後始末より後に書き込まれ、参照の無い実体が残る。
      // 全件の完了を待ってから、失敗を送出する。
      const revisionResults = await Promise.allSettled(
        revisionEntries.map(({ oldKey, newKey }) =>
          oldKey === newKey && newKey.startsWith(permanentPrefix)
            ? c.env.BUCKET.head(oldKey).then((object) => object !== null)
            : copyR2Object(c.env.BUCKET, oldKey, newKey),
        ),
      );
      const revisionFailure = revisionResults.find(
        (result) => result.status === 'rejected',
      );
      if (revisionFailure) {
        throw revisionFailure.reason;
      }
      const revisionCopied = revisionResults.map(
        (result) => result.status === 'fulfilled' && result.value,
      );
      /** 実体を移せたリビジョンのうち、キーが変わるもの。 */
      const revisionMigrations = revisionEntries.filter(
        ({ oldKey, newKey }, index) =>
          revisionCopied[index] && oldKey !== newKey,
      );

      await c.env.BUCKET.put(newContentKey, updatedContentText, {
        httpMetadata: {
          contentType: 'text/markdown; charset=utf-8',
        },
      });

      // OGP 画像の実体が無かった場合は、画像を外す。コピー先は作られていない。
      const hasOgpImage =
        oldOgpKey !== null &&
        newOgpKey !== null &&
        ogpResult[0]?.status === 'fulfilled' &&
        ogpResult[0].value;
      if (!hasOgpImage) {
        newOgpKey = null;
      }

      // 読み取った後に文書が変更された場合は、どの文も行を変更しない。
      // 文書の更新は `updated_at` を変えるため、最後に実行する。
      const unchanged = {
        sql: `EXISTS (
          SELECT 1 FROM documents
          WHERE id = ? AND updated_at = ? AND status = ?
            AND ${COLLAB_LEASE_FREE_SQL}
        )`,
        params: [
          id,
          authDoc.updated_at,
          authDoc.status,
          new Date().toISOString(),
        ],
      };

      // キーが変わらない添付の行は、書き直さない。
      const attachmentStatements = attachmentMigrations
        .filter((migration) => migration.oldR2Key !== migration.newR2Key)
        .map((migration) =>
          c.env.DB.prepare(
            `UPDATE attachments SET r2_key = ? WHERE id = ? AND ${unchanged.sql}`,
          ).bind(migration.newR2Key, migration.id, ...unchanged.params),
        );
      const revisionStatements = revisionMigrations.map(
        ({ id: revisionId, newKey }) =>
          c.env.DB.prepare(
            `UPDATE document_revisions SET content_r2_key = ? WHERE id = ? AND ${unchanged.sql}`,
          ).bind(newKey, revisionId, ...unchanged.params),
      );
      const documentStatement = c.env.DB.prepare(
        `UPDATE documents
        SET expires_at = ?,
            status = 'published',
            updated_at = ?,
            content_r2_key = ?,
            content_size = ?,
            ogp_image_key = ?,
            ogp_image_size = ?
        WHERE id = ? AND ${unchanged.sql}`,
      ).bind(
        newExpiresAt,
        updatedAt,
        newContentKey,
        newContentSize,
        newOgpKey,
        newOgpKey ? (authDoc.ogp_image_size ?? 0) : 0,
        id,
        ...unchanged.params,
      );

      const batchResults = await c.env.DB.batch([
        ...attachmentStatements,
        ...revisionStatements,
        documentStatement,
      ]);
      if (batchResults.at(-1)?.meta.changes === 0) {
        await discardCreatedKeys();
        return c.json(conflictBody, 409);
      }
      isCommitted = true;

      replacedKeys = [
        ...[...keyMigrations]
          .filter(([oldKey, newKey]) => oldKey !== newKey)
          .map(([oldKey]) => oldKey),
        ...revisionMigrations.map(({ oldKey }) => oldKey),
        ...(oldOgpKey && oldOgpKey !== newOgpKey ? [oldOgpKey] : []),
      ];
    } catch (error) {
      await discardCreatedKeys();
      if (error instanceof R2ContentTooLargeError) {
        return respondContentTooLarge();
      }
      console.error('ドキュメント有効期限延長・ストレージ移行エラー:', error);
      return c.json(
        {
          error: {
            message: 'データベースまたはストレージの更新に失敗しました。',
          },
        },
        500,
      );
    }

    // 再公開は D1 の更新で確定しているため、削除の失敗は記録に留める。
    if (replacedKeys.length > 0) {
      try {
        const referenced = await findReferencedR2Keys(c.env.DB, replacedKeys);
        // 1 件の失敗で応答を先に返すと、残りの削除が打ち切られうるため、全件の完了を待つ。
        const deletions = await Promise.allSettled(
          replacedKeys
            .filter((key) => !referenced.has(key))
            .map((key) => c.env.BUCKET.delete(key)),
        );
        const failure = deletions.find(
          (result) => result.status === 'rejected',
        );
        if (failure) {
          throw failure.reason;
        }
      } catch (error) {
        console.warn('旧ストレージキーの削除に失敗しました。', error);
      }
    }

    // 貸出の期限が切れたまま接続が残る部屋は、基準の本文を失うため、部屋を捨てて接続を切る。
    await revokeCollabSessions(c.env, authDoc, 'changed');

    c.header('Cache-Control', 'no-store');

    const responsePayload: DocumentRenewResponse = {
      id,
      url: `/p/${id}`,
      expiresAt: newExpiresAt,
      updatedAt,
    };

    return c.json(responsePayload, 200);
  },
);
