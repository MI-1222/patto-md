// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { RowActionMenu, type RowActionMenuItem } from '../RowActionMenu';
import {
  findMenuTrigger,
  openMenu,
} from '../../../test-utils/documentActionBar';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** テストで使うメニューの項目を作る。 */
function item(
  key: string,
  extra: Partial<RowActionMenuItem> = {},
): RowActionMenuItem {
  return { key, label: key, icon: null, ...extra };
}

describe('RowActionMenu', () => {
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
    vi.restoreAllMocks();
  });

  /** メニューを描画する。 */
  async function renderMenu(
    items: readonly RowActionMenuItem[],
    align?: 'start' | 'end',
  ): Promise<void> {
    await act(async () => {
      root.render(
        <RowActionMenu
          label="操作"
          trigger={<span>⋯</span>}
          items={items}
          align={align}
        />,
      );
    });
  }

  /** 開いたメニューの要素を返す。 */
  const findMenu = () => container.querySelector<HTMLElement>('[role="menu"]');

  it('移動先を持つ項目は、リンクにする。', async () => {
    await renderMenu([item('移動', { href: '/p/abc/collab' })]);

    const [link] = await openMenu(container, '操作');

    expect(link.tagName).toBe('A');
    expect(link.getAttribute('href')).toBe('/p/abc/collab');
    expect(document.activeElement).toBe(link);
  });

  it('選べない項目は、押せず、キーの移動でも飛ばす。', async () => {
    const onSelect = vi.fn();
    await renderMenu([
      item('先頭', { isDisabled: true, onSelect }),
      item('中', { onSelect }),
      item('末尾', { onSelect }),
    ]);

    const [first, second, third] = await openMenu(container, '操作');

    expect((first as HTMLButtonElement).disabled).toBe(true);
    await act(async () => first.click());
    expect(onSelect).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(second);
    await act(async () => {
      second.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }),
      );
    });
    expect(document.activeElement).toBe(third);
  });

  it.each([
    {
      name: '右端にそろえ、画面に収まる',
      align: 'end' as const,
      wrapperLeft: 232,
      menuLeft: 20,
      width: 256,
      translate: '',
    },
    {
      name: '右端にそろえ、左にはみ出す',
      align: 'end' as const,
      wrapperLeft: 0,
      menuLeft: -30,
      width: 256,
      translate: '38px 0',
    },
    {
      name: '左端にそろえ、画面に収まる',
      align: 'start' as const,
      wrapperLeft: 20,
      menuLeft: -192,
      width: 256,
      translate: '212px 0',
    },
    {
      name: '左端にそろえると右にはみ出す',
      align: 'start' as const,
      wrapperLeft: 200,
      menuLeft: -12,
      width: 256,
      translate: '138px 0',
    },
    {
      name: '画面より広い',
      align: 'start' as const,
      wrapperLeft: 200,
      menuLeft: -156,
      width: 400,
      translate: '164px 0',
    },
  ])(
    '画面 (幅 390px) で$nameメニューの位置を決める。',
    async ({ align, wrapperLeft, menuLeft, width, translate }) => {
      vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(
        390,
      );
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
        function (this: Element) {
          const isMenu = this.getAttribute('role') === 'menu';
          return {
            left: isMenu ? menuLeft : wrapperLeft,
            width: isMenu ? width : 44,
          } as DOMRect;
        },
      );
      await renderMenu([item('項目')], align);

      await openMenu(container, '操作');

      expect(findMenu()?.style.translate ?? '').toBe(translate);
      // 位置を決める前に画面の右へはみ出さないよう、右端にそろえて置く。
      expect(findMenu()?.classList).toContain('right-0');
    },
  );

  it('リンクの項目は、Space キーでも選べる。', async () => {
    await renderMenu([item('移動', { href: '/p/abc/collab' })]);
    const [link] = await openMenu(container, '操作');
    const onClick = vi.fn((event: Event) => event.preventDefault());
    link.addEventListener('click', onClick);

    await act(async () => {
      link.dispatchEvent(
        new KeyboardEvent('keydown', { key: ' ', bubbles: true }),
      );
    });

    expect(onClick).toHaveBeenCalledTimes(1);
    expect(findMenu()).toBeNull();
  });

  it('開いたまま項目が増えたら、寄せる前の位置から計算し直す。', async () => {
    let untranslatedLeft = -30;
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(
      390,
    );
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: Element) {
        const shift = parseFloat((this as HTMLElement).style.translate) || 0;
        return { left: untranslatedLeft + shift, width: 256 } as DOMRect;
      },
    );
    await renderMenu([item('項目')]);
    await openMenu(container, '操作');
    expect(findMenu()?.style.translate).toBe('38px 0');

    untranslatedLeft = -50;
    await renderMenu([item('項目'), item('追加')]);

    expect(findMenu()?.style.translate).toBe('58px 0');
  });

  it('開いたまま処理の状態が変わったら、位置を計算し直す。', async () => {
    let wrapperLeft = 20;
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(
      1280,
    );
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: Element) {
        const isMenu = this.getAttribute('role') === 'menu';
        return {
          left: isMenu ? 100 : wrapperLeft,
          width: isMenu ? 256 : 44,
        } as DOMRect;
      },
    );
    const render = (isBusy: boolean) =>
      act(async () => {
        root.render(
          <RowActionMenu
            label="操作"
            trigger={<span>⋯</span>}
            items={[item('項目')]}
            align="start"
            isBusy={isBusy}
          />,
        );
      });
    await render(true);
    await openMenu(container, '操作');
    expect(findMenu()?.style.translate).toBe('-80px 0');

    wrapperLeft = 60;
    await render(false);

    expect(findMenu()?.style.translate).toBe('-40px 0');
  });

  it.each([
    ['下に収まれば、下に開く。', 100, ''],
    ['下に収まらなければ、上に開く。', 600, '0px -236px'],
  ])('%s', async (_label, triggerTop, expected) => {
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(
      1280,
    );
    vi.stubGlobal('innerHeight', 768);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: Element) {
        const isMenu = this.getAttribute('role') === 'menu';
        // ボタンは高さ 28px、メニューはその 4px 下に高さ 200px で開く。
        const top = isMenu ? triggerTop + 32 : triggerTop;
        const height = isMenu ? 200 : 28;
        return {
          left: 100,
          width: 256,
          top,
          height,
          bottom: top + height,
        } as DOMRect;
      },
    );
    await renderMenu([item('項目')]);
    await openMenu(container, '操作');

    expect(findMenu()?.style.translate).toBe(expected);
    vi.unstubAllGlobals();
  });

  it('補足は、押す前に読めるように表示し、項目の説明にする。', async () => {
    await renderMenu([item('整理', { description: 'フォルダへの移動' })]);

    const [first] = await openMenu(container, '操作');

    expect(first.textContent).toBe('整理');
    expect(findMenu()?.textContent).toContain('フォルダへの移動');
    expect(
      document.getElementById(first.getAttribute('aria-describedby')!)
        ?.textContent,
    ).toBe('フォルダへの移動');
  });

  it('項目は、狭い画面とタッチ端末で 44px 以上にする。', async () => {
    await renderMenu([item('項目')]);

    const [first] = await openMenu(container, '操作');

    expect(first.classList).toContain('max-sm:min-h-11');
    expect(first.classList).toContain('pointer-coarse:min-h-11');
  });

  it('開閉のボタンを押し直すと、閉じる。', async () => {
    await renderMenu([item('項目')]);
    await openMenu(container, '操作');

    await act(async () => findMenuTrigger(container, '操作')?.click());

    expect(findMenu()).toBeNull();
  });
});
