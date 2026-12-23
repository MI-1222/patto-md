/**
 * 文書とフォルダの所有者の判定。
 *
 * @module
 */

/** 所有者の列を持つ行 (文書とフォルダ)。所有者のいない行は、列が `null` になる。 */
export interface OwnedRow {
  /** 所有者のプロバイダ側の利用者 ID。 */
  owner_user_id: string | null;
  /** 所有者のプロバイダ。 */
  owner_provider: string | null;
}

/** 利用者の識別。セッションの利用者と、PAT から分解した利用者が、この形になる。 */
export interface UserIdentity {
  /** プロバイダ (`github` など)。 */
  provider: string;
  /** プロバイダ側の利用者 ID。 */
  providerUserId: string;
}

/**
 * 行の所有者が、指定した利用者かを判定する。
 *
 * プロバイダと利用者 ID の両方が一致する場合に限り真とする。
 * 所有者のいない行 (列が `null`) は、どの利用者にも一致しない。
 * 型の上では起こらないが、利用者の側が `null` の壊れた入力でも、`null` 同士の一致で真にならないよう、
 * 所有者の列が両方とも非 `null` であることを先に確かめる。
 *
 * @param row - 所有者の列を持つ文書かフォルダの行。
 * @param user - 判定する利用者。
 * @returns 行の所有者が利用者なら `true`。
 */
export function isOwnedBy(row: OwnedRow, user: UserIdentity): boolean {
  return (
    row.owner_user_id !== null &&
    row.owner_provider !== null &&
    row.owner_user_id === user.providerUserId &&
    row.owner_provider === user.provider
  );
}
