/**
 * `DocumentEditContainer` のテストで使う、文書の ID とトークン、API の応答のデータとモック。
 */

import { vi } from 'vitest';
import { TOKEN_REJECTED_REASON, type DocumentResponse } from '@patto-md/shared';

/** テスト用のドキュメントID。 */
export const DOCUMENT_ID = 'AbCdEf123456';

/** テスト用の編集トークン。 */
export const EDIT_TOKEN = `pt_edt_${'a'.repeat(43)}`;

/** テスト用の共同編集トークン。 */
export const MODIFY_TOKEN = `pt_mod_${'c'.repeat(43)}`;

/** テスト用のAPIベースURL。 */
export const API_BASE_URL = 'http://localhost:8787';

/** 認可後に API が返す、保護文書の実体。 */
export const unlockedDocument: DocumentResponse = {
  id: DOCUMENT_ID,
  title: '保護された文書',
  content: '# 保護された本文\n\n![図](/api/assets/key-a)\n',
  visibility: 'protected',
  isProtected: false,
  status: 'published',
  ownerUserId: null,
  ownerProvider: null,
  expiresAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  attachments: [
    {
      id: 'att-1',
      fileName: 'figure.png',
      fileSize: 2048,
      mimeType: 'image/png',
      r2Key: 'key-a',
    },
  ],
};

/** SSR が未認可で受け取る、本文と添付を伏せた保護文書。 */
export const maskedDocument: DocumentResponse = {
  ...unlockedDocument,
  content: '',
  isProtected: true,
  attachments: [],
};

/**
 * `GET /api/documents/:id` の応答を返す `fetch` のモックを作る。
 * 受理するトークンが Bearer で付いた場合だけ実体を返し、それ以外は 401 で伏せた文書を返す。
 *
 * @param acceptedToken - 認可を通すトークン。
 */
export function createFetchMock(
  acceptedToken: string = EDIT_TOKEN,
): ReturnType<typeof vi.fn> {
  return vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    if (headers.Authorization === `Bearer ${acceptedToken}`) {
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => unlockedDocument,
      } as unknown as Response);
    }
    return Promise.resolve({
      ok: false,
      status: 401,
      headers: new Headers(),
      json: async () => ({
        error: { message: 'このドキュメントはパスコードで保護されています。' },
        document: maskedDocument,
      }),
    } as unknown as Response);
  });
}

/** 無効なトークンで更新した場合に、APIが返す認可エラーの文言。 */
export const FORBIDDEN_MESSAGE = '操作を行う権限がありません。';

/** トークンの無効による断りを示す、APIのエラーの詳細。 */
export const TOKEN_REJECTED_DETAILS = { reason: TOKEN_REJECTED_REASON };

/** 保護されていない文書の初期データ。 */
export const publicDocument: DocumentResponse = {
  ...unlockedDocument,
  visibility: 'public',
  content: '公開の本文',
};
