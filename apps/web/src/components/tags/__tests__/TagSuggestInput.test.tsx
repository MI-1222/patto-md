// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { TagSuggestInput } from '../TagSuggestInput';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const CANDIDATES = ['設計', '設計書', '運用', 'design', 'api'];

/** 値を state に持つ、検査用の親。 */
function Harness({
  initial = '',
  onFocusRequest,
  onSubmit,
  disabled,
  invalid,
}: {
  initial?: string;
  onFocusRequest?: () => void;
  onSubmit?: () => void;
  disabled?: boolean;
  invalid?: boolean;
}) {
  const [value, setValue] = useState(initial);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit?.();
      }}
    >
      <TagSuggestInput
        id="tags"
        value={value}
        onChange={setValue}
        candidates={CANDIDATES}
        onFocusRequest={onFocusRequest}
        disabled={disabled}
        invalid={invalid}
        describedBy="tags-help"
      />
    </form>
  );
}

describe('タグの候補つきの入力欄 (`TagSuggestInput`)', () => {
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

  /** 入力欄を取得する。 */
  function input(): HTMLInputElement {
    return container.querySelector<HTMLInputElement>('#tags')!;
  }

  /** 表示中の候補の文字列を返す。 */
  function options(): string[] {
    return Array.from(container.querySelectorAll('[role="option"]')).map(
      (option) => option.textContent ?? '',
    );
  }

  /** 入力欄に文字を入力する。カーソルは末尾に置く。 */
  async function type(value: string) {
    await act(async () => {
      input().focus();
    });
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!;
      setter.call(input(), value);
      input().setSelectionRange(value.length, value.length);
      input().dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  /** キーを押す。 */
  async function press(key: string, init: KeyboardEventInit = {}) {
    const event = new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
      ...init,
    });
    await act(async () => {
      input().dispatchEvent(event);
    });
    return event;
  }

  it('入力した文字に合う候補を、入力欄の下に出す。', async () => {
    await act(async () => {
      root.render(<Harness />);
    });
    await type('設');

    expect(options()).toEqual(['設計', '設計書']);
    expect(input().getAttribute('aria-expanded')).toBe('true');
  });

  it('何も入力していないときと、一致が無いときは、候補を出さない。', async () => {
    await act(async () => {
      root.render(<Harness />);
    });
    await type('');
    expect(options()).toEqual([]);

    await type('zzz');
    expect(options()).toEqual([]);
    expect(input().getAttribute('aria-expanded')).toBe('false');
  });

  it('入力済みのタグは、候補に出さない。', async () => {
    await act(async () => {
      root.render(<Harness />);
    });
    await type('設計書 設');

    expect(options()).toEqual(['設計']);
  });

  it('フォーカスが入ったときに、候補の取得を求める。', async () => {
    const onFocusRequest = vi.fn();
    await act(async () => {
      root.render(<Harness onFocusRequest={onFocusRequest} />);
    });
    await act(async () => {
      input().focus();
    });

    expect(onFocusRequest).toHaveBeenCalledTimes(1);
  });

  it('候補をクリックすると、入力中の語が候補に置き換わる。', async () => {
    await act(async () => {
      root.render(<Harness />);
    });
    await type('設計書 運');
    await act(async () => {
      container
        .querySelector<HTMLElement>('[role="option"]')!
        .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(input().value).toBe('設計書 運用 ');
    expect(options()).toEqual([]);
  });

  it('矢印キーで選んで、Enter で確定する。フォームは送信しない。', async () => {
    const onSubmit = vi.fn();
    await act(async () => {
      root.render(<Harness onSubmit={onSubmit} />);
    });
    await type('設');

    await press('ArrowDown');
    expect(
      container.querySelector('[role="option"][aria-selected="true"]')
        ?.textContent,
    ).toBe('設計');
    expect(input().getAttribute('aria-activedescendant')).not.toBeNull();

    await press('ArrowDown');
    const enter = await press('Enter');

    expect(enter.defaultPrevented).toBe(true);
    expect(input().value).toBe('設計書 ');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('矢印の上で、最後の候補から選び始める。', async () => {
    await act(async () => {
      root.render(<Harness />);
    });
    await type('設');
    await press('ArrowUp');

    expect(
      container.querySelector('[role="option"][aria-selected="true"]')
        ?.textContent,
    ).toBe('設計書');
  });

  it('候補が入れ替わったら、選択を外す。', async () => {
    await act(async () => {
      root.render(<Harness />);
    });
    await type('設');
    await press('ArrowDown');
    await type('設計');

    expect(options()).toEqual(['設計書']);
    expect(
      container.querySelector('[role="option"][aria-selected="true"]'),
    ).toBeNull();
    expect(input().getAttribute('aria-activedescendant')).toBeNull();
  });

  it('候補を選んでいない Enter は、入力欄の通常の動作に任せる。', async () => {
    await act(async () => {
      root.render(<Harness />);
    });
    await type('設');
    const enter = await press('Enter');

    expect(enter.defaultPrevented).toBe(false);
    expect(input().value).toBe('設');
  });

  it('Escape で候補だけを閉じ、外側へは伝えない。', async () => {
    const outer = vi.fn();
    window.addEventListener('keydown', outer);
    try {
      await act(async () => {
        root.render(<Harness />);
      });
      await type('設');
      await press('Escape');

      expect(options()).toEqual([]);
      expect(outer).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', outer);
    }
  });

  it('候補が出ていないときの Escape は、外側へ伝える。', async () => {
    const outer = vi.fn();
    window.addEventListener('keydown', outer);
    try {
      await act(async () => {
        root.render(<Harness />);
      });
      await type('zzz');
      await press('Escape');

      expect(outer).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('keydown', outer);
    }
  });

  it('日本語の変換中の Enter は、選んでいる候補があっても確定しない。', async () => {
    await act(async () => {
      root.render(<Harness />);
    });
    await type('設');
    await press('ArrowDown');
    const enter = await press('Enter', { isComposing: true });

    expect(enter.defaultPrevented).toBe(false);
    expect(input().value).toBe('設');
    expect(options()).toEqual(['設計', '設計書']);
  });

  it('日本語の変換中の矢印キーは、候補の選択を動かさない。', async () => {
    await act(async () => {
      root.render(<Harness />);
    });
    await type('設');
    await press('ArrowDown', { isComposing: true });

    expect(
      container.querySelector('[role="option"][aria-selected="true"]'),
    ).toBeNull();
  });

  it('日本語の変換中の Escape は、候補を閉じず、外側へ伝える。', async () => {
    const outer = vi.fn();
    window.addEventListener('keydown', outer);
    try {
      await act(async () => {
        root.render(<Harness />);
      });
      await type('設');
      await press('Escape', { isComposing: true });

      expect(options()).toEqual(['設計', '設計書']);
      expect(outer).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('keydown', outer);
    }
  });

  /** 日本語の変換の開始か終了のイベントを送る。 */
  async function composition(kind: 'compositionstart' | 'compositionend') {
    await act(async () => {
      input().dispatchEvent(new CompositionEvent(kind, { bubbles: true }));
    });
  }

  it('日本語の変換中は候補を出さず、変換を確定すると出す。', async () => {
    await act(async () => {
      root.render(<Harness />);
    });
    await composition('compositionstart');
    await type('設');

    expect(options()).toEqual([]);
    expect(input().getAttribute('aria-expanded')).toBe('false');

    await composition('compositionend');

    expect(options()).toEqual(['設計', '設計書']);
    expect(input().getAttribute('aria-expanded')).toBe('true');
  });

  it('変換を確定した後は、矢印キーと Enter で候補を選べる。', async () => {
    await act(async () => {
      root.render(<Harness />);
    });
    await composition('compositionstart');
    await type('設');
    await composition('compositionend');
    await press('ArrowDown');
    const enter = await press('Enter');

    expect(enter.defaultPrevented).toBe(true);
    expect(input().value).toBe('設計 ');
  });

  it('変換の確定の Enter が `keyCode` 229 で届いても、候補を確定しない。', async () => {
    await act(async () => {
      root.render(<Harness />);
    });
    await type('設');
    await press('ArrowDown');
    const enter = await press('Enter', { keyCode: 229 });

    expect(enter.defaultPrevented).toBe(false);
    expect(input().value).toBe('設');
  });

  it('候補の一覧を押しても、入力欄のフォーカスを外さない。', async () => {
    await act(async () => {
      root.render(<Harness />);
    });
    await type('設');
    const listbox = container.querySelector('[role="listbox"]')!;
    const option = container.querySelector('[role="option"]')!;
    const onItem = new MouseEvent('mousedown', {
      bubbles: true,
      cancelable: true,
    });
    const onList = new MouseEvent('mousedown', {
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      option.dispatchEvent(onItem);
      listbox.dispatchEvent(onList);
    });

    expect(onItem.defaultPrevented).toBe(true);
    expect(onList.defaultPrevented).toBe(true);
  });

  it('語の途中で候補を確定した後は、カーソルを確定したタグの後ろへ置く。', async () => {
    await act(async () => {
      root.render(<Harness />);
    });
    await act(async () => {
      input().focus();
    });
    // 末尾に別のタグがある状態で、先頭の語の直後にカーソルを置いて入力する。
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!;
      setter.call(input(), '運 api');
      input().setSelectionRange(1, 1);
      input().dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      container
        .querySelector<HTMLElement>('[role="option"]')!
        .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(input().value).toBe('運用 api');
    expect(input().selectionStart).toBe('運用'.length);
    expect(input().selectionEnd).toBe('運用'.length);
  });

  it('入力欄を止めているときは、候補を出さない。', async () => {
    await act(async () => {
      root.render(<Harness initial="設" disabled />);
    });
    await act(async () => {
      input().dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    });

    expect(options()).toEqual([]);
    expect(input().disabled).toBe(true);
  });

  it('誤りの表示と説明の要素を、入力欄へ引き継ぐ。', async () => {
    await act(async () => {
      root.render(<Harness invalid />);
    });

    expect(input().getAttribute('aria-invalid')).toBe('true');
    expect(input().getAttribute('aria-describedby')).toBe('tags-help');
  });

  it('フォーカスが外れたら、候補を閉じる。', async () => {
    await act(async () => {
      root.render(<Harness />);
    });
    await type('設');
    await act(async () => {
      input().blur();
    });

    expect(options()).toEqual([]);
  });
});
