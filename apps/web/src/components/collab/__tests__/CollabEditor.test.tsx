// @vitest-environment happy-dom
import { EditorView } from '@codemirror/view';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createCollabSession,
  type CollabSession,
} from '../../../lib/collab/session';
import CollabEditor from '../CollabEditor';

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('同時編集の本文のエディタ(`CollabEditor`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let session: CollabSession;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    session = createCollabSession({
      documentId: 'abc',
      apiBaseUrl: 'http://localhost:8787',
      getToken: () => null,
      displayName: '山田',
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    session.destroy();
  });

  /** 画面に載っているエディタの表示を返す。 */
  function getView(): EditorView {
    const dom = container.querySelector('.cm-editor') as HTMLElement;
    const view = EditorView.findFromDOM(dom);
    if (!view) {
      throw new Error('エディタが見つかりません。');
    }
    return view;
  }

  async function mount(editable: boolean, label = '本文') {
    await act(async () => {
      root.render(
        <CollabEditor session={session} editable={editable} label={label} />,
      );
    });
  }

  it('文書の本文を表示し、他の参加者の変更を反映する。', async () => {
    session.ytext.insert(0, '最初の本文');
    await mount(true);
    expect(getView().state.doc.toString()).toBe('最初の本文');

    await act(async () => {
      session.ytext.insert(0, '先頭に足した。');
    });

    expect(getView().state.doc.toString()).toBe('先頭に足した。最初の本文');
  });

  it('エディタでの入力は、文書へ反映される。', async () => {
    await mount(true);

    await act(async () => {
      getView().dispatch({ changes: { from: 0, insert: '入力した' } });
    });

    expect(session.ytext.toString()).toBe('入力した');
  });

  it('編集できない間は、読み取り専用になり、可能になれば切り替わる。', async () => {
    await mount(false);
    expect(getView().state.readOnly).toBe(true);
    expect(
      container.querySelector('.cm-content')?.getAttribute('contenteditable'),
    ).toBe('false');
    // 編集できない間も、フォーカスを受け取り、本文を読んでコピーできる。
    expect(
      container.querySelector('.cm-content')?.getAttribute('tabindex'),
    ).toBe('0');

    await mount(true);

    expect(getView().state.readOnly).toBe(false);
    expect(
      container.querySelector('.cm-content')?.getAttribute('contenteditable'),
    ).toBe('true');
  });

  it('本文の欄に、読み上げ用の名前が付く。', async () => {
    await mount(true);

    expect(
      container.querySelector('.cm-content')?.getAttribute('aria-label'),
    ).toBe('本文');
  });

  it('名前を変えても、エディタを作り直さず、入力の途中の内容を保つ。', async () => {
    await mount(true, '本文');
    const before = getView();
    await act(async () => {
      before.dispatch({ changes: { from: 0, insert: '途中' } });
    });

    await mount(true, '本文 (参加者 2 人)');

    expect(getView()).toBe(before);
    expect(
      container.querySelector('.cm-content')?.getAttribute('aria-label'),
    ).toBe('本文 (参加者 2 人)');
    expect(getView().state.doc.toString()).toBe('途中');
  });

  it('確定の直後に次の変換が始まった場合は、予約した解除を取り消す。', async () => {
    vi.useFakeTimers();
    try {
      const spy = vi.spyOn(session.gate, 'setBlocked');
      await mount(true);
      const content = container.querySelector('.cm-content') as HTMLElement;

      content.dispatchEvent(new Event('compositionstart', { bubbles: true }));
      content.dispatchEvent(new Event('compositionend', { bubbles: true }));
      content.dispatchEvent(new Event('compositionstart', { bubbles: true }));
      vi.runAllTimers();

      expect(spy).not.toHaveBeenCalledWith(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('文字の変換中は、他の参加者のカーソルの通知を保留し、確定の後に解除する。', async () => {
    vi.useFakeTimers();
    try {
      const spy = vi.spyOn(session.gate, 'setBlocked');
      await mount(true);
      const content = container.querySelector('.cm-content') as HTMLElement;

      content.dispatchEvent(new Event('compositionstart', { bubbles: true }));
      expect(spy).toHaveBeenLastCalledWith(true);

      content.dispatchEvent(new Event('compositionend', { bubbles: true }));
      expect(spy).toHaveBeenLastCalledWith(true);
      vi.runAllTimers();

      expect(spy).toHaveBeenLastCalledWith(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('地と文字の色は、テーマの役割の変数を参照する。', async () => {
    await mount(true);
    // CodeMirror は、テーマの規則を `<style>` か `adoptedStyleSheets` で文書へ入れる。
    const css = [
      ...Array.from(document.querySelectorAll('style'), (element) =>
        String(element.textContent),
      ),
      ...(document.adoptedStyleSheets ?? []).flatMap((sheet) =>
        Array.from(sheet.cssRules, (rule) => rule.cssText),
      ),
    ].join('\n');

    /** 指定のセレクタで終わる規則の宣言を、まとめて返す。 */
    const declarationsOf = (selector: string): string =>
      Array.from(css.matchAll(/([^{}]+)\{([^{}]*)\}/g))
        .filter((match) => match[1].trim().endsWith(selector))
        .map((match) => match[2])
        .join(' ');

    // エディタの地と文字は、テーマの先頭のクラス 1 つだけの規則に入る。
    const rootClass = Array.from(getView().dom.classList).find(
      (name) =>
        name !== 'cm-editor' &&
        declarationsOf(`.${name}`).includes('font-size: 14px'),
    );
    expect(declarationsOf(`.${rootClass}`)).toContain(
      'background-color: var(--color-canvas)',
    );
    expect(declarationsOf(`.${rootClass}`)).toMatch(
      /(?:^|[ ;])color: var\(--color-fg\)/,
    );
    expect(declarationsOf('.cm-content')).toContain(
      'caret-color: var(--color-fg)',
    );
    expect(declarationsOf('.cm-cursor')).toContain(
      'border-left-color: var(--color-fg)',
    );
    for (const name of ['fg-muted', 'heading']) {
      expect(css).toContain(`color: var(--color-${name})`);
    }
    // `#f5f5f5` は CodeMirror の明るいテーマの規則にも現れるため、見出しは変数の参照だけを確かめる。
    expect(css).not.toMatch(/#(?:e5e5e5|a3a3a3|0a0a0a)\b/i);
  });

  it('画面を外すと、エディタを破棄する。', async () => {
    await mount(true);
    expect(container.querySelector('.cm-editor')).not.toBeNull();

    await act(async () => {
      root.unmount();
    });

    expect(container.querySelector('.cm-editor')).toBeNull();
    root = createRoot(container);
  });
});
