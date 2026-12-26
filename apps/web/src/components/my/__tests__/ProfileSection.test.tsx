// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ProfileSection } from '../ProfileSection';
import { installFetchMock, jsonResponse } from '../../../test-utils/fetch';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const BASE = 'http://localhost:8787';

describe('表示名の編集欄(`ProfileSection`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    fetchMock = installFetchMock();
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  /** 描画し、取得の完了まで待つ。 */
  async function render() {
    await act(async () => {
      root.render(<ProfileSection apiBaseUrl={BASE} />);
    });
  }

  const input = () => container.querySelector('input') as HTMLInputElement;
  const buttons = () => [...container.querySelectorAll('button')];
  const button = (label: string) =>
    buttons().find((b) => b.textContent?.includes(label)) as
      HTMLButtonElement | undefined;

  /** 入力欄へ値を入れる (React の変更の検知を通す)。 */
  async function type(value: string) {
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!;
      setter.call(input(), value);
      input().dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  it('保存済みの表示名を、入力欄に表示する。', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ displayName: '山田' }));

    await render();

    expect(input().value).toBe('山田');
    expect(button('設定を消す')).toBeDefined();
  });

  it('未設定なら入力欄は空で、「設定を消す」は出さない。', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ displayName: null }));

    await render();

    expect(input().value).toBe('');
    expect(button('設定を消す')).toBeUndefined();
    expect(button('保存')!.disabled).toBe(true);
  });

  it('未ログイン (401) の場合は、何も表示しない。', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ error: { message: '要ログイン' } }, 401),
    );

    await render();

    expect(container.innerHTML).toBe('');
  });

  it('取得に失敗した場合は、エラーと再試行を表示し、再試行で入力欄が出る。', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: { message: '失敗' } }, 500),
    );

    await render();
    expect(container.textContent).toContain('表示名の取得に失敗しました。');
    expect(input()).toBeNull();

    fetchMock.mockResolvedValueOnce(jsonResponse({ displayName: '花子' }));
    await act(async () => {
      button('再試行')!.click();
    });

    expect(input().value).toBe('花子');
  });

  it('入力を変えると保存でき、保存後は整えられた値と完了の文言を表示する。', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ displayName: null }));
    await render();
    await type('  山田   太郎 ');
    expect(button('保存')!.disabled).toBe(false);

    fetchMock.mockResolvedValueOnce(jsonResponse({ displayName: '山田 太郎' }));
    await act(async () => {
      button('保存')!.click();
    });

    const [, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
    expect(init.method).toBe('PUT');
    expect(JSON.parse(String(init.body))).toEqual({
      displayName: '  山田   太郎 ',
    });
    expect(input().value).toBe('山田 太郎');
    expect(container.textContent).toContain('表示名を保存しました。');
    expect(button('保存')!.disabled).toBe(true);
  });

  it('保存済みと同じ値、空、使えない文字の場合は、保存できない。使えない文字には理由を出す。', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ displayName: '山田' }));
    await render();
    expect(button('保存')!.disabled).toBe(true);

    await type('');
    expect(button('保存')!.disabled).toBe(true);

    await type('a' + String.fromCharCode(0x202e) + 'b');
    expect(button('保存')!.disabled).toBe(true);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      '使えない文字',
    );
    expect(input().getAttribute('aria-invalid')).toBe('true');
  });

  it('保存に失敗した場合は、サーバーの文言を表示し、入力を残す。', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ displayName: null }));
    await render();
    await type('山田');

    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: { message: '回数の上限を超えました。' } }, 429),
    );
    await act(async () => {
      button('保存')!.click();
    });

    expect(container.textContent).toContain('回数の上限を超えました。');
    expect(input().value).toBe('山田');
    expect(button('保存')!.disabled).toBe(false);
  });

  it('保存済みと空白の違いだけの入力は、保存できない。', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ displayName: '山田 太郎' }));
    await render();

    await type('  山田   太郎 ');

    expect(button('保存')!.disabled).toBe(true);
  });

  it('保存時にセッションが切れていた場合は、再ログインを促す。', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ displayName: null }));
    await render();
    await type('山田');

    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: { message: '要ログイン' } }, 401),
    );
    await act(async () => {
      button('保存')!.click();
    });

    expect(container.textContent).toContain('再度ログインしてください。');
    expect(container.textContent).not.toContain('要ログイン');
  });

  it('保存中も入力欄は無効にならず (フォーカスを保つため)、書き換えできない。', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ displayName: null }));
    await render();
    await type('山田');

    let resolveSave: (response: Response) => void = () => {};
    fetchMock.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        resolveSave = resolve;
      }),
    );
    await act(async () => {
      button('保存')!.click();
    });
    expect(input().disabled).toBe(false);
    expect(input().readOnly).toBe(true);

    await act(async () => {
      resolveSave(jsonResponse({ displayName: '山田' }));
    });
    expect(input().readOnly).toBe(false);
  });

  it('「設定を消す」は `null` を送り、入力欄を空に戻す。', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ displayName: '山田' }));
    await render();

    fetchMock.mockResolvedValueOnce(jsonResponse({ displayName: null }));
    await act(async () => {
      button('設定を消す')!.click();
    });

    const [, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ displayName: null });
    expect(input().value).toBe('');
    expect(container.textContent).toContain('表示名の設定を消しました。');
    expect(button('設定を消す')).toBeUndefined();
  });

  it('「保存」は、押せない間も目立たない副ボタンにする。', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ displayName: null }));

    await render();

    expect(button('保存')!.className).not.toContain('bg-primary');
  });

  it.each([
    { label: '保存', displayName: '花子' },
    { label: '設定を消す', displayName: null },
  ])(
    '「$label」の後は、表示名の欄へフォーカスを移す。',
    async ({ label, displayName }) => {
      fetchMock.mockResolvedValueOnce(jsonResponse({ displayName: '山田' }));
      await render();
      await type('花子');
      fetchMock.mockImplementationOnce(async () => {
        // 送信中に無効になったボタンから、フォーカスが外れるブラウザの動きを再現する。
        (document.activeElement as HTMLElement).blur();
        return jsonResponse({ displayName });
      });

      await act(async () => {
        button(label)!.focus();
        button(label)!.click();
      });

      expect(document.activeElement).toBe(input());
    },
  );

  it('保存でログインが切れていれば、理由と、ログイン中だったサービスへの「再ログイン」を出す。', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ displayName: null }));
    await act(async () => {
      root.render(
        <ProfileSection
          apiBaseUrl={BASE}
          user={{
            provider: 'discord',
            providerUserId: '1',
            username: 'tester',
            avatarUrl: null,
          }}
        />,
      );
    });
    await type('花子');
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: { message: '要ログイン' } }, 401),
    );

    await act(async () => {
      button('保存')!.click();
    });

    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'セッションの有効期限が切れました',
    );
    const link = container.querySelector('a');
    expect(link?.textContent).toBe('再ログイン');
    expect(link?.getAttribute('href')).toContain('/api/auth/discord?');
    expect(input().value).toBe('花子');
  });
});
