import { describe, it, expect } from 'vitest';
import { ApiError } from '../client';
import { resolveDocumentFetchErrorStatus } from '../documentPage';

describe('文書のページの取得の失敗の扱い(src/lib/api/documentPage.ts)', () => {
  describe('resolveDocumentFetchErrorStatus', () => {
    it('API が 500 を返した場合は、404 ではなく 500 を返す。', () => {
      const error = new ApiError('ドキュメント本文が見つかりません。', 500);

      expect(resolveDocumentFetchErrorStatus(error)).toBe(500);
    });

    it('API が 404 を返した場合は、404 を返す。', () => {
      const error = new ApiError('ドキュメントが見つかりません。', 404);

      expect(resolveDocumentFetchErrorStatus(error)).toBe(404);
    });

    it('API への接続に失敗した場合 (status が 0) は、500 を返す。', () => {
      const error = new ApiError(
        'ドキュメント取得APIへの接続に失敗しました: fetch failed',
        0,
      );

      expect(resolveDocumentFetchErrorStatus(error)).toBe(500);
    });

    it.each([400, 401, 403, 410, 429, 502, 503])(
      'API が 404 以外の %i を返した場合は、500 を返す。',
      (status) => {
        const error = new ApiError(
          'ドキュメントの取得に失敗しました。',
          status,
        );

        expect(resolveDocumentFetchErrorStatus(error)).toBe(500);
      },
    );

    it('ApiError 以外の例外は、500 を返す。', () => {
      const error = new SyntaxError('Unexpected token < in JSON');

      expect(resolveDocumentFetchErrorStatus(error)).toBe(500);
    });

    it('status が 404 でも、ApiError でない値は 500 を返す。', () => {
      expect(resolveDocumentFetchErrorStatus({ status: 404 })).toBe(500);
      expect(resolveDocumentFetchErrorStatus(undefined)).toBe(500);
    });
  });
});
