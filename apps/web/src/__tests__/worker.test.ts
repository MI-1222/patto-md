import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SSRManifest } from 'astro';

const astroFetchMock = vi.fn();
vi.mock('@astrojs/cloudflare/entrypoints/server.js', () => ({
  createExports: () => ({ default: { fetch: astroFetchMock } }),
}));

const handleViewerShellMock = vi.fn();
vi.mock('../lib/viewer/shellHandler', () => ({
  handleViewerShell: (...args: unknown[]) => handleViewerShellMock(...args),
}));

import { createExports } from '../worker';

describe('Worker の入口', () => {
  const entry = createExports({} as SSRManifest).default;
  const request = new Request('https://example.com/p/doc123456789');
  const env = { VIEWER_SHELL: '1' };
  const context = { waitUntil: vi.fn() };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('殻が応答を返した場合は、その応答を返し、Astro を呼ばない。', async () => {
    const shell = new Response('殻');
    handleViewerShellMock.mockResolvedValue(shell);

    const response = await entry.fetch(
      request as never,
      env as never,
      context as never,
    );

    expect(response).toBe(shell);
    expect(astroFetchMock).not.toHaveBeenCalled();
  });

  it('殻が扱わない場合は、同じ引数で Astro の既定の処理へ渡す。', async () => {
    const rendered = new Response('描画');
    handleViewerShellMock.mockResolvedValue(null);
    astroFetchMock.mockResolvedValue(rendered);

    const response = await entry.fetch(
      request as never,
      env as never,
      context as never,
    );

    expect(response).toBe(rendered);
    expect(astroFetchMock).toHaveBeenCalledWith(request, env, context);
  });
});
