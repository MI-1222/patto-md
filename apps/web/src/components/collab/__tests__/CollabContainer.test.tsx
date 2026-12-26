// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeRoom } from '../../../test-utils/fakeRoom';
import { GUEST_NAME_STORAGE_KEY } from '../../../lib/collab/identity';
import { DOCUMENT_TOKENS_STORAGE_KEY } from '../../../lib/storage/tokens';
import { CollabContainer } from '../CollabContainer';
import { jsonResponse } from '../../../test-utils/fetch';

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const BASE = 'http://localhost:8787';
const DOC_ID = 'AbCdEfGhIjKl';
const MODIFY_TOKEN = `pt_mod_${'a'.repeat(43)}`;

describe('同時編集の入口(`CollabContainer`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let room: FakeRoom;
  let routes: Record<string, () => Response>;
  const originalWebSocket = globalThis.WebSocket;

  beforeEach(() => {
    window.localStorage.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    room = new FakeRoom('最初の本文');
    routes = {
      '/api/auth/me': () => jsonResponse({ user: null }, 401),
      '/api/user/profile': () => jsonResponse({}, 401),
      [`/api/documents/${DOC_ID}/ownership`]: () =>
        jsonResponse({ isOwner: false }),
      [`/api/documents/${DOC_ID}/collab/ticket`]: () =>
        jsonResponse({ ticket: 't', expiresAt: 'x', role: 'modify' }),
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const path = new URL(String(input)).pathname;
        const route = routes[path];
        return route ? route() : jsonResponse({}, 404);
      }),
    );
    globalThis.WebSocket = class {
      constructor(url: string) {
        return room.createSocket(url) as unknown as WebSocket;
      }
    } as unknown as typeof WebSocket;
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    globalThis.WebSocket = originalWebSocket;
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  /** 保存済みのトークンを用意する。 */
  function storeToken() {
    window.localStorage.setItem(
      DOCUMENT_TOKENS_STORAGE_KEY,
      JSON.stringify({
        [DOC_ID]: {
          modifyToken: MODIFY_TOKEN,
          savedAt: new Date().toISOString(),
        },
      }),
    );
  }

  async function settle() {
    for (let i = 0; i < 20; i++) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
      });
    }
  }

  async function mount(revisionsEnabled?: boolean | null) {
    await act(async () => {
      root.render(
        <CollabContainer
          documentId={DOC_ID}
          documentTitle="週次ふりかえり"
          apiBaseUrl={BASE}
          expiresAt={null}
          createdAt="2026-12-01T00:00:00.000Z"
          turnstileSiteKey=""
          revisionsEnabled={revisionsEnabled}
        />,
      );
    });
    await settle();
  }

  /** 画面内のボタンを、文言で探す。 */
  function button(label: string): HTMLButtonElement {
    return [...container.querySelectorAll('button')].find(
      (element) => element.textContent === label,
    ) as HTMLButtonElement;
  }

  it('トークンも所有者のセッションも無い場合は、権限が無いことを伝え、編集画面へ案内する。', async () => {
    await mount();

    expect(container.querySelector('h1')?.textContent).toContain(
      '権限がありません',
    );
    expect(
      container.querySelector(`a[href="/p/${DOC_ID}/edit"]`),
    ).not.toBeNull();
    expect(button('同時編集を始める')).toBeUndefined();
  });

  it('URL の `#modify_token` を取り込んでから権限を確かめ、入口の確認を出す。', async () => {
    window.history.replaceState(null, '', `#modify_token=${MODIFY_TOKEN}`);

    await mount();

    expect(container.querySelector('h1')?.textContent).toContain(
      '「週次ふりかえり」を、同時に編集する',
    );
    expect(window.location.hash).toBe('');
  });

  it('所有者のセッションなら、トークンが無くても、入口の確認を出す。', async () => {
    routes[`/api/documents/${DOC_ID}/ownership`] = () =>
      jsonResponse({ isOwner: true });

    await mount();

    expect(container.querySelector('h1')?.textContent).toContain(
      '「週次ふりかえり」を、同時に編集する',
    );
    expect(button('同時編集を始める')).toBeDefined();
  });

  it('権限の照会が失敗した場合は、権限が無いとは区別し、やり直せる。', async () => {
    routes[`/api/documents/${DOC_ID}/ownership`] = () => jsonResponse({}, 500);
    await mount();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      '権限の確認に失敗',
    );

    routes[`/api/documents/${DOC_ID}/ownership`] = () =>
      jsonResponse({ isOwner: true });
    await act(async () => {
      button('再試行').click();
    });
    await settle();

    expect(button('同時編集を始める')).toBeDefined();
    expect(document.activeElement).toBe(
      container.querySelector('#collab-entry-title'),
    );
  });

  it('ゲストは、端末に保存された名前を初期値に、名前を決めて始める。名前は端末へ保存する。', async () => {
    storeToken();
    window.localStorage.setItem(GUEST_NAME_STORAGE_KEY, '花子');
    await mount();
    const input = container.querySelector(
      'input[type="text"]',
    ) as HTMLInputElement;
    expect(input.value).toBe('花子');
    expect(container.textContent).toContain(
      'ログインすると、設定で表示名を保存できます。',
    );

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!;
      setter.call(input, '  太郎  ');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      button('同時編集を始める').click();
    });
    await settle();

    expect(window.localStorage.getItem(GUEST_NAME_STORAGE_KEY)).toBe('太郎');
    expect(container.querySelector('.cm-content')?.textContent).toBe(
      '最初の本文',
    );
    expect(container.textContent).toContain('太郎');
  });

  it('ゲストの名前が空なら、始めずに、理由を伝える。', async () => {
    storeToken();
    await mount();
    const input = container.querySelector(
      'input[type="text"]',
    ) as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!;
      setter.call(input, '   ');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });

    await act(async () => {
      button('同時編集を始める').click();
    });

    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      '表示名を入力してください。',
    );
    expect(document.activeElement).toBe(input);
    expect(container.querySelector('.cm-content')).toBeNull();
  });

  it('ログイン中は、設定画面の表示名を使い、名前の入力欄を出さない。', async () => {
    storeToken();
    routes['/api/auth/me'] = () =>
      jsonResponse({
        user: {
          provider: 'github',
          providerUserId: '1',
          username: 'login-name',
          avatarUrl: null,
        },
      });
    routes['/api/user/profile'] = () =>
      jsonResponse({ displayName: '設定で付けた名前' });

    await mount();

    expect(container.querySelector('input[type="text"]')).toBeNull();
    expect(container.textContent).toContain(
      '「設定で付けた名前」と表示されます',
    );
    expect(container.querySelector('a[href="/my?tab=tokens"]')).not.toBeNull();

    await act(async () => {
      button('同時編集を始める').click();
    });
    await settle();
    expect(container.textContent).toContain('設定で付けた名前');
  });

  it('表示名が未設定なら、ログイン名を使う。', async () => {
    storeToken();
    routes['/api/auth/me'] = () =>
      jsonResponse({
        user: {
          provider: 'github',
          providerUserId: '1',
          username: 'login-name',
          avatarUrl: null,
        },
      });
    routes['/api/user/profile'] = () => jsonResponse({ displayName: null });

    await mount();

    expect(container.textContent).toContain('「login-name」と表示されます');
  });

  it('履歴の保存が有効な文書では、始める前に、版が加わる条件と保存容量への影響を示す。', async () => {
    storeToken();
    await mount(true);

    const list = container.querySelector('ul')!.textContent!;
    expect(list).toContain('履歴の保存が有効です');
    expect(list).toContain('保存容量');
    expect(list).not.toContain('版を残す');
  });

  it('履歴の保存が無効な文書では、始める前に、過去の版が残らないことを示す。', async () => {
    storeToken();
    await mount(false);

    const list = container.querySelector('ul')!.textContent!;
    expect(list).toContain('履歴の保存が無効です');
    expect(list).toContain('過去の版は残らず');
    expect(list).toContain('「履歴の保存を始める」');
  });

  it('履歴の保存の有無が分からない文書では、どちらの場合も示す。', async () => {
    storeToken();
    await mount(null);

    const list = container.querySelector('ul')!.textContent!;
    expect(list).toContain('履歴の保存が有効な文書では');
    expect(list).toContain('無効な文書では');
  });

  it('終えると、閲覧ページへ移る。', async () => {
    storeToken();
    const replace = vi
      .spyOn(window.location, 'replace')
      .mockImplementation(() => undefined);
    try {
      await mount();
      await act(async () => {
        button('同時編集を始める').click();
      });
      await settle();
      await act(async () => {
        button('同時編集を終える').click();
      });
      await act(async () => {
        button('終える').click();
      });

      expect(replace).toHaveBeenCalledWith(`/p/${DOC_ID}`);
    } finally {
      replace.mockRestore();
    }
  });

  it('チケットの取得にも、保存済みのトークンを使う。', async () => {
    storeToken();
    await mount();
    await act(async () => {
      button('同時編集を始める').click();
    });
    await settle();

    const ticketCall = (
      globalThis.fetch as ReturnType<typeof vi.fn>
    ).mock.calls.find(([url]) => String(url).endsWith('/collab/ticket'));
    expect(
      (ticketCall?.[1] as RequestInit).headers as Record<string, string>,
    ).toEqual({ Authorization: `Bearer ${MODIFY_TOKEN}` });
  });

  it('権限の照会のやり直しがまた失敗した場合は、「再試行」へフォーカスを戻す。', async () => {
    routes[`/api/documents/${DOC_ID}/ownership`] = () => jsonResponse({}, 500);
    await mount();
    button('再試行').focus();

    await act(async () => {
      button('再試行').click();
    });
    await settle();

    expect(document.activeElement).toBe(button('再試行'));
  });
});
