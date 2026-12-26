// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { AuthUser, McpOAuthClientItem } from '@patto-md/shared';
import { McpClientsContainer } from '../McpClientsContainer';
import { MCP_CLIENT_LIST_ID } from '../clientListId';
import { installFetchMock, jsonResponse } from '../../../test-utils/fetch';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const BASE = 'https://api.example.test';
const CLIENTS_URL = `${BASE}/api/user/oauth-clients`;
const REDIRECT_URI = 'https://oauth-redirect.googleusercontent.com/r/abc';
const SECRET = 'pmd_ocs_secret-value';

const USER: AuthUser = {
  provider: 'github',
  providerUserId: '1',
  username: 'tester',
  avatarUrl: null,
};

const EXISTING: McpOAuthClientItem = {
  id: 'pmd_oci_existing',
  name: '既存の接続',
  redirectUri: REDIRECT_URI,
  createdAt: '2026-12-01T00:00:00.000Z',
};

const CREATED = {
  id: 'pmd_oci_created',
  name: 'Gemini',
  redirectUri: REDIRECT_URI,
  createdAt: '2026-12-25T00:00:00.000Z',
  clientSecret: SECRET,
};

describe('McpClientsContainer', () => {
  let container: HTMLDivElement;
  let root: Root;
  let fetchMock: ReturnType<typeof vi.fn>;

  /** メソッドごとの応答。テストで差し替える。 */
  let responses: Record<string, () => Response | Promise<Response>>;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    responses = {
      GET: () => jsonResponse({ clients: [EXISTING] }),
      POST: () => jsonResponse(CREATED, 201),
      DELETE: () => jsonResponse({ success: true }),
    };
    fetchMock = installFetchMock(async (_url, init) =>
      responses[init?.method ?? 'GET']!(),
    );
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  const render = async (user: AuthUser = USER) => {
    await act(async () => {
      root.render(<McpClientsContainer user={user} apiBaseUrl={BASE} />);
    });
  };

  /** 指定したメソッドの要求。 */
  const calls = (method: string) =>
    (fetchMock.mock.calls as [string, RequestInit][]).filter(
      ([, init]) => init.method === method,
    );

  /** 文言が一致するボタン (読み上げ用の補足を含めた全文の前方一致)。 */
  const button = (label: string, scope: ParentNode = document.body) => {
    const found = Array.from(scope.querySelectorAll('button')).find((element) =>
      element.textContent?.startsWith(label),
    );
    if (!found) throw new Error(`ボタン「${label}」がありません。`);
    return found;
  };

  const click = async (element: HTMLElement) => {
    await act(async () => {
      element.click();
    });
  };

  /** ラベルの文言から入力欄を引く。 */
  const input = (label: string, scope: ParentNode = document.body) => {
    const found = Array.from(scope.querySelectorAll('label')).find(
      (element) => element.textContent === label,
    );
    const element = found && document.getElementById(found.htmlFor);
    if (!element) throw new Error(`欄「${label}」がありません。`);
    return element as HTMLInputElement;
  };

  const type = async (element: HTMLInputElement, value: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        'value',
      )!.set!.call(element, value);
      element.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };

  const submit = async (name: string, redirectUri: string) => {
    await type(input('名前'), name);
    await type(input('リダイレクトURI'), redirectUri);
    await click(button('クライアントIDを発行'));
  };

  const dialog = () => document.querySelector('[role="dialog"]');

  /** 401 の応答。 */
  const unauthorized = () =>
    jsonResponse({ error: { message: '未認証。' } }, 401);

  /** 応答を後から返す要求。 */
  const deferred = () => {
    let resolve: (response: Response) => void = () => {};
    const promise = new Promise<Response>((done) => {
      resolve = done;
    });
    return { promise, resolve };
  };

  it('MCP の URL と発行済みの一覧の表示に成功。', async () => {
    await render();

    expect(input('MCPサーバーのURL').value).toBe(`${BASE}/api/mcp`);
    expect(container.textContent).toContain('既存の接続');
    expect(container.textContent).toContain('pmd_oci_existing');
    expect(calls('GET')[0]![0]).toBe(CLIENTS_URL);
  });

  it('不正な入力の欄ごとの誤りの表示と、要求を送らないことの確認に成功。', async () => {
    await render();
    // フォーカスを移す時点で、誤りの属性が付いていることを確かめる。
    let invalidOnFocus: string | null = null;
    input('名前').addEventListener('focus', (event) => {
      invalidOnFocus = (event.target as HTMLElement).getAttribute(
        'aria-invalid',
      );
    });

    await submit('', 'https://example.com/r/abc');

    expect(input('名前').getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(input('名前'));
    expect(invalidOnFocus).toBe('true');
    expect(input('リダイレクトURI').getAttribute('aria-invalid')).toBe('true');
    expect(container.textContent).toContain(
      'クライアント名を入力してください。',
    );
    expect(calls('POST')).toHaveLength(0);

    await submit('Gemini', 'https://example.com/r/abc');

    expect(document.activeElement).toBe(input('リダイレクトURI'));
  });

  it('発行した値の 1 回だけの表示と、一覧への追加に成功。', async () => {
    await render();

    await submit(' Gemini ', REDIRECT_URI);

    expect(JSON.parse(String(calls('POST')[0]![1].body))).toEqual({
      name: 'Gemini',
      redirectUri: REDIRECT_URI,
    });
    const modal = dialog()!;
    expect(input('クライアントID', modal).value).toBe(CREATED.id);
    expect(document.activeElement).toBe(input('クライアントID', modal));
    expect(input('クライアント シークレット', modal).value).toBe(SECRET);
    const description = document.getElementById(
      modal.getAttribute('aria-describedby')!,
    );
    expect(description?.textContent).toContain('二度と表示されません。');

    await click(button('閉じる', modal));

    expect(dialog()).toBeNull();
    expect(document.body.innerHTML).not.toContain(SECRET);
    expect(container.textContent).toContain(CREATED.id);
    expect(container.textContent).toContain(EXISTING.id);
    expect(input('名前').value).toBe('');
    expect(input('リダイレクトURI').value).toBe('');
  });

  it('シークレットのモーダルが、Esc キーと背景のクリックで閉じないことの確認に成功。', async () => {
    await render();
    await submit('Gemini', REDIRECT_URI);
    const modal = dialog() as HTMLElement;

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      modal.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      modal.click();
    });

    expect(dialog()).not.toBeNull();
    expect(input('クライアント シークレット', modal).value).toBe(SECRET);
  });

  it('発行を待つ間に削除した行が、戻らないことの確認に成功。', async () => {
    const post = deferred();
    responses.POST = () => post.promise;
    await render();
    await submit('Gemini', REDIRECT_URI);

    await click(button('削除'));
    await click(button('削除する'));
    await act(async () => {
      post.resolve(jsonResponse(CREATED, 201));
    });
    await click(button('閉じる', dialog()!));

    expect(container.textContent).toContain(CREATED.id);
    expect(container.textContent).not.toContain(EXISTING.id);
  });

  it('削除中は、ほかの行の削除を送れないことの確認に成功。', async () => {
    const second = { ...EXISTING, id: 'pmd_oci_second', name: '2 件目' };
    responses.GET = () => jsonResponse({ clients: [EXISTING, second] });
    responses.DELETE = () => deferred().promise;
    await render();
    const rows = () => container.querySelectorAll('ul > li');

    await click(button('削除', rows()[0]!));
    await click(button('削除する', rows()[0]!));
    await click(button('削除', rows()[1]!));
    await click(button('削除する', rows()[1]!));

    expect(button('削除する', rows()[1]!).disabled).toBe(true);
    expect(calls('DELETE')).toHaveLength(1);
  });

  it('削除の完了で、ほかの行の確認が閉じないことの確認に成功。', async () => {
    const second = { ...EXISTING, id: 'pmd_oci_second', name: '2 件目' };
    const pending = deferred();
    responses.GET = () => jsonResponse({ clients: [EXISTING, second] });
    responses.DELETE = () => pending.promise;
    await render();
    const rows = () => container.querySelectorAll('ul > li');

    await click(button('削除', rows()[0]!));
    await click(button('削除する', rows()[0]!));
    await click(button('削除', rows()[1]!));
    await act(async () => {
      pending.resolve(jsonResponse({ success: true }));
    });

    expect(rows()).toHaveLength(1);
    expect(button('削除する', rows()[0]!).disabled).toBe(false);
  });

  it('削除済みのクライアントの、行の除去に成功。', async () => {
    responses.DELETE = () =>
      jsonResponse({ error: { message: '対象がありません。' } }, 404);
    await render();

    await click(button('削除'));
    await click(button('削除する'));

    expect(container.textContent).not.toContain('既存の接続');
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('入力の誤りを出すときの、前の失敗の文言の消去に成功。', async () => {
    responses.POST = () =>
      jsonResponse({ error: { message: '上限です。' } }, 409);
    await render();
    await submit('Gemini', REDIRECT_URI);

    await submit('', REDIRECT_URI);

    expect(container.textContent).not.toContain('上限です。');
  });

  it('削除の確認の、取り消しへの初期フォーカスに成功。', async () => {
    await render();

    await click(button('削除'));

    expect(document.activeElement).toBe(button('キャンセル'));
    expect(container.textContent).toContain('元に戻せません。');

    await click(button('キャンセル'));

    expect(document.activeElement).toBe(button('削除'));
  });

  it('読み込み中の、発行の停止に成功。', async () => {
    responses.GET = () => deferred().promise;
    await render();

    expect(button('クライアントIDを発行').disabled).toBe(true);
  });

  it('発行の 401 の案内を 1 か所に出すことと、削除の成功後の再開に成功。', async () => {
    responses.POST = unauthorized;
    await render();

    await submit('Gemini', REDIRECT_URI);

    expect(container.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(container.querySelector('a')?.textContent).toBe('再ログイン');
    expect(button('クライアントIDを発行').disabled).toBe(true);

    // 別のタブで再ログインした後は、削除が成功する。
    await click(button('削除'));
    await click(button('削除する'));

    expect(container.querySelector('a')).toBeNull();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(button('クライアントIDを発行').disabled).toBe(false);
  });

  it('削除の 401 での、再ログインの案内に成功。', async () => {
    responses.DELETE = unauthorized;
    await render();

    await click(button('削除'));
    await click(button('削除する'));

    expect(container.querySelector('a')?.textContent).toBe('再ログイン');
    expect(container.textContent).toContain('既存の接続');
  });

  it('発行の失敗の文言の表示と、入力の保持に成功。', async () => {
    responses.POST = () =>
      jsonResponse({ error: { message: '発行できるのは10件までです。' } }, 409);
    await render();

    await submit('Gemini', REDIRECT_URI);

    expect(container.textContent).toContain('発行できるのは10件までです。');
    expect(input('名前').value).toBe('Gemini');
    expect(dialog()).toBeNull();
  });

  it('確認の後の削除に成功。', async () => {
    await render();

    await click(button('削除'));
    await click(button('キャンセル'));
    expect(calls('DELETE')).toHaveLength(0);

    await click(button('削除'));
    await click(button('削除する'));

    expect(calls('DELETE')[0]![0]).toBe(`${CLIENTS_URL}/pmd_oci_existing`);
    expect(container.textContent).not.toContain('既存の接続');
    expect(container.textContent).toContain(
      '発行済みのクライアントはありません。',
    );
  });

  it('削除の失敗の表示と、一覧の保持に成功。', async () => {
    responses.DELETE = () =>
      jsonResponse({ error: { message: '削除に失敗しました。' } }, 500);
    await render();

    await click(button('削除'));
    await click(button('削除する'));

    expect(container.textContent).toContain('削除に失敗しました。');
    expect(container.textContent).toContain('既存の接続');
  });

  it('一覧の取得の失敗からの再試行に成功。', async () => {
    responses.GET = () => jsonResponse({ error: { message: '失敗。' } }, 500);
    await render();

    expect(container.textContent).toContain('一覧を表示できません。');
    expect(container.textContent).not.toContain(
      '発行済みのクライアントはありません。',
    );

    responses.GET = () => jsonResponse({ clients: [EXISTING] });
    await click(button('再試行'));

    expect(container.textContent).toContain('既存の接続');
  });

  it('一覧が無い状態で発行した後の、取り直しに成功。', async () => {
    responses.GET = () => jsonResponse({ error: { message: '失敗。' } }, 500);
    await render();
    responses.GET = () => jsonResponse({ clients: [EXISTING] });

    await submit('Gemini', REDIRECT_URI);

    expect(calls('GET')).toHaveLength(2);
    expect(container.textContent).toContain('既存の接続');
  });

  it('セッション切れでの再ログインの案内と、発行の停止に成功。', async () => {
    window.history.replaceState(null, '', '/my?tab=tokens');
    responses.GET = unauthorized;
    await render({ ...USER, provider: 'discord' });

    const link = container.querySelector('a')!;
    expect(link.textContent).toBe('再ログイン');
    const href = new URL(link.href);
    expect(href.pathname).toBe('/api/auth/discord');
    expect(href.searchParams.get('return_to')).toBe('/my?tab=tokens');
    expect(button('クライアントIDを発行').disabled).toBe(true);
  });

  it('欄のフォーカスでの、全選択と先頭側の表示に成功。', async () => {
    await render();
    const field = input('MCPサーバーのURL');
    field.scrollLeft = 100;

    await act(async () => {
      field.focus();
    });

    expect(field.scrollLeft).toBe(0);
    expect([field.selectionStart, field.selectionEnd]).toEqual([
      0,
      field.value.length,
    ]);
  });

  it('URL のコピーと、失敗した場合の案内に成功。', async () => {
    const writeText = vi.fn().mockResolvedValueOnce(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    await render();

    await click(button('コピー'));
    expect(writeText).toHaveBeenCalledWith(`${BASE}/api/mcp`);
    expect(container.textContent).toContain('コピー完了');
    expect(container.textContent).toContain(
      'MCPサーバーのURLをコピーしました。',
    );

    writeText.mockRejectedValueOnce(new Error('denied'));
    await click(button('コピー'));
    expect(container.textContent).toContain('コピーに失敗しました。');
    expect(container.textContent).not.toContain('コピー完了');
  });

  /** 一覧の見出し。 */
  const listHeading = () => document.getElementById(MCP_CLIENT_LIST_ID);

  it('削除の後の、次の行と見出しへのフォーカスの移動に成功。', async () => {
    const second = { ...EXISTING, id: 'pmd_oci_second', name: '2 件目' };
    responses.GET = () => jsonResponse({ clients: [EXISTING, second] });
    await render();

    await click(button('削除'));
    await click(button('削除する'));

    expect(document.activeElement).toBe(button('削除'));
    expect(document.activeElement?.textContent).toContain('2 件目');

    await click(button('削除'));
    await click(button('削除する'));

    expect(document.activeElement).toBe(listHeading());
  });

  it('削除の失敗の後の、対象の行へのフォーカスの移動に成功。', async () => {
    responses.DELETE = () =>
      jsonResponse({ error: { message: '削除に失敗しました。' } }, 500);
    await render();

    await click(button('削除'));
    await click(button('削除する'));

    expect(document.activeElement).toBe(button('削除'));
  });

  it('発行の失敗の理由への、フォーカスの移動に成功。', async () => {
    responses.POST = () =>
      jsonResponse({ error: { message: '上限です。' } }, 409);
    await render();

    await submit('Gemini', REDIRECT_URI);

    expect(document.activeElement).toBe(
      container.querySelector('form [role="alert"]'),
    );
  });

  describe('一覧へのリンクで開いた場合', () => {
    let scrollIntoView: ReturnType<typeof vi.fn<() => void>>;

    beforeEach(() => {
      window.history.replaceState(
        null,
        '',
        `/my?tab=tokens#${MCP_CLIENT_LIST_ID}`,
      );
      scrollIntoView = vi.fn<() => void>();
      vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(
        scrollIntoView,
      );
    });

    afterEach(() => {
      window.history.replaceState(null, '', '/my?tab=tokens');
    });

    it('上の欄の読み込みを待った、1 回だけの移動に成功。', async () => {
      const renderWith = (isPositionSettled: boolean) =>
        act(async () => {
          root.render(
            <McpClientsContainer
              user={USER}
              apiBaseUrl={BASE}
              isPositionSettled={isPositionSettled}
            />,
          );
        });

      await renderWith(false);
      expect(scrollIntoView).not.toHaveBeenCalled();

      await renderWith(true);
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(document.activeElement).toBe(listHeading());

      await renderWith(false);
      await renderWith(true);
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
    });

    it('フラグメントが無い場合に、移動しないことの確認に成功。', async () => {
      window.history.replaceState(null, '', '/my?tab=tokens');

      await render();

      expect(scrollIntoView).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(document.body);
    });
  });
});
