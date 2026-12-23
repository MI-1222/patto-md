/**
 * `FolderPageContainer` のテストで使う、API のベース URL と応答のデータの組み立て。
 */

import type { FolderDetailResponse } from '@patto-md/shared';

/** テスト用の API のベース URL。 */
export const API = 'https://api.example.test';

/** テスト用の子フォルダ。 */
export function child(id: string, parentId: string) {
  return {
    id,
    slug: id,
    title: `子 ${id}`,
    description: null,
    parentId,
    depth: 1,
    visibility: 'public',
    effectiveVisibility: 'public',
    acceptSubmissions: false,
    documentCount: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    childCount: 0,
  };
}

/** テスト用のフォルダの詳細。 */
export function detailOf(
  id: string,
  children: ReturnType<typeof child>[] = [],
): FolderDetailResponse {
  return {
    id,
    slug: id,
    title: `フォルダ ${id}`,
    description: null,
    parentId: null,
    depth: 0,
    visibility: 'public',
    effectiveVisibility: 'public',
    isProtected: false,
    acceptSubmissions: true,
    documentCount: 1,
    ancestors: [{ id: 'up', slug: 'up', title: '上位' }],
    children,
  } as unknown as FolderDetailResponse;
}

/** 文書の一覧の応答を作る。 */
export function documents(ids: string[]) {
  return {
    items: ids.map((id) => ({
      id,
      title: `文書 ${id}`,
      description: null,
      expiresAt: null,
      createdAt: '2026-12-01T00:00:00.000Z',
      attachmentCount: 0,
    })),
    page: 1,
    limit: 10,
    hasNext: false,
  };
}
