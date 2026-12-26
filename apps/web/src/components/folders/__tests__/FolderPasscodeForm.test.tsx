// @vitest-environment happy-dom
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { FolderPasscodeForm } from '../FolderPasscodeForm';
import { installFetchMock } from '../../../test-utils/fetch';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** 制御された入力欄へ、値を入れる。 */
function typeInto(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value',
  )!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('フォルダのパスコードの入力欄(`FolderPasscodeForm`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let fetchMock: ReturnType<typeof vi.fn>;
  let onUnlocked: Mock<() => void>;

  beforeEach(() => {
    container = window.document.createElement('div');
    window.document.body.appendChild(container);
    root = createRoot(container);
    fetchMock = installFetchMock();
    onUnlocked = vi.fn<() => void>();
    // 前のテストが保存した閲覧トークンの Cookie を、残さない。
    window.document.cookie =
      'patto_doc_auth_folder_folder-root-1=; Path=/; Max-Age=0';
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  /** 描画する。 */
  function render(notice: string | null = null) {
    act(() => {
      root.render(
        <FolderPasscodeForm
          title="秘密の場所"
          slug="secret"
          apiBaseUrl="https://api.example.test"
          onUnlocked={() => onUnlocked()}
          notice={notice}
        />,
      );
    });
  }

  /** 入力欄。 */
  const input = () => container.querySelector<HTMLInputElement>('input')!;
  /** 送信ボタン。 */
  const submit = () =>
    container.querySelector<HTMLButtonElement>('button[type="submit"]')!;

  it('フォルダの名前と、保護されている旨を出す。', () => {
    render();
    expect(container.querySelector('h1')?.textContent).toBe('秘密の場所');
    expect(container.textContent).toContain('パスコードで保護されています。');
  });

  it('区切りの無い長いフォルダの名前を、カードの幅で折り返す。', () => {
    render();
    expect(container.querySelector('h1')?.classList).toContain('wrap-anywhere');
  });

  it('入力が空の間は、送信できない。', () => {
    render();
    expect(submit().disabled).toBe(true);
    typeInto(input(), '   ');
    expect(submit().disabled).toBe(true);
    typeInto(input(), 'abcd');
    expect(submit().disabled).toBe(false);
  });

  it('パスコードを隠し、ボタンで表示を切り替える。', () => {
    render();
    expect(input().type).toBe('password');
    const toggle = container.querySelector<HTMLButtonElement>(
      'button[aria-label="パスコードを表示"]',
    )!;
    act(() => toggle.click());
    expect(input().type).toBe('text');
  });

  it('前後の空白を除いて照合し、成功したら通知する。', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ success: true }), { status: 200 }),
    );
    render();
    typeInto(input(), '  abcd  ');
    await act(async () => {
      submit().click();
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(
      'https://api.example.test/api/folders/secret/verify-passcode',
    );
    expect(JSON.parse(init.body)).toEqual({ passcode: 'abcd' });
    expect(init.credentials).toBe('include');
    expect(onUnlocked).toHaveBeenCalledTimes(1);
  });

  it('成功したら、別オリジンの API の Cookie が届かない SSR のため、Web 側の Cookie に閲覧トークンを保存する。', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          token: 'header.payload.signature',
          folderId: 'folder-root-1',
        }),
        { status: 200 },
      ),
    );
    render();
    typeInto(input(), 'abcd');
    await act(async () => {
      submit().click();
    });
    expect(window.document.cookie).toContain(
      'patto_doc_auth_folder_folder-root-1=header.payload.signature',
    );
    expect(onUnlocked).toHaveBeenCalledTimes(1);
  });

  it('フォルダの ID が無い応答 (旧 API) では、Cookie を保存せず、通知だけを行う。', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({ success: true, token: 'header.payload.signature' }),
        { status: 200 },
      ),
    );
    render();
    typeInto(input(), 'abcd');
    await act(async () => {
      submit().click();
    });
    expect(window.document.cookie).not.toContain('patto_doc_auth_folder_');
    expect(onUnlocked).toHaveBeenCalledTimes(1);
  });

  it('不一致のときは、API の理由を出し、通知しない。', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({ error: { message: 'パスコードが一致しません。' } }),
        { status: 401 },
      ),
    );
    render();
    typeInto(input(), 'abcd');
    // 照合中に入力欄が無効になり、フォーカスが失われた状態にする。
    input().blur();
    await act(async () => {
      submit().click();
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      'パスコードが一致しません。',
    );
    expect(onUnlocked).not.toHaveBeenCalled();
    expect(input().disabled).toBe(false);
    expect(document.activeElement).toBe(input());
  });

  it('保護が解かれたフォルダは 400 で返るため、エラーを出さず、取り直しのために通知する。', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          error: { message: 'このフォルダはパスコードで保護されていません。' },
        }),
        { status: 400 },
      ),
    );
    render();
    typeInto(input(), 'abcd');
    await act(async () => {
      submit().click();
    });
    expect(onUnlocked).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(input().disabled).toBe(false);
  });

  it('400 以外の失敗は、通知しない。', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: { message: '回数超過' } }), {
        status: 429,
      }),
    );
    render();
    typeInto(input(), 'abcd');
    await act(async () => {
      submit().click();
    });
    expect(onUnlocked).not.toHaveBeenCalled();
  });

  it('接続に失敗したときも、理由を出す。', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));
    render();
    typeInto(input(), 'abcd');
    await act(async () => {
      submit().click();
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      '接続に失敗しました',
    );
  });

  it('照合中は、重ねて送信しない。', async () => {
    let finish!: (response: Response) => void;
    fetchMock.mockReturnValue(
      new Promise<Response>((resolve) => (finish = resolve)),
    );
    render();
    typeInto(input(), 'abcd');
    act(() => {
      submit().click();
    });
    expect(submit().textContent).toBe('照合中...');
    act(() => {
      container
        .querySelector('form')!
        .dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        );
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => finish(new Response('{}', { status: 200 })));
  });

  it('認証が保たれなかった旨の案内を、渡されたときに出す。', () => {
    render('保存できなかった可能性があります。');
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      '保存できなかった可能性があります。',
    );
  });
});
