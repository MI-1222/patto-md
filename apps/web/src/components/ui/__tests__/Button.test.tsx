// @vitest-environment happy-dom
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Button, type ButtonVariant } from '../Button';
import { buttonClass } from '../classes';

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const VARIANTS: ButtonVariant[] = ['primary', 'secondary', 'danger', 'text'];

describe('共通のボタン (`Button`)', () => {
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

  /** 描画したボタンを返す。 */
  async function render(element: React.ReactElement) {
    await act(async () => {
      root.render(element);
    });
    const button = container.querySelector('button');
    if (!button) {
      throw new Error('ボタンがありません。');
    }
    return button;
  }

  it('既定では `type="button"` にして、フォームを送信しない。', async () => {
    const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
    const button = await render(
      <form onSubmit={onSubmit}>
        <Button variant="secondary">閉じる</Button>
      </form>,
    );

    await act(async () => {
      button.click();
    });

    expect(button.type).toBe('button');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('`type`、イベント、`ref`、その他の属性を、ボタンへ渡す。', async () => {
    const ref = createRef<HTMLButtonElement>();
    const onClick = vi.fn();
    const button = await render(
      <Button
        variant="primary"
        type="submit"
        aria-label="公開する"
        ref={ref}
        onClick={onClick}
      >
        公開
      </Button>,
    );

    await act(async () => {
      button.click();
    });

    expect(button.type).toBe('submit');
    expect(button.getAttribute('aria-label')).toBe('公開する');
    expect(ref.current).toBe(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('押せないボタンは、操作を受け付けない。', async () => {
    const onClick = vi.fn();
    const button = await render(
      <Button variant="primary" disabled onClick={onClick}>
        公開
      </Button>,
    );

    await act(async () => {
      button.click();
    });

    expect(button.disabled).toBe(true);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('呼び出し側のクラスは、種類のクラスに足す。', async () => {
    const button = await render(
      <Button variant="danger" className="w-full">
        削除
      </Button>,
    );

    expect(button.className).toBe(buttonClass('danger', 'w-full'));
    expect(button.classList.contains('w-full')).toBe(true);
    expect(button.classList.contains('bg-danger-solid')).toBe(true);
  });

  it.each(VARIANTS)(
    '`%s` の指定を、ボタンのクラスにする。',
    async (variant) => {
      const button = await render(<Button variant={variant}>操作</Button>);

      expect(button.className).toBe(buttonClass(variant));
    },
  );
});

describe('共通のボタンのクラス (`buttonClass`)', () => {
  it.each([
    [
      'primary',
      [
        'border-transparent',
        'bg-primary',
        'px-4',
        'text-white',
        'not-disabled:hover:bg-primary-hover',
        'disabled:bg-surface-strong',
      ],
    ],
    [
      'secondary',
      [
        'border-line-strong',
        'bg-surface',
        'px-4',
        'text-fg',
        'not-disabled:hover:bg-surface-strong',
        'disabled:bg-surface-strong',
      ],
    ],
    [
      'danger',
      [
        'border-transparent',
        'bg-danger-solid',
        'px-4',
        'text-white',
        'not-disabled:hover:bg-danger-solid-hover',
        'disabled:bg-surface-strong',
      ],
    ],
    [
      'text',
      [
        'border-transparent',
        'text-fg',
        'px-2',
        'not-disabled:hover:bg-surface-strong',
      ],
    ],
  ] as const)(
    '`%s` の色と左右の余白を、役割の名前で指定する。',
    (variant, expected) => {
      // 種類ごとに違う指定だけを、過不足なく比べる。
      const common = new Set(
        buttonClass('primary')
          .split(' ')
          .filter((name) =>
            VARIANTS.every((other) =>
              buttonClass(other).split(' ').includes(name),
            ),
          ),
      );
      const own = buttonClass(variant)
        .split(' ')
        .filter((name) => !common.has(name));

      expect(own.sort()).toEqual([...expected].sort());
    },
  );

  it.each(VARIANTS)('`%s` は、形と状態の指定を持つ。', (variant) => {
    const classes = buttonClass(variant).split(' ');

    expect(classes).toEqual(
      expect.arrayContaining([
        // 高さがそろうよう、枠線の無い種類も透明の枠を持つ。
        'border',
        'rounded-control',
        // 狭い画面で文字を折り返さず、flex の行でも縮めない。
        'whitespace-nowrap',
        'shrink-0',
        // 640px 未満とタッチ端末では、押せる範囲を 44px 以上にする。
        'max-sm:min-h-11',
        'pointer-coarse:min-h-11',
        'max-sm:min-w-11',
        'pointer-coarse:min-w-11',
        // 枠の色は常に指定し、フォーカス時に色が遷移して見えないようにする。
        'outline-focus',
        'focus-visible:outline-2',
        'focus-visible:outline-offset-2',
        'disabled:cursor-not-allowed',
        'disabled:text-fg-subtle',
      ]),
    );
    expect(classes.filter((name) => /^focus:/.test(name))).toEqual([]);
    expect(classes.filter((name) => name.includes('opacity'))).toEqual([]);
    expect(classes).not.toContain('undefined');
  });
});
