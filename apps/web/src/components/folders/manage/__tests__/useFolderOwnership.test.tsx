// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { AuthUser } from '@patto-md/shared';
import { ApiError } from '../../../../lib/api/client';
import { useFolderOwnership } from '../useFolderOwnership';

vi.mock('../../../../lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../lib/api/client')>()),
  fetchCurrentUser: vi.fn(),
}));
import { fetchCurrentUser } from '../../../../lib/api/client';

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const mockedFetchCurrentUser = vi.mocked(fetchCurrentUser);

/** テスト用のユーザー。 */
const USER: AuthUser = {
  provider: 'github',
  providerUserId: '42',
  username: 'owner',
  avatarUrl: null,
};

describe('所有者の確認(`useFolderOwnership`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let latest: boolean;

  /** フックを描画する。 */
  async function render(owner: {
    ownerUserId: string | null;
    ownerProvider: string | null;
  }) {
    const Probe: React.FC = () => {
      latest = useFolderOwnership(owner, 'http://api.test');
      return null;
    };
    await act(async () => {
      root.render(<Probe />);
    });
  }

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    latest = false;
    mockedFetchCurrentUser.mockReset();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('ログイン中のユーザーが所有者と一致すると、所有者として扱う。', async () => {
    mockedFetchCurrentUser.mockResolvedValue(USER);
    await render({ ownerUserId: '42', ownerProvider: 'github' });
    expect(latest).toBe(true);
    expect(mockedFetchCurrentUser).toHaveBeenCalledWith('http://api.test');
  });

  it('ログイン中でも、所有者と別のユーザーなら、所有者として扱わない。', async () => {
    mockedFetchCurrentUser.mockResolvedValue({
      ...USER,
      providerUserId: '99',
    });
    await render({ ownerUserId: '42', ownerProvider: 'github' });
    expect(mockedFetchCurrentUser).toHaveBeenCalledTimes(1);
    expect(latest).toBe(false);
  });

  it('未ログインのときは、所有者として扱わない。', async () => {
    mockedFetchCurrentUser.mockResolvedValue(null);
    await render({ ownerUserId: '42', ownerProvider: 'github' });
    expect(mockedFetchCurrentUser).toHaveBeenCalledTimes(1);
    expect(latest).toBe(false);
  });

  it('所有者が別のフォルダに切り替わると、前のフォルダの結果を引き継がない。', async () => {
    mockedFetchCurrentUser.mockResolvedValue(USER);
    await render({ ownerUserId: '42', ownerProvider: 'github' });
    expect(latest).toBe(true);
    await render({ ownerUserId: '77', ownerProvider: 'github' });
    expect(latest).toBe(false);
  });

  it('描画が外れた後に届いた応答は、反映しない。', async () => {
    let resolveUser!: (user: AuthUser) => void;
    mockedFetchCurrentUser.mockReturnValue(
      new Promise<AuthUser | null>((resolve) => {
        resolveUser = resolve;
      }),
    );
    await render({ ownerUserId: '42', ownerProvider: 'github' });
    await render({ ownerUserId: '77', ownerProvider: 'github' });
    await act(async () => {
      resolveUser(USER);
    });
    expect(latest).toBe(false);
  });

  it('ユーザーの取得に失敗したときは、所有者として扱わない。', async () => {
    mockedFetchCurrentUser.mockRejectedValue(new ApiError('失敗。', 500));
    await render({ ownerUserId: '42', ownerProvider: 'github' });
    expect(mockedFetchCurrentUser).toHaveBeenCalledTimes(1);
    expect(latest).toBe(false);
  });

  it('匿名で作られたフォルダでは、ユーザーを取得しない。', async () => {
    await render({ ownerUserId: null, ownerProvider: null });
    expect(latest).toBe(false);
    expect(mockedFetchCurrentUser).not.toHaveBeenCalled();
  });
});
