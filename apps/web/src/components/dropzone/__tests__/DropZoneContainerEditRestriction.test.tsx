// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  fetchCurrentUser,
  fetchFolder,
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
  fetchFolder: vi.fn(),
  fetchSiteConfig: vi.fn(async () => ({
    allowAnonymousUpload: true,
    editProtectedFolders: ['team', 'notes'],
  })),
}));

vi.mock('../../../lib/api/folderAdmin', () => ({
  fetchOwnedFolders: vi.fn(async () => []),
}));

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('DropZoneContainer 公開を指定のフォルダに限るサイトの案内', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    vi.mocked(fetchCurrentUser).mockResolvedValue(null);
    vi.mocked(fetchSiteConfig).mockResolvedValue({
      allowAnonymousUpload: true,
      editProtectedFolders: ['team', 'notes'],
    });
    vi.mocked(fetchFolder).mockReset();
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:x');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    window.history.replaceState({}, '', '/');
    vi.restoreAllMocks();
  });

  /** Markdown を 1 つ選ぶ。 */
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

  it('指定のフォルダを、投稿先を引き継ぐリンクとともに案内。', async () => {
    await renderContainer();

    await vi.waitFor(() => {
      expect(container.textContent).toContain(
        '次のフォルダ (子孫のフォルダを含む) の中にだけ、公開と編集ができます。',
      );
    });
    const hrefs = Array.from(container.querySelectorAll('a')).map((a) =>
      a.getAttribute('href'),
    );
    expect(hrefs).toContain('/?folder=team');
    expect(hrefs).toContain('/?folder=notes');
  });

  it('投稿先のフォルダを選ぶまで、公開のボタンを押せず、理由を示す。', async () => {
    await renderContainer();
    await vi.waitFor(() => {
      expect(container.textContent).toContain('公開と編集ができます');
    });
    await selectMarkdown();

    await vi.waitFor(() => {
      expect(container.textContent).toContain(
        '投稿先のフォルダを選んでください。',
      );
    });
    expect(findPublishButton()?.disabled).toBe(true);
  });

  it('投稿先のフォルダを引き継いだ場合は、公開のボタンを押せる。', async () => {
    window.history.replaceState({}, '', '/?folder=team');
    vi.mocked(fetchFolder).mockResolvedValue({
      data: {
        id: 'team-id',
        slug: 'team',
        title: 'チーム',
        acceptSubmissions: true,
        isProtected: false,
      },
      cacheControl: null,
    } as Awaited<ReturnType<typeof fetchFolder>>);
    await renderContainer();
    await selectMarkdown();

    await vi.waitFor(() => {
      expect(findPublishButton()?.disabled).toBe(false);
    });
    expect(container.textContent).not.toContain(
      '投稿先のフォルダを選んでください。',
    );
  });

  it('制限していないサイトでは、案内を出さず、フォルダなしで公開できる。', async () => {
    vi.mocked(fetchSiteConfig).mockResolvedValue({
      allowAnonymousUpload: true,
      editProtectedFolders: null,
    });
    await renderContainer();
    await selectMarkdown();

    await vi.waitFor(() => {
      expect(findPublishButton()?.disabled).toBe(false);
    });
    expect(container.textContent).not.toContain('公開と編集ができます');
  });
});
