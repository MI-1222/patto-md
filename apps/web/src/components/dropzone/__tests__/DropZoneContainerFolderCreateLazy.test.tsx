// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { fetchCurrentUser } from '../../../lib/api/client';
import { DropZoneContainer } from '../DropZoneContainer';

// フォルダの作成のモーダルの読み込みを終わらせず、読み込み中の表示を確かめる。
vi.mock(
  '../../folders/manage/FolderCreateModal',
  () => new Promise<never>(() => {}),
);

vi.mock('../../turnstile', () => ({ TurnstileWidget: () => null }));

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

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('DropZoneContainer のフォルダの作成のモーダルの遅延読み込み', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    vi.mocked(fetchCurrentUser).mockResolvedValue({
      provider: 'github',
      providerUserId: '1',
      username: 'tester',
      avatarUrl: null,
    });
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

  it('読み込みが終わるまでは、読み込み中を role="status" で示し、ダイアログは出さないことに成功。', async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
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
    const openButton = Array.from(container.querySelectorAll('button')).find(
      (candidate) => candidate.textContent === '＋ 新しいフォルダ',
    );
    expect(openButton).toBeDefined();

    await act(async () => {
      openButton!.click();
    });

    const loading = Array.from(
      container.querySelectorAll('[role="status"]'),
    ).find((el) => el.textContent === 'フォルダの作成画面を読み込んでいます。');
    expect(loading).toBeDefined();
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });
});
