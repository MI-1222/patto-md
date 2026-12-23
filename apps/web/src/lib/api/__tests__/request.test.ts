import { describe, expect, it, vi } from 'vitest';
import { installFetchMock, jsonResponse } from '../../../test-utils/fetch';
import { ApiError } from '../errors';
import { readApiError, request } from '../request';

/** `fetch` を、指定した応答を返す (または例外を投げる) モックに差し替える。 */
function stubFetch(response: Response | unknown) {
  return installFetchMock(async () => {
    if (response instanceof Response) {
      return response;
    }
    throw response;
  });
}

describe('API の共通の要求処理(src/lib/api/request.ts)', () => {
  describe('readApiError', () => {
    it('error の message、details、code と、本文の全体を読み取り。', async () => {
      const response = jsonResponse(
        { error: { message: '理由', details: { a: 1 }, code: 'X' }, extra: 1 },
        400,
      );
      const parsed = await readApiError(response, '既定');
      expect(parsed).toEqual({
        message: '理由',
        details: { a: 1 },
        code: 'X',
        body: {
          error: { message: '理由', details: { a: 1 }, code: 'X' },
          extra: 1,
        },
      });
    });

    it('message が無い場合は、既定の文言を返却。', async () => {
      const response = jsonResponse({ error: {} }, 400);
      expect((await readApiError(response, '既定')).message).toBe('既定');
    });

    it('message が空文字の場合は、既定の文言を返却。', async () => {
      const response = jsonResponse({ error: { message: '' } }, 400);
      expect((await readApiError(response, '既定')).message).toBe('既定');
    });

    it('code が文字列でない場合は、読み取らない。', async () => {
      const response = jsonResponse({ error: { code: 1 } }, 400);
      expect((await readApiError(response, '既定')).code).toBeUndefined();
    });

    it('本文が JSON でない場合は、既定の文言だけを返却。', async () => {
      const response = new Response('<html>', { status: 502 });
      expect(await readApiError(response, '既定')).toEqual({
        message: '既定',
      });
    });

    it('本文が null の場合は、既定の文言を返却。', async () => {
      const response = jsonResponse(null, 500);
      expect((await readApiError(response, '既定')).message).toBe('既定');
    });
  });

  describe('request', () => {
    it('成功した応答の本文を返却。', async () => {
      stubFetch(jsonResponse({ ok: true }));
      await expect(
        request({
          url: 'https://api.test/x',
          method: 'GET',
          operation: '取得',
        }),
      ).resolves.toEqual({ ok: true });
    });

    it('本文なしの場合は、Cookie だけを含め、ヘッダーと本文を付けずに送信。', async () => {
      const fetchMock = stubFetch(jsonResponse({}));
      await request({
        url: 'https://api.test/x',
        method: 'GET',
        operation: '取得',
      });
      expect(fetchMock).toHaveBeenCalledWith('https://api.test/x', {
        method: 'GET',
        credentials: 'include',
      });
    });

    it('本文ありの場合は、JSON にして Content-Type を付け、追加のヘッダーと cache も送信。', async () => {
      const fetchMock = stubFetch(jsonResponse({}));
      await request({
        url: 'https://api.test/x',
        method: 'POST',
        headers: { Authorization: 'Bearer t' },
        body: { a: 1 },
        cache: 'no-store',
        operation: '登録',
      });
      expect(fetchMock).toHaveBeenCalledWith('https://api.test/x', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer t',
          'Content-Type': 'application/json',
        },
        body: '{"a":1}',
        credentials: 'include',
        cache: 'no-store',
      });
    });

    it('ヘッダーだけを渡し、本文を渡さない場合は、Content-Type を付けずに送信。', async () => {
      const fetchMock = stubFetch(jsonResponse({}));
      await request({
        url: 'https://api.test/x',
        method: 'POST',
        headers: { Authorization: 'Bearer t' },
        operation: '登録',
      });
      expect(fetchMock).toHaveBeenCalledWith('https://api.test/x', {
        method: 'POST',
        headers: { Authorization: 'Bearer t' },
        credentials: 'include',
      });
    });

    it('本文が null の場合も、JSON として送信。', async () => {
      const fetchMock = stubFetch(jsonResponse({}));
      await request({
        url: 'https://api.test/x',
        method: 'POST',
        body: null,
        operation: '登録',
      });
      expect(fetchMock).toHaveBeenCalledWith('https://api.test/x', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: 'null',
        credentials: 'include',
      });
    });

    it('接続に失敗した場合は、既定の文言とステータス 0 の ApiError を送出。', async () => {
      stubFetch(new TypeError('network down'));
      const error = await request({
        url: 'https://api.test/x',
        method: 'GET',
        operation: '取得',
      }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).status).toBe(0);
      expect((error as ApiError).message).toBe(
        '取得APIへの接続に失敗しました: network down',
      );
    });

    it('Error 以外が投げられた場合は、文字列にして文言へ含める。', async () => {
      stubFetch('boom');
      const error = await request({
        url: 'https://api.test/x',
        method: 'GET',
        operation: '取得',
      }).catch((e: unknown) => e);
      expect((error as ApiError).message).toBe(
        '取得APIへの接続に失敗しました: boom',
      );
    });

    it('接続の失敗の文言は、呼び出し側が差し替え可能。', async () => {
      stubFetch(new TypeError('network down'));
      const error = await request({
        url: 'https://api.test/x',
        method: 'GET',
        operation: '取得',
        connectionFailureMessage: (detail) => `接続できません: ${detail}`,
      }).catch((e: unknown) => e);
      expect((error as ApiError).message).toBe('接続できません: network down');
    });

    it('失敗の応答では、API の理由、details、Retry-After を持つ ApiError を送出。', async () => {
      stubFetch(
        jsonResponse(
          { error: { message: '回数の上限です。', details: { k: 1 } } },
          429,
          { 'Retry-After': '12' },
        ),
      );
      const error = await request({
        url: 'https://api.test/x',
        method: 'POST',
        operation: '登録',
      }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({
        message: '回数の上限です。',
        status: 429,
        details: { k: 1 },
        retryAfterSeconds: 12,
      });
    });

    it.each([
      ['数値でない値', 'abc'],
      ['日時の形式', 'Wed, 21 Oct 2026 07:28:00 GMT'],
    ])(
      'Retry-After が%sの場合は、retryAfterSeconds を持たない。',
      async (_name, value) => {
        stubFetch(jsonResponse({ error: {} }, 429, { 'Retry-After': value }));
        const error = await request({
          url: 'https://api.test/x',
          method: 'POST',
          operation: '登録',
        }).catch((e: unknown) => e);
        expect((error as ApiError).retryAfterSeconds).toBeUndefined();
      },
    );

    it('Retry-After が無い場合は、retryAfterSeconds を持たない。', async () => {
      stubFetch(jsonResponse({ error: {} }, 429));
      const error = await request({
        url: 'https://api.test/x',
        method: 'POST',
        operation: '登録',
      }).catch((e: unknown) => e);
      expect((error as ApiError).retryAfterSeconds).toBeUndefined();
    });

    it('失敗の応答の本文を解釈できない場合は、操作名から作る文言を使用。', async () => {
      stubFetch(new Response('oops', { status: 500 }));
      const error = await request({
        url: 'https://api.test/x',
        method: 'POST',
        operation: '登録',
      }).catch((e: unknown) => e);
      expect(error).toMatchObject({
        message: '登録に失敗しました。',
        status: 500,
      });
    });

    it('mapError が ApiError を返した場合は、それを送出。', async () => {
      stubFetch(jsonResponse({ error: { code: 'C' } }, 403));
      const error = await request({
        url: 'https://api.test/x',
        method: 'POST',
        operation: '登録',
        mapError: (parsed, response) =>
          new ApiError('独自', response.status, { code: parsed.code }),
      }).catch((e: unknown) => e);
      expect(error).toMatchObject({
        message: '独自',
        status: 403,
        details: { code: 'C' },
      });
    });

    it('mapError へ、読み取った内容と応答を渡す。', async () => {
      stubFetch(
        jsonResponse(
          { error: { message: '理由' }, requiresConfirm: true },
          409,
        ),
      );
      const mapError = vi.fn(() => null);
      await request({
        url: 'https://api.test/x',
        method: 'POST',
        operation: '登録',
        mapError,
      }).catch(() => undefined);
      expect(mapError).toHaveBeenCalledTimes(1);
      const [parsed, response] = mapError.mock.calls[0] as unknown as [
        { message: string; body: unknown },
        Response,
      ];
      expect(parsed.message).toBe('理由');
      expect(parsed.body).toEqual({
        error: { message: '理由' },
        requiresConfirm: true,
      });
      expect(response.status).toBe(409);
    });

    it('mapError が null を返した場合は、既定の ApiError を送出。', async () => {
      stubFetch(jsonResponse({ error: { message: '理由' } }, 400));
      const error = await request({
        url: 'https://api.test/x',
        method: 'POST',
        operation: '登録',
        mapError: () => null,
      }).catch((e: unknown) => e);
      expect(error).toMatchObject({ message: '理由', status: 400 });
    });

    it('成功した応答の本文を解釈できない場合は、応答のステータスの ApiError を送出。', async () => {
      stubFetch(new Response('not json', { status: 200 }));
      const error = await request({
        url: 'https://api.test/x',
        method: 'GET',
        operation: '取得',
      }).catch((e: unknown) => e);
      expect(error).toMatchObject({
        message: '取得の応答を解釈できませんでした。',
        status: 200,
      });
    });
  });
});
