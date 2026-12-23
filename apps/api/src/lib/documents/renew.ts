/**
 * 文書の再公開で、R2 のオブジェクトを新しい有効期限のプレフィックスへ移し、D1 の参照を付け替える手順。
 *
 * @module
 */

import { Buffer } from 'node:buffer';
import {
  type DocumentRenewRequest,
  MAX_SINGLE_FILE_SIZE,
} from '@patto-md/shared';
import { revokeCollabSessions } from '../../collab/collab-revoke.ts';
import { COLLAB_LEASE_FREE_SQL } from '../../collab/collab-lease.ts';
import type { AppBindings, AuthenticatedDocument } from '../../types.ts';
import {
  findReferencedRevisionKeys,
  relocateRevisionR2Key,
} from './document-revisions.ts';
import { findReferencedR2Keys } from './document-store.ts';
import {
  copyR2Object,
  createUniqueR2Key,
  getExpirationPrefix,
  getR2Text,
  R2ContentTooLargeError,
  readR2ObjectText,
  relocateR2Key,
  resolveR2FallbackCredentials,
} from '../storage/r2.ts';
import {
  sumAttachmentRowBytes,
  type DocumentOwner,
  type StorageAddition,
} from '../storage/storage-quota.ts';
import { calculateExpiresAt } from './date.ts';

/** 再公開の結果。成功以外は、呼び出し側が応答の状態コードと文言へ変換する。 */
export type RenewOutcome =
  /** 再公開に成功した。 */
  | { kind: 'renewed'; expiresAt: string | null; updatedAt: string }
  /** 本文か添付の実体がストレージに無い。 */
  | { kind: 'source-missing' }
  /** 処理中に文書が変更された。 */
  | { kind: 'conflict' }
  /** 本文が上限を超える。 */
  | { kind: 'content-too-large' }
  /** 保存容量の上限の検査で拒否された。そのまま返せる応答を持つ。 */
  | { kind: 'quota-rejected'; response: Response }
  /** D1 かストレージの更新に失敗した。 */
  | { kind: 'failed' };

/**
 * 保存容量の検査。上限を超える場合や確かめられない場合は、そのまま返せる応答を返す。
 *
 * @param owner - 所有者。
 * @param addition - 要求で増える分。
 * @param excludeDocumentId - 集計から除く文書の ID。
 * @returns 拒否の応答。上限を超えなければ `null`。
 */
export type StorageQuotaCheck = (
  owner: DocumentOwner,
  addition: StorageAddition,
  excludeDocumentId: string,
) => Promise<Response | null>;

/**
 * 文書を再公開する。
 *
 * 現在時刻を起点に有効期限を再計算し、本文と添付と履歴の本文を新しいプレフィックスへコピーして、
 * 本文中の画像の URL を置換した上で、D1 の文書の情報と各キーをアトミックに更新する。
 * OGP 画像がある文書では、画像も移す。画像の実体が無い場合は、画像を外して再公開を続ける。
 * 中止した場合は、この要求が作ったコピー先を、どの文書も参照していなければ削除する。
 * 旧キーの実体は D1 の更新後に削除し、いずれかの文書が参照するキーは残す。削除の失敗は結果に影響しない。
 *
 * 読み取り、コピー、D1 の更新、旧キーの削除の順序と、中止する場合の結果の `kind` を次の図に示す。
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Caller as 呼び出し元
 *   participant Renew as renewDocument
 *   participant DB as D1
 *   participant R2 as R2
 *   participant Room as 同時編集の部屋
 *   Caller->>Renew: 対象の文書と新しい期限
 *   par
 *     Renew->>R2: 本文を読む
 *   and
 *     Renew->>DB: 添付の一覧を読む
 *   and
 *     Renew->>DB: リビジョンの一覧を読む
 *   end
 *   Note over Renew,R2: 本文が無い場合は、source-missing または conflict
 *   Renew->>Renew: 本文の画像の URL を新しいキーへ置換
 *   Note over Renew: 置換後の本文が上限を超える場合は content-too-large
 *   Renew->>Renew: 保存容量を検査（所有者がいる場合）
 *   Note over Renew: 保存容量の上限を超える場合は quota-rejected
 *   Renew->>R2: 添付と OGP 画像をコピー
 *   Note over Renew,R2: 添付の実体が無い場合は、コピー先を削除して<br>source-missing または conflict
 *   Renew->>R2: リビジョンの本文をコピー
 *   Renew->>R2: 置換した本文を保存
 *   Renew->>DB: 文書が未変更で、同時編集中でないことを条件に更新
 *   alt 文書の行が変わらない
 *     Renew->>R2: 作ったコピー先を削除
 *     Renew-->>Caller: conflict
 *   else 更新が確定
 *     Renew->>R2: 参照の無い旧キーを削除
 *     Renew->>Room: 部屋を閉じる
 *     Renew-->>Caller: renewed
 *   end
 *   Note over Renew,R2: 読み取り、コピー、保存、更新の例外は、参照の無いコピー先を削除して<br>failed（本文の大きさの超過は content-too-large）
 * ```
 *
 * @param env - Workers のバインディング。
 * @param authDoc - 認可済みの再公開の対象の文書。
 * @param expiration - 新しい有効期限のプリセット。
 * @param checkStorageQuota - 保存容量の検査。
 * @returns 再公開の結果。
 */
