/**
 * 同時編集の API の Worker と、部屋 (Durable Object) の間の取り決め。
 *
 * ヘッダー名、内部の要求のパス、切断の理由を置く。API の経路 (`routes/*`、`lib/*`) は、部屋の実装 (`room`、`sync`、
 * `sql-store`、`yjs` 系) を読み込まずに、この取り決めだけを参照できる。
 *
 * @module
 */

/** API の Worker が付ける、文書の識別子のヘッダー。 */
export const COLLAB_DOCUMENT_ID_HEADER = 'x-collab-document-id';

/** API の Worker が付ける、文書の現在の本文の R2 キーのヘッダー。初期の本文を読む元と、部屋の基準の版を兼ねる。 */
export const COLLAB_CONTENT_KEY_HEADER = 'x-collab-content-key';

/** API の Worker が付ける、読み取り専用の接続かを表すヘッダー。値が `1` なら読み取り専用。 */
export const COLLAB_READ_ONLY_HEADER = 'x-collab-read-only';

/**
 * API の Worker が、権限の変更や削除を部屋へ知らせる内部の要求の、パスの接頭辞。
 * 利用者の接続は、`/api/documents/:id/collab` のパスのまま届くため、この接頭辞には当たらない。
 */
export const COLLAB_REVOKE_PATH_PREFIX = '/internal/revoke/';

/**
 * 部屋へ知らせる、接続を閉じる理由。
 * `access` は権限の変更、`changed` は部屋の外での本文の置き換え、`gone` は文書の削除を表す。
 */
export type CollabRevocation = 'access' | 'changed' | 'gone';
