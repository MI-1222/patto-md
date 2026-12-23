/**
 * 同時編集の部屋への、権限の変更や削除の通知。
 *
 * 文書の削除、フォルダの移動、保護の変更などで、接続中の参加者の権限が変わる場合に、部屋へ知らせて接続を切らせる。
 * 通知は補助であり、失敗しても本体の操作は成功として扱う。
 * 文書の削除と本文の置き換えは、通知が届かなくても、次の確定で部屋が検出して接続を閉じる。
 * 権限の変更は確定では検出できないため、通知が届かなかった接続は、閉じるまで編集を続けられる。
 * 閉じた後の再接続には、新しいチケットの認可が要る。
 *
 * @module
 */

import {
  COLLAB_REVOKE_PATH_PREFIX,
  type CollabRevocation,
} from './protocol.ts';
import type { AppBindings } from '../types.ts';

/**
 * 1 回のフォルダの操作で通知する部屋の数の上限。
 * 1 つの要求が呼べる外部の数には上限があるため、他の呼び出しの分を見込んで、保守的に決める。
 */
const MAX_FOLDER_REVOCATIONS = 20;

/** 通知に使う環境のバインディング。 */
export type RevokeEnv = Pick<AppBindings, 'COLLAB_ROOM' | 'DB'>;

/**
 * 1 つの文書の部屋へ通知する。
 *
 * @param env - 環境のバインディング。
 * @param doc - 対象の文書。`collab_until` が空なら、部屋に接続が無いため、何もしない。
 * @param kind - 切断の理由。
 */
export async function revokeCollabSessions(
  env: Pick<AppBindings, 'COLLAB_ROOM'>,
  doc: { id: string; collab_until?: string | null },
  kind: CollabRevocation,
): Promise<void> {
  if (!doc.collab_until || !env.COLLAB_ROOM) {
    return;
  }
  try {
    const stub = env.COLLAB_ROOM.get(env.COLLAB_ROOM.idFromName(doc.id));
    const response = await stub.fetch(
      new Request(
        `https://collab.internal${COLLAB_REVOKE_PATH_PREFIX}${kind}`,
        {
          method: 'POST',
        },
      ),
    );
    if (!response.ok) {
      console.error(
        `同時編集の部屋への通知に失敗しました。status=${response.status}`,
      );
    }
  } catch (error) {
    console.error('同時編集の部屋への通知に失敗しました。', error);
  }
}

/**
 * フォルダとその子孫のフォルダにある、同時編集中の文書の部屋へ通知する。
 * フォルダの保護や位置の変更は、配下の文書の閲覧の条件を変えるため。
 *
 * @param env - 環境のバインディング。
 * @param folderPath - 変更後のフォルダの `path` (例: `/a/b/`)。子孫は、この接頭辞で見つける。
 * @param kind - 切断の理由。
 */
export async function revokeFolderCollabSessions(
  env: RevokeEnv,
  folderPath: string,
  kind: CollabRevocation,
): Promise<void> {
  if (!env.COLLAB_ROOM) {
    return;
  }
  try {
    const { results } = await env.DB.prepare(
      `SELECT d.id AS id, d.collab_until AS collab_until
       FROM documents d JOIN folders f ON f.id = d.folder_id
       WHERE d.collab_until IS NOT NULL AND d.status = 'published'
         AND instr(f.path, ?) = 1
       LIMIT ?`,
    )
      .bind(folderPath, MAX_FOLDER_REVOCATIONS + 1)
      .all<{ id: string; collab_until: string }>();
    if (results.length > MAX_FOLDER_REVOCATIONS) {
      console.warn(
        `同時編集中の文書が上限 (${MAX_FOLDER_REVOCATIONS} 件) を超えたため、一部の部屋へ通知できません。`,
      );
    }
    // `revokeCollabSessions` は例外を投げないため、1 つの部屋の失敗で他の通知は止まらない。
    await Promise.all(
      results
        .slice(0, MAX_FOLDER_REVOCATIONS)
        .map((doc) => revokeCollabSessions(env, doc, kind)),
    );
  } catch (error) {
    console.error('同時編集中の文書の参照に失敗しました。', error);
  }
}
