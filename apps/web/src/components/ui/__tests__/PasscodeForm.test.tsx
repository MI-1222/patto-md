// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PasscodeField, type PasscodeFieldProps } from '../PasscodeForm';

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('パスコードの入力欄 (`PasscodeField`)', () => {
  let container: HTMLDivElement;
  let root: Root;

  const render = (props: Partial<PasscodeFieldProps> = {}) =>
    act(async () => {
      root.render(
        <PasscodeField
          id="passcode"
          value="secret"
          onChange={() => {}}
          disabled={false}
          {...props}
        />,
      );
    });
  const input = () => container.querySelector<HTMLInputElement>('#passcode')!;
  const toggle = () => container.querySelector('button')!;

  beforeEach(() => {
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

  it('切り替えボタンで、表示と非表示を切り替え、ボタンの名前も変える。', async () => {
    await render();
    expect(input().type).toBe('password');
    expect(toggle().getAttribute('aria-label')).toBe('パスコードを表示');

    await act(async () => toggle().click());

    expect(input().type).toBe('text');
    expect(toggle().getAttribute('aria-label')).toBe('パスコードを隠す');
  });

  it('既定では、切り替えボタンを Tab キーの移動先にし、`autocomplete` を付けない。', async () => {
    await render();

    expect(toggle().hasAttribute('tabindex')).toBe(false);
    expect(input().hasAttribute('autocomplete')).toBe(false);
  });

  it('指定すると、`autocomplete` を付ける。', async () => {
    await render({ autoComplete: 'off' });

    expect(input().getAttribute('autocomplete')).toBe('off');
  });

  it('切り替えボタンは、狭い画面とタッチ端末で 44px 四方にする。', async () => {
    await render();

    expect([...toggle().classList]).toEqual(
      expect.arrayContaining(['max-sm:size-11', 'pointer-coarse:size-11']),
    );
  });
});
