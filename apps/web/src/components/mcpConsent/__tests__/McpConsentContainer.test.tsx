// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { McpConsentContainer } from '../McpConsentContainer';
import { installFetchMock, jsonResponse } from '../../../test-utils/fetch';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const BASE = 'https://api.example.test';
const PATH = '/oauth/authorize';
const SEARCH = '?client_id=pmd_oci_abc&state=a%2Bb%3Dc';
const QUERY = SEARCH.slice(1);
const USER = {
  provider: 'github',
  providerUserId: '1',
  username: 'octocat',
  avatarUrl: null,
};
const CONSENT = {
  status: 'consent',
  clientName: '仕事用のGemini',
  redirectHost: 'oauth-redirect.googleusercontent.com',
  scopes: ['documents:read', 'documents:write', 'documents:delete'],
};
const REDIRECT_URL = 'https://oauth-redirect.googleusercontent.com/r/a?code=x';

/** 要求の種類ごとの応答。関数は、呼ぶたびに応答を作る。 */
interface Responses {
  me?: () => Response;
  info?: () => Response;
  decide?: () => Response;
  logout?: () => Response;
}

describe('MCP の OAuth の同意の画面(`McpConsentContainer`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let fetchMock: ReturnType<typeof vi.fn>;
  let replace: ReturnType<typeof vi.fn<(url: string) => void>>;
  let responses: Required<Responses>;

  beforeEach(() => {
    vi.restoreAllMocks();
    window.history.replaceState(null, '', `${PATH}${SEARCH}`);
    replace = vi.fn<(url: string) => void>();
    vi.spyOn(window.location, 'replace').mockImplementation((url) =>
      replace(String(url)),
    );
    responses = {
      me: () => jsonResponse({ user: USER }),
      info: () => jsonResponse(CONSENT),
      decide: () => jsonResponse({ redirectUrl: REDIRECT_URL }),
      logout: () => jsonResponse({ success: true }),
    };
    fetchMock = installFetchMock();
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('/api/auth/me')) return responses.me();
      if (url.includes('/api/auth/logout')) return responses.logout();
      if (init?.method === 'POST') return responses.decide();
      return responses.info();
    });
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

  /** 画面を描画して、最初の取得の完了を待つ。 */
  const render = async () => {
    await act(async () => {
      root.render(<McpConsentContainer apiBaseUrl={BASE} />);
    });
  };

  const text = () => container.textContent ?? '';

  /** 指定の文言のボタン。 */
  const button = (label: string) => {
    const found = [...container.querySelectorAll('button')].find(
      (element) => element.textContent === label,
    );
    if (!found) throw new Error(`ボタンが見つかりません: ${label}`);
    return found;
  };

  const click = async (element: HTMLElement) => {
    await act(async () => {
      element.focus();
      element.click();
    });
  };

  /** フォーカスが見出しにあることを確かめる。 */
  const expectHeadingFocused = () =>
    expect(document.activeElement).toBe(container.querySelector('h1'));

  const checkboxes = () => [
    ...container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
  ];

  /** 同意の API への送信の本文。 */
  const decisions = () =>
    (fetchMock.mock.calls as [string, RequestInit][])
      .filter(
        ([url, init]) => url.endsWith('/authorize') && init.method === 'POST',
      )
      .map(([, init]) => JSON.parse(String(init.body)) as unknown);

  const apiError = (status: number, message: string, reason?: string) =>
    jsonResponse(
      { error: { message, details: reason ? { reason } : undefined } },
      status,
    );

  it('未ログインの、同じ画面へ戻るログインの案内に成功。', async () => {
    responses.me = () => jsonResponse({ user: null });

    await render();

    const returnTo = encodeURIComponent(`${PATH}${SEARCH}`);
    expect(
      [...container.querySelectorAll('a')].map((a) => a.getAttribute('href')),
    ).toEqual([
      `${BASE}/api/auth/github?return_to=${returnTo}`,
      `${BASE}/api/auth/discord?return_to=${returnTo}`,
    ]);
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).includes('authorize?')),
    ).toBe(false);
  });

  it('名前、戻り先、削除を外した権限の表示に成功。', async () => {
    await render();

    expect(fetchMock.mock.calls.map(([url]) => url)).toContain(
      `${BASE}/api/oauth/authorize?${QUERY}`,
    );

    expect(container.querySelector('h1')?.textContent).toContain(
      '「仕事用のGemini」',
    );
    expect(text()).toContain('oauth-redirect.googleusercontent.com');
    expect(text()).toContain('octocat (GitHub)');
    expect(checkboxes().map((box) => [box.value, box.checked])).toEqual([
      ['documents:read', true],
      ['documents:write', true],
      ['documents:delete', false],
    ]);
    // 開いただけでは、フォーカスを移さない。
    expect(document.activeElement).toBe(document.body);
    // 表示だけでは、何も送らず、移動もしない。
    expect(decisions()).toEqual([]);
    expect(replace).not.toHaveBeenCalled();
  });

  it('ほかの利用者の文書に及ぶ範囲と、元に戻せない操作の表示に成功。', async () => {
    await render();

    const [read, write, remove] = [...container.querySelectorAll('label')].map(
      (label) => label.textContent ?? '',
    );
    expect(read).toContain('他の利用者の文書');
    expect(write).toContain('他の利用者の文書');
    expect(write).toContain('元に戻せない場合があります');
    expect(remove).toContain('他の利用者の文書');
    expect(remove).toContain('元に戻せません');
  });

  it('キー操作の暗黙の送信で、許可されない構成の確認に成功。', async () => {
    await render();

    // `form` の中の送信ボタンがあると、チェックボックスの上の Enter で許可される。
    expect(container.querySelector('form')).toBeNull();
    expect(button('許可する').type).toBe('button');
  });

  it('削除だけの要求で、選ぶまで許可を押せないことに成功。', async () => {
    responses.info = () =>
      jsonResponse({ ...CONSENT, scopes: ['documents:delete'] });
    await render();

    expect(button('許可する').disabled).toBe(true);
    expect(text()).toContain('許可する操作を1つ以上選んでください。');

    await click(checkboxes()[0]!);

    expect(button('許可する').disabled).toBe(false);
    expect(text()).not.toContain('許可する操作を1つ以上選んでください。');
  });

  it('選んだ権限の許可の送信と、戻り先への移動に成功。', async () => {
    await render();

    await click(button('許可する'));

    expect(decisions()).toEqual([
      {
        query: QUERY,
        decision: 'allow',
        scopes: ['documents:read', 'documents:write'],
      },
    ]);
    expect(replace).toHaveBeenCalledWith(REDIRECT_URL);
    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      '選択を送信しています。',
    );
    expect(button('許可する').disabled).toBe(true);
    expect(button('拒否する').disabled).toBe(true);
  });

  it('削除を選んだ許可で、要求の順の権限を送ることに成功。', async () => {
    await render();

    await click(checkboxes()[0]!);
    await click(checkboxes()[2]!);
    await click(checkboxes()[0]!);
    await click(button('許可する'));

    expect(decisions()).toEqual([
      expect.objectContaining({
        scopes: ['documents:read', 'documents:write', 'documents:delete'],
      }),
    ]);
  });

  it('拒否の送信で、権限を含めないことに成功。', async () => {
    await render();

    await click(button('拒否する'));

    expect(decisions()).toEqual([
      { query: QUERY, decision: 'deny', scopes: [] },
    ]);
    expect(replace).toHaveBeenCalledWith(REDIRECT_URL);
  });

  it('権限をすべて外した場合に、許可だけを押せなくすることに成功。', async () => {
    await render();

    await click(checkboxes()[0]!);
    await click(checkboxes()[1]!);

    expect(button('許可する').disabled).toBe(true);
    expect(button('拒否する').disabled).toBe(false);
  });

  it('要求された権限だけの表示に成功。', async () => {
    responses.info = () =>
      jsonResponse({ ...CONSENT, scopes: ['documents:read'] });

    await render();

    expect(checkboxes().map((box) => box.value)).toEqual(['documents:read']);
  });

  it('連続して押しても、1 回だけ送ることに成功。', async () => {
    await render();

    const allow = button('許可する');
    await act(async () => {
      allow.click();
      allow.click();
      button('拒否する').click();
    });

    expect(decisions()).toHaveLength(1);
  });

  it('送信の失敗の表示と、もう一度の送信に成功。', async () => {
    responses.decide = () => {
      // 送信中に無効になったボタンから、フォーカスが外れるブラウザの動きを再現する。
      (document.activeElement as HTMLElement).blur();
      return apiError(429, '要求が多すぎます。');
    };
    await render();

    await click(button('許可する'));

    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      '要求が多すぎます。',
    );
    expect(document.activeElement).toBe(
      container.querySelector('[role="alert"]'),
    );
    expect(container.querySelector('[role="status"]')?.textContent).toBe('');
    expect(replace).not.toHaveBeenCalled();
    responses.decide = () => jsonResponse({ redirectUrl: REDIRECT_URL });
    await click(button('許可する'));
    expect(replace).toHaveBeenCalledWith(REDIRECT_URL);
  });

  it('送信で発行者と違うアカウントになっていた場合の、今のアカウントの表示に成功。', async () => {
    const otherAccount = () =>
      apiError(403, '別のアカウントです。', 'mcp_oauth_other_account');
    // 別のタブでアカウントを切り替えた状態。
    responses.decide = () => {
      responses.me = () =>
        jsonResponse({ user: { ...USER, username: 'hubot' } });
      responses.info = otherAccount;
      return otherAccount();
    };
    await render();

    await click(button('許可する'));

    expect(container.querySelector('h1')?.textContent).toBe(
      'このアカウントでは許可できません',
    );
    expect(text()).toContain('hubot (GitHub)');
    expect(text()).not.toContain('octocat');
    expectHeadingFocused();
    expect(button('ログアウト').disabled).toBe(false);
  });

  it('要求の確認でログインが切れていた場合の、ログインの案内に成功。', async () => {
    responses.info = () => apiError(401, '認証が必要です。');

    await render();

    expect(text()).toContain('GitHubでログイン');
  });

  it('要求の確認の、アカウント以外が理由の 403 の失敗の表示に成功。', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    responses.info = () => apiError(403, '許可されていないオリジンです。');

    await render();

    expect(button('再試行')).toBeDefined();
  });

  it('アカウント以外が理由の 403 で、同意の画面に残ることに成功。', async () => {
    responses.decide = () => apiError(403, '許可されていないオリジンです。');
    await render();

    await click(button('許可する'));

    expect(checkboxes()).toHaveLength(3);
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      '許可されていないオリジンです。',
    );
  });

  it('送信でログインが切れていた場合の、ログインの案内に成功。', async () => {
    responses.decide = () => apiError(401, '認証が必要です。');
    await render();

    await click(button('許可する'));

    expect(text()).toContain('GitHubでログイン');
    expectHeadingFocused();
  });

  it('発行者と違うアカウントの表示と、ログアウトに成功。', async () => {
    responses.info = () =>
      apiError(
        403,
        'このクライアントは、別のアカウントで発行されています。',
        'mcp_oauth_other_account',
      );
    await render();

    expect(text()).toContain('別のアカウントで発行されています。');
    expect(text()).toContain('octocat (GitHub)');
    expect(checkboxes()).toEqual([]);

    responses.logout = () => {
      responses.me = () => jsonResponse({ user: null });
      return jsonResponse({ success: true });
    };
    await click(button('ログアウト'));

    expect(fetchMock.mock.calls.map(([url]) => url)).toContain(
      `${BASE}/api/auth/logout`,
    );
    expect(text()).toContain('GitHubでログイン');
    expectHeadingFocused();
  });

  it('ログアウトの失敗の表示に成功。', async () => {
    responses.info = () =>
      apiError(403, '別のアカウントです。', 'mcp_oauth_other_account');
    responses.logout = () => apiError(500, 'ログアウトに失敗しました。');
    await render();

    await click(button('ログアウト'));

    expect(text()).toContain('ログアウトに失敗しました。');
    expect(button('ログアウト').disabled).toBe(false);
  });

  it('接続元へ戻せる誤りで、押すまで移動しないことに成功。', async () => {
    responses.info = () =>
      jsonResponse({
        status: 'rejected',
        message: '対応していない権限が指定されています。',
        redirectUrl: REDIRECT_URL,
      });
    await render();

    expect(text()).toContain('対応していない権限が指定されています。');
    expect(replace).not.toHaveBeenCalled();
    await click(button('接続元に戻る'));
    expect(replace).toHaveBeenCalledWith(REDIRECT_URL);
  });

  it('戻り先を信用できない誤りの、設定の画面への案内に成功。', async () => {
    responses.info = () =>
      apiError(400, 'このクライアントは登録されていません。');

    await render();

    expect(text()).toContain('このクライアントは登録されていません。');
    expect(container.querySelector('a')?.getAttribute('href')).toBe(
      '/my?tab=tokens#mcp-client-list',
    );
    expect(replace).not.toHaveBeenCalled();
  });

  it.each(['me', 'info'] as const)(
    '取得 (%s) の失敗の後の再試行に成功。',
    async (name) => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const succeed = responses[name];
      responses[name] = () => apiError(500, '失敗しました。');
      await render();

      expect(container.querySelector('[role="alert"]')).not.toBeNull();
      responses[name] = succeed;
      await click(button('再試行'));

      expect(checkboxes()).toHaveLength(3);
      expectHeadingFocused();
    },
  );
});