export async function renewDocument(
  env: AppBindings,
  authDoc: AuthenticatedDocument,
  expiration: DocumentRenewRequest['expiration'],
  checkStorageQuota: StorageQuotaCheck,
): Promise<RenewOutcome> {
  const id = authDoc.id;
  const now = new Date();
  const newExpiresAt = calculateExpiresAt(expiration, now);
  const updatedAt = now.toISOString();

  /** 延長後の有効期限プリセットに対応する新プレフィックス。 */
  const newPrefix = getExpirationPrefix(expiration);
  /** ライフサイクルで消えない、無期限のプレフィックス。 */
  const permanentPrefix = getExpirationPrefix('never');
  const oldContentKey = authDoc.content_r2_key;
  const r2Creds = resolveR2FallbackCredentials(env);

  /**
   * コピー元が無い場合の結果を返す。
   * 別の操作が文書を更新して旧キーを削除した場合は、欠落ではなく競合とする。
   */
  const respondMissingSource = async (): Promise<RenewOutcome> => {
    const current = await env.DB.prepare(
      'SELECT updated_at FROM documents WHERE id = ?',
    )
      .bind(id)
      .first<{ updated_at: string }>();
    if (current && current.updated_at !== authDoc.updated_at) {
      return { kind: 'conflict' };
    }
    return { kind: 'source-missing' };
  };

  /** 本文が上限を超える場合の結果。 */
  const respondContentTooLarge = (): RenewOutcome => ({
    kind: 'content-too-large',
  });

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
        ...(await findReferencedR2Keys(env.DB, createdKeys)),
        ...(await findReferencedRevisionKeys(env.DB, createdKeys)),
      ]);
      const deletions = await Promise.allSettled(
        createdKeys
          .filter((key) => !referenced.has(key))
          .map((key) => env.BUCKET.delete(key)),
      );
      const failure = deletions.find((result) => result.status === 'rejected');
      if (failure) {
        throw failure.reason;
      }
    } catch (error) {
      console.warn('中止した再公開のコピー先の削除に失敗しました。', error);
    }
  };

  /**
   * 元の本文を読む。
   *
   * バインディングで読めない場合は、ローカル開発向けのフォールバックの経路で読む。
   * バインディングの例外は、そのまま送出する。
   *
   * @returns 本文のテキスト。どちらの経路でも見つからない場合は `null`。
   */
  const readSourceText = async (): Promise<string | null> => {
    const contentObject = await env.BUCKET.get(oldContentKey);
    return contentObject
      ? await readR2ObjectText(oldContentKey, contentObject)
      : await getR2Text(env.BUCKET, oldContentKey, r2Creds);
  };

  try {
    // 本文の読み取り、添付の一覧、リビジョンの一覧は、互いに独立しているため、並行して始める。
    // 失敗は、本文、添付、リビジョンの順に評価する。先に失敗した側ではなく、直列に取得した場合と同じ結果にする。
    // 同期例外でも、始めた取得の Promise が未処理の拒否にならないように、各取得を async 関数で包む。
    const [contentSettled, attachmentsSettled, revisionsSettled] =
      await Promise.allSettled([
        readSourceText(),
        (async () =>
          await env.DB.prepare(
            'SELECT id, r2_key, file_size FROM attachments WHERE document_id = ?',
          )
            .bind(id)
            .all<{ id: string; r2_key: string; file_size: number }>())(),
        (async () =>
          await env.DB.prepare(
            `SELECT id, revision_number, content_r2_key
          FROM document_revisions WHERE document_id = ?`,
          )
            .bind(id)
            .all<{
              id: string;
              revision_number: number;
              content_r2_key: string;
            }>())(),
      ]);

    // 読み取りの失敗を欠落と扱わないように、バインディングの例外はそのまま送出させる。
    if (contentSettled.status === 'rejected') {
      throw contentSettled.reason;
    }
    /** 置換対象となる Markdown 本文テキスト。 */
    let updatedContentText = contentSettled.value;
    if (updatedContentText === null) {
      return await respondMissingSource();
    }

    if (attachmentsSettled.status === 'rejected') {
      throw attachmentsSettled.reason;
    }
    const { results: attachments } = attachmentsSettled.value;

    if (revisionsSettled.status === 'rejected') {
      throw revisionsSettled.reason;
    }
    const { results: revisions } = revisionsSettled.value;

    /** 旧キーから新キーへの対応。同じキーを複数回持つ文書があるため、重複を除く。 */
    const keyMigrations = new Map(
      attachments.map((att) => [
        att.r2_key,
        relocateR2Key(att.r2_key, newPrefix),
      ]),
    );
    // 添付が移る場合は本文の画像 URL が変わる。公開中の本文を D1 の確定前に、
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
      const rejected = await checkStorageQuota(
        {
          ownerProvider: authDoc.owner_provider,
          ownerUserId: authDoc.owner_user_id,
        },
        {
          documents: 1,
          bytes:
            newContentSize +
            sumAttachmentRowBytes(attachments) +
            (authDoc.ogp_image_size ?? 0),
        },
        id,
      );
      if (rejected) {
        return { kind: 'quota-rejected', response: rejected };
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
        copyR2Object(env.BUCKET, oldKey, newKey),
      ),
      // 読み取りの失敗を欠落と扱わないように、バインディングの例外はそのまま送出させる。
      ...permanentEntries.map(
        async ([key]) => (await env.BUCKET.head(key)) !== null,
      ),
    ]);
    // OGP 画像は本文から再生成できる派生物のため、実体が無くても再公開は止めず、画像だけを外す。
    // 期限切れの文書は、ライフサイクルで画像が先に消えていることがある。
    const ogpResult =
      oldOgpKey && newOgpKey
        ? await Promise.allSettled([
            oldOgpKey === newOgpKey && newOgpKey.startsWith(permanentPrefix)
              ? env.BUCKET.head(oldOgpKey).then((object) => object !== null)
              : copyR2Object(env.BUCKET, oldOgpKey, newOgpKey),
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
          ? env.BUCKET.head(oldKey).then((object) => object !== null)
          : copyR2Object(env.BUCKET, oldKey, newKey),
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
      ({ oldKey, newKey }, index) => revisionCopied[index] && oldKey !== newKey,
    );

    await env.BUCKET.put(newContentKey, updatedContentText, {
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
        env.DB.prepare(
          `UPDATE attachments SET r2_key = ? WHERE id = ? AND ${unchanged.sql}`,
        ).bind(migration.newR2Key, migration.id, ...unchanged.params),
      );
    const revisionStatements = revisionMigrations.map(
      ({ id: revisionId, newKey }) =>
        env.DB.prepare(
          `UPDATE document_revisions SET content_r2_key = ? WHERE id = ? AND ${unchanged.sql}`,
        ).bind(newKey, revisionId, ...unchanged.params),
    );
    const documentStatement = env.DB.prepare(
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

    const batchResults = await env.DB.batch([
      ...attachmentStatements,
      ...revisionStatements,
      documentStatement,
    ]);
    if (batchResults.at(-1)?.meta.changes === 0) {
      await discardCreatedKeys();
      return { kind: 'conflict' };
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
    return { kind: 'failed' };
  }

  // 再公開は D1 の更新で確定しているため、削除の失敗は記録に留める。
  if (replacedKeys.length > 0) {
    try {
      const referenced = await findReferencedR2Keys(env.DB, replacedKeys);
      // 1 件の失敗で応答を先に返すと、残りの削除が打ち切られうるため、全件の完了を待つ。
      const deletions = await Promise.allSettled(
        replacedKeys
          .filter((key) => !referenced.has(key))
          .map((key) => env.BUCKET.delete(key)),
      );
      const failure = deletions.find((result) => result.status === 'rejected');
      if (failure) {
        throw failure.reason;
      }
    } catch (error) {
      console.warn('旧ストレージキーの削除に失敗しました。', error);
    }
  }

  // 貸出の期限が切れたまま接続が残る部屋は、基準の本文を失うため、部屋を捨てて接続を切る。
  await revokeCollabSessions(env, authDoc, 'changed');

  return { kind: 'renewed', expiresAt: newExpiresAt, updatedAt };
}
