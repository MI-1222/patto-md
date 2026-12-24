// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildLegacyMyRedirect } from '../../../../lib/documents/listUrl';
import { AuthErrorNotice } from '../AuthErrorNotice';

describe('ログインの失敗の案内', () => {
  let container: HTMLElement;
  let root: Root;

  beforeEach(() => {
    (
      globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    document.body.innerHTML = '';
    window.history.replaceState(null, '', '/');
  });

  /** 指定の URL を開いた状態で案内を描画する。 */
  const render = (path: string) => {
    window.history.replaceState(null, '', path);
    act(() => root.render(<AuthErrorNotice />));
  };

  it('失敗の種類に応じた文言と、ログインの画面への入口を出す。', () => {
    render('/?auth_error=cancelled');

    const alert = container.querySelector('[role="alert"]')!;
    expect(alert.querySelector('p')?.textContent).toBe(
      'ログインは完了しませんでした。',
    );
    expect(alert.querySelector('a')?.getAttribute('href')).toBe(
      '/my?tab=tokens',
    );
  });

  it('入口の行き先は、文書一覧へ転送されないログインの画面にする。', () => {
    render('/?auth_error=cancelled');

    const href = container.querySelector('a')!.getAttribute('href')!;
    expect(
      buildLegacyMyRedirect(new URL(href, window.location.origin).search),
    ).toBeNull();
  });

  it.each(['server_error', 'unsupported_provider'])(
    'やり直しても解決しない失敗 (%s) は、利用できないことを示す。',
    (errorCode) => {
      render(`/?auth_error=${errorCode}`);

      expect(container.querySelector('p')?.textContent).toBe(
        'このログインの方法は、このサイトでは利用できません。',
      );
    },
  );

  it('知らない種類は、汎用の文言にする。', () => {
    render('/?auth_error=oauth_failed');

    expect(container.querySelector('p')?.textContent).toBe(
      'ログインに失敗しました。もう一度お試しください。',
    );
  });

  it('読んだ後は URL から消し、ほかのクエリは残す。', () => {
    render('/?folder=notes&auth_error=csrf_failed');

    expect(container.querySelector('p')?.textContent).toContain(
      'ログインの確認に失敗しました。',
    );
    expect(window.location.search).toBe('?folder=notes');
  });

  it('失敗が無ければ、何も出さない。', () => {
    render('/?folder=notes');

    expect(container.innerHTML).toBe('');
    expect(window.location.search).toBe('?folder=notes');
  });
});
