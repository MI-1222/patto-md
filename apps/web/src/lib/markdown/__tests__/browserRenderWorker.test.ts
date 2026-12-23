import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserRenderResponse } from '../browserRenderMessages';

/** Web Worker のグローバルの代わりに、`self` へ差し込む入れ物。 */
interface FakeScope {
  onmessage: ((event: { data: unknown }) => void) | null;
  postMessage: ReturnType<typeof vi.fn>;
}

describe('Markdown の描画の Web Worker (`browserRenderWorker`)', () => {
  let scope: FakeScope;

  beforeEach(async () => {
    scope = { onmessage: null, postMessage: vi.fn() };
    vi.stubGlobal('self', scope);
    vi.resetModules();
    await import('../browserRenderWorker');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.doUnmock('../renderer');
  });

  /** 依頼を送り、返した結果を取り出す。 */
  const request = async (
    markdown: string,
    assetBaseUrl?: string,
  ): Promise<BrowserRenderResponse> => {
    scope.onmessage?.({ data: { markdown, assetBaseUrl } });
    await vi.waitFor(() => {
      expect(scope.postMessage).toHaveBeenCalledTimes(1);
    });
    return scope.postMessage.mock.calls[0][0] as BrowserRenderResponse;
  };

  it('依頼を受けて、サニタイズ済みの HTML を返すことに成功。', async () => {
    const response = await request('# 題\n\n<script>alert(1)</script>');

    expect(response.ok).toBe(true);
    if (response.ok) {
      expect(response.html).toContain('<h1');
      expect(response.html).not.toContain('<script');
    }
  });

  it('サニタイズでしか除けない `javascript:` のリンクを、除くことに成功。', async () => {
    const response = await request('[罠](javascript:alert(1))');

    expect(response.ok).toBe(true);
    if (response.ok) {
      expect(response.html).toContain('罠');
      expect(response.html).not.toContain('javascript:');
    }
  });

  it('画像のパスを、指定した API のベース URL へ置き換えることに成功。', async () => {
    const response = await request(
      '![図](/api/assets/exp-7d/a.png)',
      'https://api.example.test',
    );

    expect(response.ok).toBe(true);
    if (response.ok) {
      expect(response.html).toContain(
        'https://api.example.test/api/assets/exp-7d/a.png',
      );
    }
  });

  it('依頼のタイトルと一致する先頭の H1 に、印を付けることに成功。', async () => {
    scope.onmessage?.({ data: { markdown: '# 題', documentTitle: '題' } });
    await vi.waitFor(() => {
      expect(scope.postMessage).toHaveBeenCalledTimes(1);
    });

    const response = scope.postMessage.mock
      .calls[0][0] as BrowserRenderResponse;
    expect(response.ok && response.html).toContain('data-title-heading');
  });

  it('描画が例外になった場合は、失敗の内容を返すことに成功。', async () => {
    vi.resetModules();
    vi.doMock('../renderer', () => ({
      renderMarkdown: () =>
        Promise.reject(new RangeError('Maximum call stack size exceeded')),
    }));
    scope = { onmessage: null, postMessage: vi.fn() };
    vi.stubGlobal('self', scope);
    await import('../browserRenderWorker');

    const response = await request('> '.repeat(10));

    expect(response).toEqual({
      ok: false,
      message: 'Maximum call stack size exceeded',
    });
  });
});
