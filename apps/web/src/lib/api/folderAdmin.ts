/**
 * フォルダの管理 (作成、更新、移動、削除、別名、タグの削除) の API クライアント。
 *
 * 所有者のセッションの Cookie で認可されるため、すべての要求に認証情報を含める。
 * 失敗は `ApiError` で返し、メッセージには API の理由を使う。
 *
 * @module
 */

import type {
  FolderCreateRequest,
  FolderCreateResponse,
  FolderDeleteResponse,
  FolderListItem,
  FolderListResponse,
  FolderMoveRequest,
  FolderResponse,
  FolderTagRemoveResponse,
  FolderUpdateRequest,
} from '@patto-md/shared';
import { ApiError, getApiBaseUrl } from './client';
import { request as sendRequest } from './request';

/** 自分のフォルダの一覧を、1 回に取得する件数。API の上限と同じ。 */
const OWNED_FOLDERS_PAGE_SIZE = 50;

/** 自分のフォルダの一覧で、取得するページ数の上限。無限に読み続けないための歯止め。 */
const MAX_OWNED_FOLDER_PAGES = 10;

/**
 * 実効の公開範囲が緩む移動と、閲覧に要るパスコードが変わる移動に、確認が要るときのエラー。
 *
 * `loosenedCount` は、確認が要るフォルダの数 (公開範囲が緩むフォルダと、パスコードが変わるフォルダの合計)。確認を取ってから `confirm: true` で再度呼ぶ。
 */
export class FolderConfirmRequiredError extends ApiError {
  /** 確認が要るフォルダの数。 */
  readonly loosenedCount: number;

  constructor(message: string, loosenedCount: number, details?: unknown) {
    super(message, 409, details);
    this.name = 'FolderConfirmRequiredError';
    this.loosenedCount = loosenedCount;
  }
}

/** 要求の設定。 */
interface RequestOptions {
  /** HTTP メソッド。 */
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  /** `/api/folders` 以降のパス。 */
  path: string;
  /** JSON で送る本文。 */
  body?: unknown;
  /** 接続先 API のベース URL。 */
  baseUrl: string;
  /** 失敗の理由が得られないときの文言と、接続の失敗の文言に使う操作の名前。 */
  operation: string;
}

/** 確認が要る断り (409) の応答の本文の、読み取る範囲の形。 */
interface ConfirmRequiredBody {
  requiresConfirm?: boolean;
  loosenedCount?: number;
}

/**
 * API へ要求を送り、成功した応答の本文を返す。
 *
 * @param options - 要求の設定。
 * @returns 解析した応答の本文。
 * @throws {FolderConfirmRequiredError} 公開範囲が緩む操作に確認が要るとき。
 * @throws {ApiError} 失敗したとき。接続に失敗した場合のステータスは 0。
 */
function request<T>(options: RequestOptions): Promise<T> {
  const { method, path, body, baseUrl, operation } = options;
  return sendRequest<T>({
    url: `${baseUrl}/api/folders${path}`,
    method,
    body,
    operation,
    mapError: (error, response) => {
      const confirmBody = error.body as ConfirmRequiredBody | null | undefined;
      if (response.status === 409 && confirmBody?.requiresConfirm === true) {
        return new FolderConfirmRequiredError(
          error.message,
          confirmBody.loosenedCount ?? 0,
          error.details,
        );
      }
      return null;
    },
  });
}

/**
 * 自分が所有するフォルダを、すべて取得する。
 *
 * 1 人が持てるフォルダの数に上限があるため、ページを順に読んで 1 本につなぐ。
 * 移動先と親の選択肢を、階層の全体から作るために使う。
 *
 * @param baseUrl - 接続先 API のベース URL。
 * @returns 自分のフォルダの一覧 (新着順)。
 * @throws {ApiError} 未ログインや通信の失敗など。
 */
export async function fetchOwnedFolders(
  baseUrl: string = getApiBaseUrl(),
): Promise<FolderListItem[]> {
  const items: FolderListItem[] = [];
  for (let page = 1; page <= MAX_OWNED_FOLDER_PAGES; page += 1) {
    const result = await request<FolderListResponse>({
      method: 'GET',
      path: `?mine=true&page=${page}&limit=${OWNED_FOLDERS_PAGE_SIZE}`,
      baseUrl,
      operation: 'フォルダ一覧の取得',
    });
    items.push(...result.items);
    if (!result.hasNext) break;
  }
  return items;
}

/**
 * フォルダを作る。`parentId` を指定すると、自分が所有するフォルダの下に子フォルダを作る。
 *
 * @param input - 作成の要求。
 * @param baseUrl - 接続先 API のベース URL。
 * @returns 作ったフォルダ (管理用トークンを含む)。
 */
