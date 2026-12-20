// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  ApiError,
  fetchCurrentUser,
  fetchSiteConfig,
} from '../../../lib/api/client';
import { ANONYMOUS_UPLOAD_WARNING_TEXT } from '../notices/AnonymousUploadWarning';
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
    allowAnonymousUpload: true,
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

describe('DropZoneContainer 悪質な文書の削除についての注意書き', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    vi.mocked(fetchCurrentUser).mockResolvedValue(null);
    vi.mocked(fetchSiteConfig).mockResolvedValue({
      allowAnonymousUpload: true,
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

  /** 注意書きの要素を返す。 */
  const findWarnings = () =>
    Array.from(container.querySelectorAll('p')).filter(
      (element) => element.textContent === ANONYMOUS_UPLOAD_WARNING_TEXT,
    );

  const renderContainer = async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
  };

  it('一般のアップロードを許可している場合、ファイルを選ぶ前のドロップゾーンの近くに、赤い小さな文字で表示。', async () => {
    await renderContainer();

    await vi.waitFor(() => {
      expect(findWarnings()).toHaveLength(1);
    });
    const [warning] = findWarnings();
    expect(warning.className).toContain('text-red-400');
    expect(warning.className).toContain('text-xs');
  });

  it('一般のアップロードを許可している場合、ファイルを選んだ後は、公開のボタンの近くに 1 つだけ表示。', async () => {
    await renderContainer();
    await vi.waitFor(() => {
      expect(findWarnings()).toHaveLength(1);
    });
    await selectMarkdown();

    await vi.waitFor(() => {
      expect(container.textContent).toContain('Web公開する');
    });
    const warnings = findWarnings();
    expect(warnings).toHaveLength(1);
    const publishRow = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button'),
    ).find((button) =>
      button.textContent?.includes('Web公開する'),
    )?.parentElement;
    expect(publishRow?.parentElement?.contains(warnings[0])).toBe(true);
  });

  it('ログイン済みの利用者にも表示。', async () => {
    vi.mocked(fetchCurrentUser).mockResolvedValue({
      provider: 'github',
      providerUserId: '1',
      username: 'octocat',
      avatarUrl: null,
    });
    await renderContainer();

    await vi.waitFor(() => {
      expect(findWarnings()).toHaveLength(1);
    });
  });

  it('匿名の公開を禁止している場合は、表示しない。', async () => {
    vi.mocked(fetchSiteConfig).mockResolvedValue({
      allowAnonymousUpload: false,
      editProtectedFolders: null,
    });
    await renderContainer();
    await selectMarkdown();

    await vi.waitFor(() => {
      expect(container.textContent).toContain('doc.md');
    });
    expect(findWarnings()).toHaveLength(0);
  });

  it('設定を取得できない場合は、表示しない。', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(fetchSiteConfig).mockRejectedValue(
      new ApiError('サイト設定の取得に失敗しました。', 500),
    );
    await renderContainer();

    await vi.waitFor(() => {
      expect(console.warn).toHaveBeenCalled();
    });
    expect(findWarnings()).toHaveLength(0);
  });
});
