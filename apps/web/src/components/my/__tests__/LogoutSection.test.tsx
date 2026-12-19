// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { AuthUser } from '@patto-md/shared';
import { LogoutSection } from '../LogoutSection';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const BASE = 'http://localhost:8787';

/** テスト用のログインユーザー。 */
const USER = { id: 'u1', username: 'tester' } as unknown as AuthUser;

/** JSON の応答を作る。 */
function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('ログアウトの欄(`LogoutSection`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let fetchMock: ReturnType<typeof vi.fn>;
  let replaceSpy: ReturnType<typeof vi.spyOn>;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    replaceSpy = vi
      .spyOn(window.location, 'replace')
      .mockImplementation(() => undefined);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    globalThis.fetch = originalFetch;
    replaceSpy.mockRestore();
  });

  /** ボタンを取り出す。 */
  const findButton = () =>
    Array.from(container.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('ログアウト'),
    );

  it('ログイン中は、ログアウトのボタンを表示。', async () => {
    await act(async () => {
      root.render(<LogoutSection apiBaseUrl={BASE} initialUser={USER} />);
    });

    expect(container.textContent).toContain('ログアウト');
    expect(findButton()?.textContent).toBe('ログアウトする');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('未ログイン(初期値が `null`)では、何も表示しない。', async () => {
    await act(async () => {
      root.render(<LogoutSection apiBaseUrl={BASE} initialUser={null} />);
    });

    expect(container.textContent).toBe('');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('初期値が無い場合は、ログイン状態を取得して表示する。', async () => {
    fetchMock.mockResolvedValue(json({ user: USER }));

    await act(async () => {
      root.render(<LogoutSection apiBaseUrl={BASE} />);
    });

    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(`${BASE}/api/auth/me`);
    expect(findButton()).toBeDefined();
  });

  it('初期値が無く、未ログインなら、何も表示しない。', async () => {
    fetchMock.mockResolvedValue(json({ user: null }));

    await act(async () => {
      root.render(<LogoutSection apiBaseUrl={BASE} />);
    });

    expect(container.textContent).toBe('');
  });

  it('ログイン状態を取得できなかった場合は、何も表示しない。', async () => {
    fetchMock.mockResolvedValue(json({ error: 'x' }, 500));

    await act(async () => {
      root.render(<LogoutSection apiBaseUrl={BASE} />);
    });

    expect(container.textContent).toBe('');
  });

  it('押すとログアウトのAPIを呼び、成功したらトップへ移る。', async () => {
    fetchMock.mockResolvedValue(json({ success: true }));

    await act(async () => {
      root.render(<LogoutSection apiBaseUrl={BASE} initialUser={USER} />);
    });
    await act(async () => {
      findButton()?.click();
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      `${BASE}/api/auth/logout`,
    );
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: 'POST' });
    expect(replaceSpy).toHaveBeenCalledWith('/');
  });

  it('失敗した場合は、移らずにエラーを示し、もう一度押せる。', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ error: 'x' }, 500))
      .mockResolvedValueOnce(json({ success: true }));

    await act(async () => {
      root.render(<LogoutSection apiBaseUrl={BASE} initialUser={USER} />);
    });
    await act(async () => {
      findButton()?.click();
    });

    expect(replaceSpy).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'ログアウトに失敗しました。',
    );
    expect(findButton()?.textContent).toBe('ログアウトする');

    await act(async () => {
      findButton()?.click();
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(replaceSpy).toHaveBeenCalledWith('/');
  });

  it('処理中に重ねて押しても、APIは1回だけ呼ぶ。', async () => {
    let resolveFetch: (response: Response) => void = () => undefined;
    fetchMock.mockReturnValue(
      new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      }),
    );

    await act(async () => {
      root.render(<LogoutSection apiBaseUrl={BASE} initialUser={USER} />);
    });
    await act(async () => {
      findButton()?.click();
    });
    await act(async () => {
      findButton()?.click();
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(findButton()?.textContent).toBe('ログアウト中...');

    await act(async () => {
      resolveFetch(json({ success: true }));
    });
    expect(replaceSpy).toHaveBeenCalledTimes(1);
  });
});