export function createFolder(
  input: FolderCreateRequest,
  baseUrl: string = getApiBaseUrl(),
): Promise<FolderCreateResponse> {
  return request<FolderCreateResponse>({
    method: 'POST',
    path: '',
    body: input,
    baseUrl,
    operation: 'フォルダの作成',
  });
}

/**
 * フォルダを更新する。指定した項目だけを更新する。
 *
 * @param slug - 対象のフォルダの slug (別名でもよい)。
 * @param input - 更新する項目。
 * @param baseUrl - 接続先 API のベース URL。
 * @returns 更新後のフォルダ。
 */
export function updateFolder(
  slug: string,
  input: FolderUpdateRequest,
  baseUrl: string = getApiBaseUrl(),
): Promise<FolderResponse> {
  return request<FolderResponse>({
    method: 'PUT',
    path: `/${encodeURIComponent(slug)}`,
    body: input,
    baseUrl,
    operation: 'フォルダの更新',
  });
}

/**
 * フォルダを、部分木ごと別の親の下 (または最上位) へ移す。
 *
 * @param slug - 対象のフォルダの slug。
 * @param input - 新しい親の ID (`null` で最上位) と、公開範囲が緩むか閲覧に要るパスコードが変わることの確認。
 * @param baseUrl - 接続先 API のベース URL。
 * @returns 移動後のフォルダ。
 * @throws {FolderConfirmRequiredError} 公開範囲が緩むか、閲覧に要るパスコードが変わり、確認が要るとき。
 */
export function moveFolder(
  slug: string,
  input: FolderMoveRequest,
  baseUrl: string = getApiBaseUrl(),
): Promise<FolderResponse> {
  return request<FolderResponse>({
    method: 'POST',
    path: `/${encodeURIComponent(slug)}/move`,
    body: { parentId: input.parentId, confirm: input.confirm ?? false },
    baseUrl,
    operation: 'フォルダの移動',
  });
}

/**
 * フォルダを削除する。文書や子フォルダが残っている間は削除できない。
 *
 * @param slug - 対象のフォルダの slug。
 * @param baseUrl - 接続先 API のベース URL。
 * @returns 削除の結果。
 */
export function deleteFolder(
  slug: string,
  baseUrl: string = getApiBaseUrl(),
): Promise<FolderDeleteResponse> {
  return request<FolderDeleteResponse>({
    method: 'DELETE',
    path: `/${encodeURIComponent(slug)}`,
    baseUrl,
    operation: 'フォルダの削除',
  });
}

/**
 * フォルダに別名を追加する。
 *
 * @param slug - 対象のフォルダの slug。
 * @param alias - 追加する別名。
 * @param baseUrl - 接続先 API のベース URL。
 * @returns 更新後のフォルダ。
 */
export function addFolderAlias(
  slug: string,
  alias: string,
  baseUrl: string = getApiBaseUrl(),
): Promise<FolderResponse> {
  return request<FolderResponse>({
    method: 'POST',
    path: `/${encodeURIComponent(slug)}/aliases`,
    body: { alias },
    baseUrl,
    operation: '別名の追加',
  });
}

/**
 * フォルダの別名を削除する。
 *
 * @param slug - 対象のフォルダの slug。
 * @param alias - 削除する別名。
 * @param baseUrl - 接続先 API のベース URL。
 * @returns 更新後のフォルダ。
 */
export function removeFolderAlias(
  slug: string,
  alias: string,
  baseUrl: string = getApiBaseUrl(),
): Promise<FolderResponse> {
  return request<FolderResponse>({
    method: 'DELETE',
    path: `/${encodeURIComponent(slug)}/aliases/${encodeURIComponent(alias)}`,
    baseUrl,
    operation: '別名の削除',
  });
}

/**
 * フォルダの文書すべてから、指定したタグを外す。取り消せない操作である。
 *
 * @param slug - 対象のフォルダの slug。
 * @param tag - 外すタグ。
 * @param baseUrl - 接続先 API のベース URL。
 * @returns タグを外した文書の件数と、対象にした範囲。
 */
export function removeFolderTag(
  slug: string,
  tag: string,
  baseUrl: string = getApiBaseUrl(),
): Promise<FolderTagRemoveResponse> {
  return request<FolderTagRemoveResponse>({
    method: 'POST',
    path: `/${encodeURIComponent(slug)}/tags/remove`,
    body: { tag },
    baseUrl,
    operation: 'タグの削除',
  });
}
