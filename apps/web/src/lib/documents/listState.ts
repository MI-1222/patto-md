/**
 * 文書一覧の、表示の対象と取得した結果の状態。
 *
 * @module
 */

import type { DocumentListItem, DocumentListResponse } from '@patto-md/shared';
import type { DocumentListExpiry } from './listUrl';

/** 一覧の対象。全体の公開文書か、自分の文書か。 */
export type DocumentTab = 'all' | 'mine';

/** 自分の文書の、フォルダと有効期限の状態での絞り込み。 */
export interface FolderScope {
  /** 絞り込むフォルダの slug。絞り込まないなら空。 */
  folder: string;
  /** 子孫のフォルダの文書も含めるか。 */
  descendants: boolean;
  /** 有効期限の状態での絞り込み。絞り込まないなら空。 */
  expiry: DocumentListExpiry;
}

/** フォルダにも有効期限の状態にも絞り込まない状態。 */
export const NO_FOLDER_SCOPE: FolderScope = {
  folder: '',
  descendants: false,
  expiry: '',
};

/** 取得した一覧と、取得したときの絞り込みの鍵。 */
export interface ListResult {
  /** 絞り込みを区別する鍵。いまの絞り込みの鍵と違えば、古い結果。 */
  key: string;
  /** 取得した応答。 */
  data: DocumentListResponse;
}

/** 取得の状態。 */
export interface ListDataState {
  /** 対象ごとの、最後に取得した結果。 */
  results: Record<DocumentTab, ListResult | null>;
  /** 取得中か。 */
  isLoading: boolean;
  /** 取得に失敗した場合のメッセージ。 */
  errorMessage: string | null;
  /** このブラウザの記録にあり、アカウントに保存していない文書。 */
  unclaimedDocs: DocumentListItem[];
}

/** 取得の状態を変えるイベント。 */
export type ListDataEvent =
  | { type: 'started' }
  | {
      type: 'loaded';
      tab: DocumentTab;
      key: string;
      data: DocumentListResponse;
    }
  | { type: 'unclaimedFound'; documents: DocumentListItem[] }
  | { type: 'failed'; message: string }
  | { type: 'finished' };

/**
 * 一覧を取得したときの絞り込みを表す鍵を作る。
 *
 * @param tag - タグの絞り込みの式。
 * @param scope - フォルダでの絞り込み。
 * @returns 絞り込みを区別する文字列。
 */
export function makeListKey(tag: string, scope: FolderScope): string {
  return `${tag}\u0000${scope.folder}\u0000${scope.folder && scope.descendants ? 'tree' : 'self'}\u0000${scope.expiry}`;
}

/**
 * 取得の状態の初期値を作る。
 *
 * @param initialData - サーバーが描画に使った、絞り込みの無い全体の一覧。
 * @param initialMine - 自分の文書で開くか。開く場合は、全体の一覧の結果を持たず、切り替えたときに取得する。
 * @returns 初期状態。マウント後に取得する場合は、読み込み中にする。
 */
export function createListDataState(
  initialData: DocumentListResponse | undefined,
  initialMine: boolean,
): ListDataState {
  const isLoading = initialMine || initialData === undefined;
  return {
    results: {
      all:
        !isLoading && initialData
          ? { key: makeListKey('', NO_FOLDER_SCOPE), data: initialData }
          : null,
      mine: null,
    },
    isLoading,
    errorMessage: null,
    unclaimedDocs: [],
  };
}

/**
 * 取得の状態を、イベントに応じて進める。
 *
 * 古い取得の結果を捨てる判定は、呼び出し側が行う。
 *
 * @param state - 現在の状態。
 * @param event - 起きたイベント。
 * @returns 次の状態。
 */
export function listDataReducer(
  state: ListDataState,
  event: ListDataEvent,
): ListDataState {
  switch (event.type) {
    case 'started':
      return { ...state, isLoading: true, errorMessage: null };
    case 'loaded':
      return {
        ...state,
        results: {
          ...state.results,
          [event.tab]: { key: event.key, data: event.data },
        },
      };
    case 'unclaimedFound':
      return { ...state, unclaimedDocs: event.documents };
    case 'failed':
      return { ...state, errorMessage: event.message };
    case 'finished':
      return { ...state, isLoading: false };
    default: {
      const unhandled: never = event;
      return unhandled;
    }
  }
}

/**
 * 一覧の対象を切り替えるときに、取り直すか。
 * 切り替えの後は、フォルダで絞り込まない 1 ページ目を表示する。
 *
 * @param result - 切り替え先の、最後に取得した結果。
 * @param tagQuery - いまのタグの絞り込みの式。
 * @returns 取り直すなら `true`。
 */
export function needsReloadOnSwitch(
  result: ListResult | null,
  tagQuery: string,
): boolean {
  return (
    result === null ||
    result.data.page !== 1 ||
    result.key !== makeListKey(tagQuery, NO_FOLDER_SCOPE)
  );
}
