// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { fetchCurrentUser, fetchFolder } from '../../../lib/api/client';
import { createFolder } from '../../../lib/api/folderAdmin';
import { DropZoneContainer } from '../DropZoneContainer';

const publishSpy = vi.fn(async () => {});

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
  fetchFolder: vi.fn(),
}));

vi.mock('../../../lib/api/folderAdmin', () => ({
  fetchOwnedFolders: vi.fn(async () => []),
  createFolder: vi.fn(),
}));

// 公開の処理だけを差し替え、引数を確かめる。
vi.mock('../useDocumentPublish', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('../useDocumentPublish')>();
  return {
    ...original,
    useDocumentPublish: () => ({
      ...original.useDocumentPublish(),
      publish: publishSpy,
    }),
  };
});

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('DropZoneContainer 公開の処理への投稿先の受け渡し', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    publishSpy.mockClear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    vi.mocked(fetchCurrentUser).mockResolvedValue(null);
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
  async function selectMarkdown() {
    const input = container.querySelector<HTMLInputElement>(
      'input[aria-label="Markdownまたは添付ファイルを選択"]',
    );
    const file = new File(['# 題名\n\n本文。\n'], 'doc.md', {
      type: 'text/markdown',
    });
    Object.defineProperty(file, 'webkitRelativePath', { value: 'doc.md' });
    Object.defineProperty(input!, 'files', {
      configurable: true,
      value: [file],
    });
    await act(async () => {
      input!.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }

  /** 公開のボタンを返す。押せるようになるまで待つ。 */
  async function findPublishButton() {
    await vi.waitFor(() => {
      const button = Array.from(container.querySelectorAll('button')).find(
        (candidate) => candidate.textContent?.includes('Web公開する'),
      );
      expect(button).toBeDefined();
      expect(button!.disabled).toBe(false);
    });
    return Array.from(container.querySelectorAll('button')).find((candidate) =>
      candidate.textContent?.includes('Web公開する'),
    )!;
  }

  /** タグの入力欄に文字列を入れる。 */
  async function typeTags(value: string) {
    const input = container.querySelector<HTMLInputElement>(
      '#destination-tags-input',
    );
    expect(input).not.toBeNull();
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!;
    await act(async () => {
      setter.call(input, value);
      input!.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  it('引き継いだフォルダと、入力したタグを、公開の処理に渡す。', async () => {
    window.history.replaceState({}, '', '/?folder=team-notes');
    vi.mocked(fetchFolder).mockResolvedValue({
      data: {
        id: 'team-id',
        slug: 'team-notes',
        title: 'チームのメモ',
        acceptSubmissions: true,
        isProtected: false,
      },
      cacheControl: null,
    } as Awaited<ReturnType<typeof fetchFolder>>);
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    await selectMarkdown();
    await typeTags('設計 運用');

    const button = await findPublishButton();
    await act(async () => {
      button.click();
    });

    expect(publishSpy).toHaveBeenCalledTimes(1);
    expect(publishSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        folderId: 'team-id',
        ogpImageAllowed: true,
        tags: ['設計', '運用'],
      }),
    );
  });

  it('保護のフォルダを投稿先にした場合は、OGP 画像を付けないよう公開の処理に渡す。', async () => {
    window.history.replaceState({}, '', '/?folder=team-notes');
    vi.mocked(fetchFolder).mockResolvedValue({
      data: {
        id: 'team-id',
        slug: 'team-notes',
        title: 'チームのメモ',
        acceptSubmissions: true,
        isProtected: true,
      },
      cacheControl: null,
    } as Awaited<ReturnType<typeof fetchFolder>>);
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    await selectMarkdown();

    const button = await findPublishButton();
    await act(async () => {
      button.click();
    });

    expect(publishSpy).toHaveBeenCalledWith(
      expect.objectContaining({ folderId: 'team-id', ogpImageAllowed: false }),
    );
  });

  it('「新しいフォルダ」で作ったフォルダを、選んだファイルを保ったまま投稿先に選び、公開の処理に渡す。', async () => {
    vi.mocked(fetchCurrentUser).mockResolvedValue({
      provider: 'github',
      providerUserId: '1',
      username: 'tester',
      avatarUrl: null,
    });
    vi.mocked(createFolder).mockResolvedValue({
      id: 'new-id',
      slug: 'new-folder',
      title: '新しいフォルダ',
      description: null,
      parentId: null,
      depth: 0,
      visibility: 'public',
      effectiveVisibility: 'public',
      isProtected: false,
      acceptSubmissions: false,
      tagLimit: null,
      ownerUserId: '1',
      ownerProvider: 'github',
      aliases: [],
      createdAt: '2026-12-15T00:00:00.000Z',
      updatedAt: '2026-12-15T00:00:00.000Z',
      url: '/f/new-folder',
      editToken: 'x'.repeat(43),
    });
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    await selectMarkdown();

    const openButton = Array.from(container.querySelectorAll('button')).find(
      (candidate) => candidate.textContent === '＋ 新しいフォルダ',
    );
    expect(openButton).toBeDefined();
    await act(async () => {
      openButton!.click();
    });

    // モーダルは遅延読み込みのため、読み込みが終わるまで待つ。
    await vi.waitFor(
      async () => {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(
          container.querySelector('#folder-create-title-input'),
        ).not.toBeNull();
      },
      { timeout: 5000 },
    );
    const titleInput = container.querySelector<HTMLInputElement>(
      '#folder-create-title-input',
    );
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!;
    await act(async () => {
      setter.call(titleInput, '新しいフォルダ');
      titleInput!.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      container
        .querySelector<HTMLFormElement>('[role="dialog"] form')!
        .requestSubmit();
    });

    expect(createFolder).toHaveBeenCalledWith(
      expect.objectContaining({ title: '新しいフォルダ' }),
      expect.any(String),
    );
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(container.textContent).toContain('doc.md');
    expect(
      container.querySelector<HTMLSelectElement>('#destination-folder-select')
        ?.value,
    ).toBe('new-id');

    const button = await findPublishButton();
    await act(async () => {
      button.click();
    });
    expect(publishSpy).toHaveBeenCalledWith(
      expect.objectContaining({ folderId: 'new-id' }),
    );
  });

  it('投稿先を指定しないとき、フォルダは渡さず、タグは空にする。', async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    await selectMarkdown();

    const button = await findPublishButton();
    await act(async () => {
      button.click();
    });

    expect(publishSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        folderId: undefined,
        ogpImageAllowed: true,
        tags: [],
      }),
    );
  });

  it('タグの入力が誤りの間は、公開のボタンを押せない。', async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    await selectMarkdown();
    await findPublishButton();

    await typeTags('-古い');

    const button = Array.from(container.querySelectorAll('button')).find(
      (candidate) => candidate.textContent?.includes('Web公開する'),
    );
    expect(button?.disabled).toBe(true);
    expect(container.textContent).toContain('使えないタグがあります');
  });

  it.each([
    ['空のファイル', new File([], 'doc.md'), 'Markdownファイルが空です。'],
    [
      '読み込めないファイル',
      Object.defineProperty(new File(['x'], 'doc.md'), 'text', {
        value: () => Promise.reject(new Error('読み込みに失敗')),
      }),
      'Markdownファイルの読み込みか解析に失敗しました。',
    ],
  ])('%sは、理由を示して公開を受け付けない。', async (_, file, message) => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    const input = container.querySelector<HTMLInputElement>(
      'input[aria-label="Markdownまたは添付ファイルを選択"]',
    );
    Object.defineProperty(input!, 'files', {
      configurable: true,
      value: [file],
    });
    await act(async () => {
      input!.dispatchEvent(new Event('change', { bubbles: true }));
    });

    await vi.waitFor(() => {
      expect(container.textContent).toContain(message);
    });
    expect(container.textContent).toContain(
      'ファイルエラーを解消してください。',
    );
    const button = Array.from(container.querySelectorAll('button')).find(
      (candidate) => candidate.textContent?.includes('Web公開する'),
    );
    expect(button?.disabled).toBe(true);
  });

  it('説明文は、ファイルを選ぶ前だけ出し、選んだ後は内容の幅を広げる。', async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    const description = '数秒でパーマリンクを発行し、';
    const frame = container.firstElementChild!;
    expect(container.textContent).toContain(description);
    expect(frame.classList).toContain('max-w-160');

    await selectMarkdown();

    expect(container.textContent).not.toContain(description);
    expect(frame.classList).toContain('max-w-5xl');

    const reset = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.includes('選び直す'),
    );
    await act(async () => reset!.click());

    expect(container.textContent).toContain(description);
    expect(frame.classList).toContain('max-w-160');
  });
});
