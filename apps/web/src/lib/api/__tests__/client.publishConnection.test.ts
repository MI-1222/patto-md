import { afterEach, describe, expect, it, vi } from 'vitest';
import { commitDocument, requestUploadSign, uploadToR2 } from '../client';

describe('公開の通信の失敗の文言', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** 確定の結果を受け取れない場合の文言。 */
  const commitUnknown =
    '公開の結果を受け取れませんでした。公開が完了している可能性があり、もう一度公開すると同じ文書が 2 件になることがあります。ログイン中の公開は、マイ文書で確認できます。';
  const sign = () => requestUploadSign([], 'https://api.example.com');
  const commit = () =>
    commitDocument(
      {} as Parameters<typeof commitDocument>[0],
      'https://api.example.com',
    );

  it.each([
    [
      '署名',
      sign,
      '署名APIへの接続に失敗しました。通信の状態を確認して、もう一度お試しください。',
    ],
    [
      '転送',
      () =>
        uploadToR2('https://r2.example.com/put', new Blob(['x']), 'text/plain'),
      'ストレージへの転送に失敗しました。通信の状態を確認して、もう一度お試しください。',
    ],
    ['確定', commit, commitUnknown],
  ])('%sの接続の失敗は、例外の文言を含めない。', async (_, call, message) => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new TypeError('Failed to fetch')),
    );
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(call()).rejects.toMatchObject({ status: 0, message });
    expect(warn).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(TypeError),
    );
  });

  it.each([
    [
      '署名',
      sign,
      '署名APIの応答を読み取れませんでした。もう一度お試しください。',
    ],
    ['確定', commit, commitUnknown],
  ])(
    '%sの成功の応答を読み取れない場合は、例外の文言を含めない。',
    async (_, call, message) => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(new Response('<html>', { status: 200 })),
      );
      vi.spyOn(console, 'warn').mockImplementation(() => {});

      await expect(call()).rejects.toMatchObject({ status: 200, message });
    },
  );
});
