import type { FolderListItem } from '@patto-md/shared';
import { fetchOwnedFolders } from '../../lib/api/folderAdmin';
import {
  useAsyncResource,
  type AsyncResourceState,
} from '../../lib/ui/useAsyncResource';

/** 自分のフォルダの読み込みの状態。 */
export type OwnedFoldersStatus = AsyncResourceState<FolderListItem[]>['status'];

/** `useOwnedFolders` の戻り値。 */
export interface OwnedFoldersResult {
  /** 自分のフォルダの一覧。読み込めるまでは空。取り直しの間と失敗では、直前の一覧を残す。 */
  folders: FolderListItem[];
  /** 一度でも読み込めたか。偽の間の `folders` は、0 件ではなく未取得。 */
  hasLoaded: boolean;
  /** 読み込みの状態。 */
  status: OwnedFoldersStatus;
  /** 読み込みに失敗したときの例外。失敗していなければ `null`。 */
  error: unknown;
  /** もう一度読み込む。失敗の再試行と、件数が変わる操作の後の取り直しに使う。 */
  retry: () => void;
}

/** 読み込めていない間に返す、空の一覧。 */
const NO_FOLDERS: FolderListItem[] = [];

/**
 * 自分のフォルダの一覧を、1 回だけ取得する。
 *
 * フォルダのツリーや親の選択肢は、この一覧から組み立てるため、開閉や選び直しでは通信しない。
 * `enabled` が偽の間は取得せず、真になったとき、または接続先か `identityKey` が変わったときに取り直す。
 *
 * @param apiBaseUrl - 接続先 API のベース URL。
 * @param enabled - 取得してよいか。ログイン中のときだけ真にする。
 * @param identityKey - ログイン中のユーザーを表す鍵。変わると前の一覧を捨てて取り直す。
 *   ユーザーが切り替わらない画面では省略する。
 * @returns フォルダの一覧と、読み込みの状態。
 */
export function useOwnedFolders(
  apiBaseUrl: string | undefined,
  enabled: boolean,
  identityKey = '',
): OwnedFoldersResult {
  const { state, data, retry } = useAsyncResource(
    enabled ? JSON.stringify([apiBaseUrl ?? null, identityKey]) : null,
    () => fetchOwnedFolders(apiBaseUrl),
  );

  return {
    folders: data ?? NO_FOLDERS,
    hasLoaded: data !== undefined,
    status: state.status,
    error: state.status === 'error' ? state.error : null,
    retry,
  };
}
