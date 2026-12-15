// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  getTabbableElements,
  makeBackgroundInert,
  resolveReturnFocusTarget,
  trapTabKey,
} from '../modalFocus';

/** HTML の断片を `body` に足して、その要素を返す。 */
function mount(html: string): HTMLElement {
  const wrapper = document.createElement('div');
  wrapper.innerHTML = html;
  document.body.appendChild(wrapper);
  return wrapper;
}

/** 取り消せる `Tab` の `keydown` を作る。 */
function tabEvent(shiftKey = false): KeyboardEvent {
  return new KeyboardEvent('keydown', {
    key: 'Tab',
    shiftKey,
    bubbles: true,
    cancelable: true,
  });
}

describe('モーダルのフォーカスの管理 (src/lib/ui/modalFocus.ts)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });
  afterEach(() => {
    document.body.innerHTML = '';
  });

  describe('getTabbableElements', () => {
    it('Tab キーで止まる要素を、文書の順に返す。', () => {
      const root = mount(
        '<a href="/x" id="a"></a><button id="b"></button><input id="c" /><select id="d"></select><textarea id="e"></textarea><div tabindex="0" id="f"></div>',
      );

      expect(getTabbableElements(root).map((element) => element.id)).toEqual([
        'a',
        'b',
        'c',
        'd',
        'e',
        'f',
      ]);
    });

    it('無効な要素、tabindex が -1 の要素、hidden の入力欄、hidden と inert の中の要素は含めない。', () => {
      const root = mount(
        [
          '<button id="ok"></button>',
          '<button id="disabled" disabled></button>',
          '<button id="negative" tabindex="-1"></button>',
          '<input id="hidden-input" type="hidden" />',
          '<div hidden><button id="in-hidden"></button></div>',
          '<div inert><button id="in-inert"></button></div>',
          '<a id="no-href"></a>',
        ].join(''),
      );

      expect(getTabbableElements(root).map((element) => element.id)).toEqual([
        'ok',
      ]);
    });
  });

  describe('trapTabKey', () => {
    it('最後の要素からの Tab は最初の要素へ、最初の要素からの Shift+Tab は最後の要素へ移す。', () => {
      const root = mount('<button id="a"></button><button id="b"></button>');
      const first = root.querySelector<HTMLElement>('#a')!;
      const last = root.querySelector<HTMLElement>('#b')!;

      last.focus();
      const forward = tabEvent();
      trapTabKey(forward, root);
      expect(forward.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(first);

      const backward = tabEvent(true);
      trapTabKey(backward, root);
      expect(backward.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(last);
    });

    it('途中の要素では、何もしない。', () => {
      const root = mount(
        '<button id="a"></button><button id="b"></button><button id="c"></button>',
      );
      root.querySelector<HTMLElement>('#b')!.focus();

      const event = tabEvent();
      trapTabKey(event, root);

      expect(event.defaultPrevented).toBe(false);
      expect(document.activeElement?.id).toBe('b');
    });

    it('止まる要素が 1 つだけのときは、前へも後ろへも、その要素に留める。', () => {
      const root = mount('<button id="only"></button>');
      const only = root.querySelector<HTMLElement>('#only')!;
      only.focus();

      const forward = tabEvent();
      trapTabKey(forward, root);
      expect(forward.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(only);

      const backward = tabEvent(true);
      trapTabKey(backward, root);
      expect(backward.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(only);
    });

    it('外枠自身にフォーカスがあるとき (カードの空白のクリック後) は、Tab は最初の要素へ、Shift+Tab は最後の要素へ移す。', () => {
      const root = mount('<button id="a"></button><button id="b"></button>');
      root.tabIndex = -1;

      root.focus();
      const forward = tabEvent();
      trapTabKey(forward, root);
      expect(forward.defaultPrevented).toBe(true);
      expect(document.activeElement?.id).toBe('a');

      root.focus();
      const backward = tabEvent(true);
      trapTabKey(backward, root);
      expect(backward.defaultPrevented).toBe(true);
      expect(document.activeElement?.id).toBe('b');
    });

    it('止まる要素が無いときは、外枠自身へフォーカスを移す。', () => {
      const root = mount('<p>本文</p>');
      root.tabIndex = -1;

      const event = tabEvent();
      trapTabKey(event, root);

      expect(event.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(root);
    });

    it('Tab 以外のキーと、変換中の Tab には何もしない。', () => {
      const root = mount('<button id="a"></button>');
      root.querySelector<HTMLElement>('#a')!.focus();

      const other = new KeyboardEvent('keydown', {
        key: 'Enter',
        cancelable: true,
      });
      trapTabKey(other, root);
      const composing = new KeyboardEvent('keydown', {
        key: 'Tab',
        isComposing: true,
        cancelable: true,
      });
      trapTabKey(composing, root);

      expect(other.defaultPrevented).toBe(false);
      expect(composing.defaultPrevented).toBe(false);
    });
  });

  describe('makeBackgroundInert', () => {
    it('モーダルを含む枝以外の、body までの兄弟の要素を不活性にし、戻すと外す。', () => {
      const sibling = mount('<p id="sibling"></p>');
      const wrapper = mount(
        '<div id="uncle"></div><div id="branch"><span id="neighbor"></span><div id="dialog"></div></div>',
      );
      const dialog = wrapper.querySelector<HTMLElement>('#dialog')!;

      const restore = makeBackgroundInert(dialog);

      expect(sibling.hasAttribute('inert')).toBe(true);
      expect(wrapper.querySelector('#uncle')?.hasAttribute('inert')).toBe(true);
      expect(wrapper.querySelector('#neighbor')?.hasAttribute('inert')).toBe(
        true,
      );
      expect(wrapper.hasAttribute('inert')).toBe(false);
      expect(wrapper.querySelector('#branch')?.hasAttribute('inert')).toBe(
        false,
      );
      expect(dialog.hasAttribute('inert')).toBe(false);

      restore();

      expect(document.querySelectorAll('[inert]')).toHaveLength(0);
    });

    it('もともと不活性の要素には触れず、script と style と link は対象にしない。', () => {
      const alreadyInert = mount('<p></p>');
      alreadyInert.setAttribute('inert', '');
      const script = document.createElement('script');
      const style = document.createElement('style');
      const link = document.createElement('link');
      document.body.append(script, style, link);
      const dialog = mount('<div id="dialog"></div>');

      const restore = makeBackgroundInert(dialog);

      expect(script.hasAttribute('inert')).toBe(false);
      expect(style.hasAttribute('inert')).toBe(false);
      expect(link.hasAttribute('inert')).toBe(false);

      restore();

      expect(alreadyInert.hasAttribute('inert')).toBe(true);
    });
  });

  describe('resolveReturnFocusTarget', () => {
    it('フォーカスを持つ要素があれば、それを返す。', () => {
      const root = mount('<button id="a"></button>');
      const button = root.querySelector<HTMLElement>('#a')!;
      button.focus();

      expect(resolveReturnFocusTarget()).toBe(button);
    });

    it('フォーカスが body にあるときは、直近に押した要素を返す。', () => {
      const root = mount('<button id="a"><span id="icon"></span></button>');
      const button = root.querySelector<HTMLElement>('#a')!;
      const icon = root.querySelector<HTMLElement>('#icon')!;
      expect(document.activeElement).toBe(document.body);

      icon.dispatchEvent(new Event('pointerdown', { bubbles: true }));

      expect(resolveReturnFocusTarget()).toBe(button);
    });

    it('押した後にキー操作があったときは、古い押下の記録を使わず null を返す。', () => {
      const root = mount('<button id="a"></button>');
      root
        .querySelector<HTMLElement>('#a')!
        .dispatchEvent(new Event('pointerdown', { bubbles: true }));

      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'a', bubbles: true }),
      );

      expect(resolveReturnFocusTarget()).toBeNull();
    });

    it('押した要素が既に外れているときと、何も押していないときは null を返す。', () => {
      const root = mount('<button id="a"></button>');
      root
        .querySelector<HTMLElement>('#a')!
        .dispatchEvent(new Event('pointerdown', { bubbles: true }));
      root.remove();

      expect(resolveReturnFocusTarget()).toBeNull();

      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      expect(resolveReturnFocusTarget()).toBeNull();
    });
  });
});
