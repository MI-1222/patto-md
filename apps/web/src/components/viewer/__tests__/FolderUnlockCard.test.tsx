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
import { FolderUnlockCard } from '../FolderUnlockCard';
import {
  reloadAfterUnlock,
  UNLOCK_NOT_KEPT_MESSAGE,
} from '../../../lib/viewer/unlockAttempt';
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

describe('保護されたフォルダ内の文書の解錠画面(`FolderUnlockCard`)', () => {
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
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  /** 描画する。 */
  function render() {
    act(() => {
      root.render(
        <FolderUnlockCard
          folderSlug="secret"
          folderTitle="秘密の場所"
          apiBaseUrl="https://api.example.test"
          onUnlocked={() => onUnlocked()}
        />,
      );
    });
  }

  it('文書がパスコードで保護されたフォルダにある旨と、フォルダの名前を出す。', () => {
    render();

    expect(container.textContent).toContain('秘密の場所');
    expect(container.textContent).toContain(
      'この文書は、パスコードで保護されたフォルダにあります。',
    );
    expect(container.querySelector('input')).not.toBeNull();
  });

  it('照合に成功して読み直しても保護されたままなら、理由を出す。', () => {
    vi.spyOn(window.location, 'reload').mockImplementation(() => {});
    reloadAfterUnlock();

    render();

    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      UNLOCK_NOT_KEPT_MESSAGE,
    );
  });

  it('パスコードを、文書ではなくフォルダの照合 API へ送り、成功したら呼び出し側へ知らせる。', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ success: true }), { status: 200 }),
    );
    render();

    typeInto(container.querySelector('input')!, 'open-sesame');
    await act(async () => {
      container
        .querySelector('form')!
        .dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        );
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'https://api.example.test/api/folders/secret/verify-passcode',
    );
    expect(init.credentials).toBe('include');
    expect(JSON.parse(String(init.body))).toEqual({ passcode: 'open-sesame' });
    expect(onUnlocked).toHaveBeenCalledTimes(1);
  });
});
