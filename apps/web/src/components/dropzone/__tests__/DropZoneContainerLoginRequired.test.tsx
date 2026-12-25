// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  ApiError,
  fetchCurrentUser,
  fetchSiteConfig,
} from '../../../lib/api/client';
import { DropZoneContainer } from '../DropZoneContainer';

/** 検証済みのトークンを、描画の直後に渡す Turnstile の代役。 */
vi.mock('../../turnstile', async () => {
  const react = await import('react');
  return {
    TurnstileWidget: ({
      onSuccess,
    }: {
      onSuccess?: (token: string) => void;
    }) => {
      react.useEffect(() => {
        onSuccess?.('token');
      }, []);
      return null;
    },
  };
});

vi.mock('../../../lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/api/client')>()),
  fetchCurrentUser: vi.fn(async () => null),
  fetchSiteConfig: vi.fn(async () => ({
    allowAnonymousUpload: false,
    editProtectedFolders: null,
  })),
}));

vi.mock('../../../lib/api/folderAdmin', () => ({
  fetchOwnedFolders: vi.fn(async () => []),
}));

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('DropZoneContainer 匿名の公開を禁止するサイトの案内', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    vi.mocked(fetchCurrentUser).mockResolvedValue(null);
    vi.mocked(fetchSiteConfig).mockResolvedValue({
      allowAnonymousUpload: false,
      editProtectedFolders: null,
    });
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:x');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  /** 最初のドロップゾーンのファイル選択で、本文の Markdown を選ぶ。 */
  const selectMarkdown = async () => {
    const input = container.querySelector<HTMLInputElement>(
      'input[aria-label="Markdownまたは添付ファイルを選択"]',
    );
    Object.defineProperty(input!, 'files', {
      configurable: true,
      value: [new File(['# 題名\n'], 'doc.md', { type: 'text/markdown' })],
    });
    await act(async () => {
      input!.dispatchEvent(new Event('change', { bubbles: true }));
    });
  };

  /** 公開のボタンを返す。 */
  const findPublishButton = () =>
    Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
      (button) => button.textContent?.includes('Web公開する'),
    );

  const renderContainer = async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
  };

  it('禁止していて未ログインの場合、ログインの案内と 2 つのログインのリンクを表示。', async () => {
    await renderContainer();

    await vi.waitFor(() => {
      expect(container.textContent).toContain(
        'このサイトでは、ログインしないと文書を公開できません。',
      );
    });
    const hrefs = Array.from(container.querySelectorAll('a')).map((a) =>
      a.getAttribute('href'),
    );
    expect(hrefs.some((href) => href?.includes('/api/auth/github?'))).toBe(
      true,
    );
    expect(hrefs.some((href) => href?.includes('/api/auth/discord?'))).toBe(
      true,
    );
  });

  it('禁止していて未ログインの場合、ファイルを選んでも公開のボタンを押せない。', async () => {
    await renderContainer();
    await vi.waitFor(() => {
      expect(container.textContent).toContain('ログインしないと');
    });
    await selectMarkdown();

    await vi.waitFor(() => {
      expect(container.textContent).toContain(
        '公開するには、ログインしてください。',
      );
    });
    expect(findPublishButton()?.disabled).toBe(true);
  });

  it('禁止していてもログイン済みの場合、案内を出さず、公開の理由にも挙げない。', async () => {
    vi.mocked(fetchCurrentUser).mockResolvedValue({
      provider: 'github',
      providerUserId: '1',
      username: 'octocat',
      avatarUrl: null,
    });
    await renderContainer();
    await selectMarkdown();

    await vi.waitFor(() => {
      expect(container.textContent).toContain('doc.md');
    });
    expect(container.textContent).not.toContain('ログインしないと');
    expect(container.textContent).not.toContain(
      '公開するには、ログインしてください。',
    );
  });

  it('許可している場合、案内を出さない。', async () => {
    vi.mocked(fetchSiteConfig).mockResolvedValue({
      allowAnonymousUpload: true,
      editProtectedFolders: null,
    });
    await renderContainer();
    await selectMarkdown();

    await vi.waitFor(() => {
      expect(container.textContent).toContain('doc.md');
    });
    expect(container.textContent).not.toContain('ログインしないと');
  });

  it('設定を取得できない場合、案内を出さず、公開も止めない。', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(fetchSiteConfig).mockRejectedValue(
      new ApiError('サイト設定の取得に失敗しました。', 500),
    );
    await renderContainer();
    await selectMarkdown();

    await vi.waitFor(() => {
      expect(container.textContent).toContain('doc.md');
    });
    expect(container.textContent).not.toContain('ログインしないと');
    expect(container.textContent).not.toContain(
      '公開するには、ログインしてください。',
    );
  });

  it('ログインに失敗して戻った場合は、失敗の案内を出す。', async () => {
    window.history.replaceState(null, '', '/?auth_error=cancelled');
    await act(async () => {
      root.render(<DropZoneContainer />);
    });

    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'ログインは完了しませんでした。',
    );
    expect(window.location.search).toBe('');
  });
});
