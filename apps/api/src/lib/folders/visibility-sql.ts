/**
 * フォルダの公開範囲を扱う SQL の部品。
 *
 * 実効の公開範囲と、保護の境界を、部分木で再帰的に計算し直す文を作る。
 *
 * @module
 */

import {
  FOLDER_VISIBILITIES,
  type FolderVisibility,
  getSubtreePathRange,
} from '@patto-md/shared';

/**
 * 公開範囲の厳しさを数値にする SQL の式を返す (`public` が 0、`unlisted` が 1、`protected` が 2)。
 *
 * @param expression - 公開範囲を表す SQL の式。
 * @returns 厳しさの SQL の式。
 */
export function visibilityRankSql(expression: string): string {
  return `(CASE ${expression} WHEN 'protected' THEN 2 WHEN 'unlisted' THEN 1 ELSE 0 END)`;
}

/**
 * 2 つの公開範囲のうち、厳しいほうを選ぶ SQL の式を返す。
 *
 * @param first - 公開範囲を表す SQL の式。
 * @param second - もう 1 つの公開範囲を表す SQL の式。
 * @returns 厳しいほうを選ぶ SQL の式。
 */
export function stricterVisibilitySql(first: string, second: string): string {
  return `(CASE WHEN ${visibilityRankSql(first)} >= ${visibilityRankSql(second)} THEN ${first} ELSE ${second} END)`;
}

/**
 * 公開範囲の値を、SQL の文字列リテラルにする。
 * 列挙された 3 つの値以外は拒否し、SQL に任意の文字列を埋め込まないようにする。
 *
 * @param visibility - 公開範囲。
 * @returns 引用符で囲んだ SQL のリテラル。
 * @throws {Error} 3 つの値以外の場合。
 */
export function visibilityLiteral(visibility: FolderVisibility): string {
  if (!FOLDER_VISIBILITIES.includes(visibility)) {
    throw new Error(`不正な公開範囲です: ${String(visibility)}`);
  }
  return `'${visibility}'`;
}

/**
 * 部分木 (自分と子孫) の経路、深さ、実効の公開範囲、パスコードの境界を、現在の行から計算し直す文を返す。
 *
 * 根の親の配置と、各フォルダの `visibility` から、根を起点に子へたどって再帰的に計算する。
 * 計算は SQL の 1 文の中で行い、その時点の行を読むため、別の要求の変更と食い違わない。
 * `rootUpdatedAt` が根の `updated_at` と一致する場合にだけ動く。これにより、根の更新に成功した場合に限り、
 * 同じ `batch` の中で子孫を書き換える。
 *
 * @param db - D1 データベース。
 * @param rootId - 部分木の根のフォルダの ID。
 * @param rootUpdatedAt - 根の更新後の `updated_at`。
 * @param rootPath - 書き換え前の根の経路。更新の対象を、根の部分木の範囲検索に絞る。
 * @returns 準備済みの文。
 */
export function prepareSubtreeRecompute(
  db: D1Database,
  rootId: string,
  rootUpdatedAt: string,
  rootPath: string,
): D1PreparedStatement {
  const range = getSubtreePathRange(rootPath);
  const parentEffective = "COALESCE(p.effective_visibility, 'public')";
  return db
    .prepare(
      `UPDATE folders
      SET path = sub.path, depth = sub.depth,
          effective_visibility = sub.effective_visibility,
          access_root_id = sub.access_root_id
      FROM (
        WITH RECURSIVE sub(id, path, depth, effective_visibility, access_root_id) AS (
          SELECT f.id, COALESCE(p.path, '/') || f.id || '/', COALESCE(p.depth + 1, 0),
            ${stricterVisibilitySql(parentEffective, 'f.visibility')},
            CASE WHEN f.visibility = 'protected' THEN f.id ELSE p.access_root_id END
          FROM folders f LEFT JOIN folders p ON p.id = f.parent_id
          WHERE f.id = ?1 AND f.updated_at = ?2
          UNION ALL
          SELECT c.id, sub.path || c.id || '/', sub.depth + 1,
            ${stricterVisibilitySql('sub.effective_visibility', 'c.visibility')},
            CASE WHEN c.visibility = 'protected' THEN c.id ELSE sub.access_root_id END
          FROM folders c JOIN sub ON c.parent_id = sub.id
        )
        SELECT * FROM sub
      ) AS sub
      WHERE folders.id = sub.id AND folders.path >= ?3 AND folders.path < ?4`,
    )
    .bind(rootId, rootUpdatedAt, range.lower, range.upper);
}
