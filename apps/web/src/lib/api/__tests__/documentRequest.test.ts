import { describe, expect, it } from 'vitest';
import { installFetchMock, jsonResponse } from '../../../test-utils/fetch';
import { sendDocumentRequest } from '../documentRequest';

describe('文書単位の API への要求(src/lib/api/documentRequest.ts)', () => {
  it('文書の ID をエンコードし、サフィックスを続けた URL へ送信。', async () => {
    const fetchMock = installFetchMock(async () => jsonResponse({ ok: true }));

    const result = await sendDocumentRequest({
      method: 'GET',
      documentId: 'a/b c',
      suffix: '/revisions',
      token: null,
      baseUrl: 'https://api.test',
      operation: '履歴の取得',
    });

    expect(result).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.test/api/documents/a%2Fb%20c/revisions',
      { method: 'GET', credentials: 'include' },
    );
  });

  it('トークンがある場合は Bearer の Authorization を付けて送信。', async () => {
    const fetchMock = installFetchMock(async () => jsonResponse({}));

    await sendDocumentRequest({
      method: 'PATCH',
      documentId: 'doc123456789',
      body: { enabled: true },
      token: 'pt_edt_x',
      baseUrl: 'https://api.test',
      operation: '設定の変更',
    });

    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.test/api/documents/doc123456789',
      {
        method: 'PATCH',
        headers: {
          Authorization: 'Bearer pt_edt_x',
          'Content-Type': 'application/json',
        },
        body: '{"enabled":true}',
        credentials: 'include',
      },
    );
  });

  it('トークンが空文字の場合は、Authorization を付けずに送信。', async () => {
    const fetchMock = installFetchMock(async () => jsonResponse({}));

    await sendDocumentRequest({
      method: 'DELETE',
      documentId: 'doc123456789',
      token: '',
      baseUrl: 'https://api.test',
      operation: '削除',
    });

    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.test/api/documents/doc123456789',
      { method: 'DELETE', credentials: 'include' },
    );
  });
});
