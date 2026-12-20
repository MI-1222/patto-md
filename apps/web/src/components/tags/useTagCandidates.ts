import { useCallback, useEffect, useState } from 'react';
import { MAX_TAG_COUNT_LIMIT } from '@patto-md/shared';
import { fetchTagCounts } from '../../lib/api/client';
import {
  getTagCandidates,
  tagCandidateScopeKey,
  type TagCandidateScope,
} from '../../lib/documents/tagCandidateCache';

/** `useTagCandidates` の戻り値。 */
export interface TagCandidatesState {
  /** 範囲の候補のタグ。件数の多い順。取得前と失敗したときは空。 */
  tags: readonly string[];
  /** 候補の取得を求める。入力欄にフォーカスが入ったときに呼ぶ。範囲ごとに 1 回だけ通信する。 */
  request: () => void;
}

/** 取得を求めた回数が 0 のときの値。 */
const NOT_REQUESTED = 0;

/** 候補が無いときの値。描画のたびに新しい配列を作らないよう、1 つに固定する。 */
const NO_CANDIDATES: readonly string[] = [];

/**
 * タグの入力欄に出す候補を、範囲ごとに取得する。
 *
 * 通信は、`request` が呼ばれてから 1 回だけ行う。入力のたびには取得しない。
 * 同じ範囲は、絞り込みのモーダルと共有するキャッシュから返す。範囲 (フォルダの選択) が変わったときは、
 * 取得を求めた後であれば、新しい範囲の候補を取り直す。
 * 候補は入力の補助のため、取得に失敗しても表示を出さず、候補なしとして扱う。次に `request` を呼べば取り直す。
 *
 * @param scope - 候補を数える範囲。
 * @param apiBaseUrl - 接続先 API のベース URL。省略した場合は既定の接続先を使う。
 * @returns 候補のタグと、取得を求める関数。
 */
export function useTagCandidates(
  scope: TagCandidateScope,
  apiBaseUrl?: string,
): TagCandidatesState {
  const { mine, folder, descendants } = scope;
  const scopeKey = tagCandidateScopeKey({ mine, folder, descendants });
  /** 取得を求めた回数。呼ぶたびに増やし、失敗の後の取り直しにも使う。 */
  const [requestCount, setRequestCount] = useState(NOT_REQUESTED);
  /** 取得した候補と、その範囲のキー。範囲が変わった直後に、前の範囲の候補を見せないために持つ。 */
  const [loaded, setLoaded] = useState<{
    key: string;
    tags: readonly string[];
  } | null>(null);

  const request = useCallback(() => setRequestCount((count) => count + 1), []);

  useEffect(() => {
    if (requestCount === NOT_REQUESTED) return;
    let cancelled = false;
    getTagCandidates({ mine, folder, descendants }, async () => {
      const result = await fetchTagCounts({
        mine,
        folder,
        descendants,
        limit: MAX_TAG_COUNT_LIMIT,
        baseUrl: apiBaseUrl,
      });
      return result.data;
    }).then(
      (data) => {
        if (!cancelled) {
          // 覚えていた結果を取り直しただけのときは、同じ配列を保ち、再計算と再描画を避ける。
          setLoaded((current) =>
            current?.key === scopeKey
              ? current
              : { key: scopeKey, tags: data.items.map((item) => item.tag) },
          );
        }
      },
      () => {
        if (!cancelled) setLoaded(null);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [requestCount, scopeKey, mine, folder, descendants, apiBaseUrl]);

  return {
    tags: loaded?.key === scopeKey ? loaded.tags : NO_CANDIDATES,
    request,
  };
}
