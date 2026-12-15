import { parseTagFilterQuery, tagFilterToQuery } from './tagFilter';

/** 文書一覧の URL に載せる状態。 */
export interface DocumentListUrlState {
  /** 自分の文書だけに絞るか。 */
  mine: boolean;
  /** ページ番号(1 始まり)。 */
  page: number;
  /** タグの絞り込みの式。絞り込まないなら空。 */
  tag: string;
}

/** 自分の文書への転送先のパス。 */
const MY_DOCUMENTS_PATH = '/documents';

/**
 * 文書一覧の URL のクエリを解釈する。
 *
 * 自分の文書のみの指定は `mine=1` か `mine=true` で表す。
 * 旧形式の `tab=mine` も同じ意味として受け取り、既存のリンクとブックマークを壊さない。
 *
 * @param search - `location.search` 相当の文字列。先頭の `?` は省略できる。
 * @returns 解釈した状態。不正な値は既定値に置き換える。
 */
export function parseDocumentListUrl(search: string): DocumentListUrlState {
  const params = new URLSearchParams(search);
  const mineParam = params.get('mine');
  const mine =
    mineParam === '1' || mineParam === 'true' || params.get('tab') === 'mine';
  const pageParam = Number.parseInt(params.get('page') ?? '1', 10);
  const page = Number.isInteger(pageParam) && pageParam > 0 ? pageParam : 1;
  const tag = tagFilterToQuery(parseTagFilterQuery(params.get('tag') ?? ''));
  return { mine, page, tag };
}

/**
 * 既存のクエリへ文書一覧の状態を反映した、新しいクエリを作る。
 *
 * 一覧と関係のないクエリは残す。旧形式の `tab` は消す。入力は書き換えない。
 *
 * @param source - 元のクエリ。
 * @param state - 反映する状態。
 * @returns 状態を反映した新しいクエリ。
 */
export function applyDocumentListState(
  source: URLSearchParams,
  state: DocumentListUrlState,
): URLSearchParams {
  const params = new URLSearchParams(source);
  params.delete('tab');
  if (state.mine) {
    params.set('mine', '1');
  } else {
    params.delete('mine');
  }
  if (state.page > 1) {
    params.set('page', String(state.page));
  } else {
    params.delete('page');
  }
  if (state.tag) {
    params.set('tag', state.tag);
  } else {
    params.delete('tag');
  }
  return params;
}

/**
 * 旧 `/my`(マイドキュメント)へのアクセスを、文書一覧へ転送する先を求める。
 *
 * `page` と `tag` は引き継ぐ。トークン管理(`tab=tokens`)は転送しない。
 *
 * @param search - `/my` のクエリ。
 * @returns 転送先のパスとクエリ。転送しないなら `null`。
 */
export function buildLegacyMyRedirect(search: string): string | null {
  const source = new URLSearchParams(search);
  if (source.get('tab') === 'tokens') return null;
  const { page, tag } = parseDocumentListUrl(search);
  const params = applyDocumentListState(new URLSearchParams(), {
    mine: true,
    page,
    tag,
  });
  return `${MY_DOCUMENTS_PATH}?${params.toString()}`;
}
