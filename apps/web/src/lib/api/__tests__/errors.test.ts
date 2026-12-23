import { describe, expect, it } from 'vitest';
import {
  ApiError,
  getErrorMessage,
  isTokenRejectedError,
  isUnauthorizedError,
} from '../errors';
import { TOKEN_REJECTED_REASON } from '@patto-md/shared';

describe('API 通信のエラー(src/lib/api/errors.ts)', () => {
  describe('getErrorMessage', () => {
    it('Error のメッセージを返却。', () => {
      expect(getErrorMessage(new Error('理由'), '既定')).toBe('理由');
    });

    it('Error を継承した ApiError のメッセージを返却。', () => {
      expect(getErrorMessage(new ApiError('API の理由', 400), '既定')).toBe(
        'API の理由',
      );
    });

    it('メッセージが空の Error の場合は、既定の文言を返却。', () => {
      expect(getErrorMessage(new Error(''), '既定')).toBe('既定');
    });

    it('既定の文言が空文字の場合は、メッセージが空の Error から空文字を返却。', () => {
      expect(getErrorMessage(new Error(''), '')).toBe('');
    });

    it('空白のみのメッセージは、そのまま返却。', () => {
      expect(getErrorMessage(new Error(' '), '既定')).toBe(' ');
    });

    it.each([
      ['文字列', '理由'],
      ['null', null],
      ['undefined', undefined],
      ['message を持つ通常のオブジェクト', { message: '理由' }],
    ])('Error でない値(%s)の場合は、既定の文言を返却。', (_name, value) => {
      expect(getErrorMessage(value, '既定')).toBe('既定');
    });
  });

  describe('isUnauthorizedError', () => {
    it('状態コードが 401 の ApiError は、`true` を返却。', () => {
      expect(isUnauthorizedError(new ApiError('未認証', 401))).toBe(true);
    });

    it('状態コードが 401 以外の ApiError は、`false` を返却。', () => {
      expect(isUnauthorizedError(new ApiError('権限なし', 403))).toBe(false);
    });

    it('メッセージに 401 を含むだけの ApiError は、`false` を返却。', () => {
      expect(isUnauthorizedError(new ApiError('項目 401 が不正', 400))).toBe(
        false,
      );
    });

    it('メッセージに 401 を含むだけの Error は、`false` を返却。', () => {
      expect(isUnauthorizedError(new Error('HTTP 401'))).toBe(false);
    });

    it('状態を持つだけの通常のオブジェクトは、`false` を返却。', () => {
      expect(isUnauthorizedError({ status: 401 })).toBe(false);
    });
  });

  describe('isTokenRejectedError', () => {
    it.each([401, 403])(
      '理由がトークンの無効の ApiError(%d)は、`true` を返却。',
      (status) => {
        expect(
          isTokenRejectedError(
            new ApiError('理由', status, { reason: TOKEN_REJECTED_REASON }),
          ),
        ).toBe(true);
      },
    );

    it('別の理由の ApiError は、`false` を返却。', () => {
      expect(
        isTokenRejectedError(new ApiError('競合', 409, { reason: 'other' })),
      ).toBe(false);
    });

    it('理由の無い ApiError は、文言が同じでも `false` を返却。', () => {
      expect(
        isTokenRejectedError(new ApiError('操作を行う権限がありません。', 403)),
      ).toBe(false);
    });

    it('ApiError でない値は、`false` を返却。', () => {
      expect(
        isTokenRejectedError({ details: { reason: TOKEN_REJECTED_REASON } }),
      ).toBe(false);
      expect(isTokenRejectedError(null)).toBe(false);
    });
  });
});
