/** @vitest-environment happy-dom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FolderListItem } from '@patto-md/shared';

const { fetchOwnedFolders } = vi.hoisted(() => ({
  fetchOwnedFolders: vi.fn(),
}));
vi.mock('../../../lib/api/folderAdmin', () => ({ fetchOwnedFolders }));

import { useOwnedFolders, type OwnedFoldersResult } from '../useOwnedFolders';

const FOLDERS = [{ id: 'folder-1' }] as FolderListItem[];

describe('自分のフォルダの取得 (`useOwnedFolders`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let result: OwnedFoldersResult;

  function Probe({ enabled }: { enabled: boolean }) {
    result = useOwnedFolders(undefined, enabled, 'github:1');
    return null;
  }

  const render = (enabled: boolean) =>
    act(async () => {
      root.render(<Probe enabled={enabled} />);
    });

  beforeEach(() => {
    fetchOwnedFolders.mockReset();
    fetchOwnedFolders.mockResolvedValue(FOLDERS);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it('取得できなくなったら一覧を捨て、取得できるようになったら取り直す。', async () => {
    await render(true);
    expect(result).toMatchObject({ folders: FOLDERS, status: 'loaded' });

    await render(false);
    expect(result).toMatchObject({ folders: [], status: 'idle' });

    await render(true);
    expect(fetchOwnedFolders).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ folders: FOLDERS, status: 'loaded' });
  });

  it('取得の途中で取得できなくなったら、遅れて届いた一覧を反映しない。', async () => {
    let answer!: (folders: FolderListItem[]) => void;
    fetchOwnedFolders.mockReturnValue(
      new Promise<FolderListItem[]>((resolve) => {
        answer = resolve;
      }),
    );
    await render(true);
    expect(result.status).toBe('loading');

    await render(false);
    await act(async () => answer(FOLDERS));

    expect(result).toMatchObject({ folders: [], status: 'idle' });
  });
});
