/**
 * タグの絞り込みの候補(タグと件数の一覧)を、範囲ごとに覚える。
 *
 * 候補はモーダルを開いたときに 1 回だけ取得し、同じ範囲で開き直しても取り直さない。
 * 通信が失敗した場合は覚えず、次に開いたときに取り直す。
 *
 * 覚えた結果はモジュール全体で共有するため、ブラウザ専用とする(サーバー側で使うと、利用者の間で混ざる)。
 * ログイン中のユーザーが変わったときは、`clearTagCandidates` で捨てる。
 *
 * @module
 */
import type { TagCountResponse } from '@patto-md/shared';

/** 候補を数える範囲。 */
export interface TagCandidateScope {
  /** ログイン中ユーザー自身の文書の範囲か。 */
  mine?: boolean;
  /** 範囲のフォルダ(正規の slug または別名)。 */
  folder?: string;
  /** 子孫のフォルダの文書も含めるか。 */
  descendants?: boolean;
}

/** 範囲ごとの、取得の結果(取得中を含む)。 */
const cache = new Map<string, Promise<TagCountResponse>>();

/**
 * 範囲を、キャッシュのキーにする。意味の同じ範囲は、同じキーになる。
 * API は `mine` と `folder` を AND で絞るため、フォルダの範囲でも `mine` を区別する。
 *
 * @param scope - 候補を数える範囲。
 * @returns キャッシュのキー。
 */
export function tagCandidateScopeKey(scope: TagCandidateScope): string {
  const owner = scope.mine ? 'mine' : 'any';
  if (scope.folder) {
    return `folder:${scope.folder}:${scope.descendants ? 'tree' : 'self'}:${owner}`;
  }
  return scope.mine ? 'mine' : 'public';
}

/**
 * 範囲の候補を返す。覚えていれば取得せず、同時に呼ばれても取得は 1 回にまとめる。
 *
 * @param scope - 候補を数える範囲。
 * @param fetcher - 候補を取得する関数。覚えていないときだけ呼ぶ。
 * @returns 候補と、件数を数えた範囲の種類。
 */
export function getTagCandidates(
  scope: TagCandidateScope,
  fetcher: () => Promise<TagCountResponse>,
): Promise<TagCountResponse> {
  const key = tagCandidateScopeKey(scope);
  const cached = cache.get(key);
  if (cached) {
    return cached;
  }
  const pending = fetcher();
  cache.set(key, pending);
  pending.catch(() => {
    if (cache.get(key) === pending) {
      cache.delete(key);
    }
  });
  return pending;
}

/** 覚えている候補をすべて捨てる。ログイン状態やタグの変更の後に使う。 */
export function clearTagCandidates(): void {
  cache.clear();
}
