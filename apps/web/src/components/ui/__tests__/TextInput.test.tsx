// @vitest-environment happy-dom
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TextInput } from '../TextInput';
import { TEXT_INPUT_CLASS } from '../classes';

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('共通の入力欄 (`TextInput`)', () => {
  let container: HTMLDivElement;
  let root: Root;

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

  /** 描画した入力欄を返す。 */
  async function render(element: React.ReactElement) {
    await act(async () => {
      root.render(element);
    });
    const input = container.querySelector('input');
    if (!input) {
      throw new Error('入力欄がありません。');
    }
    return input;
  }

  it('`type`、値、`ref`、読み上げの属性を、入力欄へ渡す。', async () => {
    const ref = createRef<HTMLInputElement>();
    const input = await render(
      <TextInput
        ref={ref}
        type="password"
        aria-label="パスコード"
        aria-invalid
        defaultValue="abc"
      />,
    );

    expect(input.type).toBe('password');
    expect(input.value).toBe('abc');
    expect(input.getAttribute('aria-label')).toBe('パスコード');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(ref.current).toBe(input);
  });

  it('入力の変化を、呼び出し側へ知らせる。', async () => {
    const onChange = vi.fn();
    const input = await render(<TextInput onChange={onChange} />);

    await act(async () => {
      // React が値の変化を検出できるよう、要素の本来の setter で値を入れる。
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )?.set?.call(input, 'a');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });

    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('呼び出し側のクラスは、共通のクラスに足す。', async () => {
    const input = await render(<TextInput className="mt-1.5" />);

    expect(input.className).toBe(`${TEXT_INPUT_CLASS} mt-1.5`);
  });

  it('クラスを指定しない場合は、共通のクラスだけにする。', async () => {
    const input = await render(<TextInput />);

    expect(input.className).toBe(TEXT_INPUT_CLASS);
  });

  it('色、角丸、状態を、役割の名前で指定する。', () => {
    const classes = TEXT_INPUT_CLASS.split(' ');

    expect(classes).toEqual(
      expect.arrayContaining([
        // 幅は親の要素に合わせる。
        'w-full',
        'px-3',
        'py-2',
        'text-sm',
        'rounded-control',
        'border',
        'border-line-strong',
        'bg-surface',
        'text-fg',
        'placeholder:text-fg-subtle',
        'outline-focus',
        'focus-visible:outline-2',
        'focus-visible:outline-offset-2',
        'max-sm:min-h-11',
        'pointer-coarse:min-h-11',
        'aria-invalid:border-danger',
        'disabled:cursor-not-allowed',
        'disabled:bg-surface-strong',
        'disabled:text-fg-subtle',
      ]),
    );
    expect(classes.filter((name) => /^focus:/.test(name))).toEqual([]);
    // 枠の線の種類を消す指定があると、フォーカスの枠が出ない。
    expect(classes.filter((name) => name.includes('outline-none'))).toEqual([]);
  });
});
