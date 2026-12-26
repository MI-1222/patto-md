// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { FolderToolbar, type FolderToolbarProps } from '../FolderToolbar';
import { EMPTY_TAG_FILTER } from '../../../../lib/documents/tagFilter';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('フォルダの中身のツールバー(`FolderToolbar`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let props: FolderToolbarProps;

  beforeEach(() => {
    container = window.document.createElement('div');
    window.document.body.appendChild(container);
    root = createRoot(container);
    props = {
      tagFilter: EMPTY_TAG_FILTER,
      onOpenTagFilter: vi.fn(),
      onChangeTagFilter: vi.fn(),
      searchQuery: '',
      onSubmitSearch: vi.fn(),
      includeDescendants: false,
      onChangeIncludeDescendants: vi.fn(),
    };
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  /** 描画する。 */
  function render(overrides: Partial<FolderToolbarProps> = {}) {
    props = { ...props, ...overrides };
    act(() => {
      root.render(<FolderToolbar {...props} />);
    });
  }

  /** 名前でボタンを探す。 */
  function button(label: string): HTMLButtonElement {
    const found =
      container.querySelector<HTMLButtonElement>(
        `button[aria-label="${label}"]`,
      ) ??
      [...container.querySelectorAll('button')].find(
        (b) => b.textContent === label,
      );
    if (!found) throw new Error(`ボタン ${label} が見つかりません。`);
    return found;
  }

  it('絞り込んでいないときは、選択数を出さず、チップの行も出さない。', () => {
    render();
    const filter = button('タグで絞り込む');
    expect(filter.textContent).toBe('');
    expect(container.textContent).not.toContain('絞り込みを解除');
  });

  it('絞り込みのボタンを押すと、モーダルを開く。', () => {
    render();
    act(() => button('タグで絞り込む').click());
    expect(props.onOpenTagFilter).toHaveBeenCalledTimes(1);
  });

  it('タグを選んでいるときは、選択数をボタンに添え、チップの行を出す。', () => {
    render({ tagFilter: { chips: ['go', 'rust'], expression: '' } });
    const filter = button('タグで絞り込む(2 件選択中)');
    expect(filter.textContent).toBe('2');
    expect(button('タグ go を外す')).toBeDefined();
    expect(button('タグ rust を外す')).toBeDefined();
  });

  it('式で絞り込んでいるときは、1 件として数え、式全体を 1 つのチップにする。', () => {
    render({ tagFilter: { chips: [], expression: 'go | rust' } });
    expect(button('タグで絞り込む(1 件選択中)').textContent).toBe('1');
    expect(button('式 go | rust を外す')).toBeDefined();
  });

  it('チップを外すと、残りのタグで絞り込みを更新し、解除すると空にする。', () => {
    render({ tagFilter: { chips: ['go', 'rust'], expression: '' } });
    act(() => button('タグ go を外す').click());
    expect(props.onChangeTagFilter).toHaveBeenLastCalledWith({
      chips: ['rust'],
      expression: '',
    });
    act(() => button('絞り込みを解除').click());
    expect(props.onChangeTagFilter).toHaveBeenLastCalledWith(EMPTY_TAG_FILTER);
  });

  it('範囲の切り替えは、現在の範囲を押下状態で示し、押すと切り替える。', () => {
    render();
    expect(button('このフォルダ').getAttribute('aria-pressed')).toBe('true');
    expect(button('下の階層もまとめて').getAttribute('aria-pressed')).toBe(
      'false',
    );
    act(() => button('下の階層もまとめて').click());
    expect(props.onChangeIncludeDescendants).toHaveBeenCalledWith(true);

    render({ includeDescendants: true });
    expect(button('下の階層もまとめて').getAttribute('aria-pressed')).toBe(
      'true',
    );
    act(() => button('このフォルダ').click());
    expect(props.onChangeIncludeDescendants).toHaveBeenLastCalledWith(false);
  });

  describe('題名の検索', () => {
    /** 検索欄へ文字を入力する。 */
    function type(value: string) {
      const input = container.querySelector<HTMLInputElement>(
        'input[aria-label="タイトルで検索"]',
      );
      if (!input) throw new Error('検索欄が見つかりません。');
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )?.set;
      act(() => {
        setter?.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    }

    /** 検索欄のフォームを送信する(Enter と検索ボタンの押下は、どちらもこの送信になる)。 */
    function submit() {
      const form = container.querySelector('form[role="search"]');
      if (!form) throw new Error('検索のフォームが見つかりません。');
      act(() => {
        form.dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        );
      });
    }

    it('入力しただけでは検索を実行せず、送信すると前後の空白を除いて渡す。', () => {
      render();
      type('  設計 ');
      expect(props.onSubmitSearch).not.toHaveBeenCalled();
      submit();
      expect(props.onSubmitSearch).toHaveBeenCalledTimes(1);
      expect(props.onSubmitSearch).toHaveBeenCalledWith('設計');
    });

    it('検索ボタンは、送信のボタンである。', () => {
      render();
      expect(button('検索').type).toBe('submit');
    });

    it('空のまま送信すると、解除として空文字を渡す。', () => {
      render({ searchQuery: '設計' });
      type('');
      submit();
      expect(props.onSubmitSearch).toHaveBeenCalledWith('');
    });

    it('入力欄に、文字数の上限を付ける。', () => {
      render();
      const input = container.querySelector<HTMLInputElement>(
        'input[aria-label="タイトルで検索"]',
      );
      expect(input?.maxLength).toBe(100);
    });

    it('検索中は、検索語のチップを出し、押すと解除として空文字を渡す。', () => {
      render({ searchQuery: '設計' });
      expect(container.textContent).toContain('タイトル: 設計');
      act(() => button('タイトル「設計」の検索を解除').click());
      expect(props.onSubmitSearch).toHaveBeenLastCalledWith('');
    });

    it('検索していないときは、検索語のチップを出さない。', () => {
      render();
      expect(container.textContent).not.toContain('タイトル:');
    });

    it('実行中の検索語が外から変わったら、入力欄も合わせる。', () => {
      render({ searchQuery: '設計' });
      const input = () =>
        container.querySelector<HTMLInputElement>(
          'input[aria-label="タイトルで検索"]',
        );
      expect(input()?.value).toBe('設計');
      render({ searchQuery: '' });
      expect(input()?.value).toBe('');
    });

    it('入力の途中で実行中の検索語が変わったら、入力を捨てて新しい検索語にする。', () => {
      render({ searchQuery: '設計' });
      const input = () =>
        container.querySelector<HTMLInputElement>(
          'input[aria-label="タイトルで検索"]',
        );
      type('入力中');
      // 検索語が変わらない再描画では、入力を保つ。
      render({ searchQuery: '設計' });
      expect(input()?.value).toBe('入力中');
      render({ searchQuery: '仕様' });
      expect(input()?.value).toBe('仕様');
    });
  });

  describe('チップを外した後のフォーカス', () => {
    /** チップにフォーカスを置いてから押し、外した後の状態で描画し直す。 */
    const press = (label: string, next: Partial<FolderToolbarProps>) => {
      const chip = button(label);
      chip.focus();
      act(() => {
        chip.click();
        root.render(<FolderToolbar {...props} {...next} />);
      });
    };

    it('次のチップがあれば、そのチップへ移す。', () => {
      render({ tagFilter: { chips: ['go', 'rust'], expression: '' } });
      press('タグ go を外す', {
        tagFilter: { chips: ['rust'], expression: '' },
      });
      expect(document.activeElement).toBe(button('タグ rust を外す'));
    });

    it('次のチップが無ければ、タグの絞り込みのボタンへ移す。', () => {
      render({ tagFilter: { chips: ['go'], expression: '' } });
      press('タグ go を外す', { tagFilter: EMPTY_TAG_FILTER });
      expect(document.activeElement).toBe(button('タグで絞り込む'));
    });

    it('検索語のチップでは、検索の欄へ移す。', () => {
      render({ searchQuery: '設計' });
      press('タイトル「設計」の検索を解除', { searchQuery: '' });
      expect(document.activeElement?.getAttribute('aria-label')).toBe(
        'タイトルで検索',
      );
    });
  });
});
