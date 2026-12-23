// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DOCUMENT_LIST_URL_CHANGED_EVENT,
  syncHeaderDocumentsNav,
  watchHeaderDocumentsNav,
} from '../headerNav';

describe('ヘッダーの文書一覧の強調 (`headerNav`)', () => {
  let root: HTMLDivElement;
  const all = () => root.querySelector('[data-header-nav="all-documents"]')!;
  const mine = () => root.querySelector('[data-header-nav="my-documents"]')!;

  beforeEach(() => {
    root = document.createElement('div');
    root.innerHTML = `
      <a data-header-nav="all-documents" class="text-xs text-blue-400 font-semibold">公開一覧</a>
      <a data-header-nav="my-documents" class="text-xs text-neutral-400">マイ文書</a>`;
    document.body.appendChild(root);
  });

  afterEach(() => {
    root.remove();
  });

  it('mine=1 なら「マイ文書」を強調し、「公開一覧」の強調を外す。他のクラスは残す。', () => {
    syncHeaderDocumentsNav(root, '/documents', '?mine=1');

    expect(mine().classList.contains('text-blue-400')).toBe(true);
    expect(mine().classList.contains('font-semibold')).toBe(true);
    expect(mine().classList.contains('text-neutral-400')).toBe(false);
    expect(all().classList.contains('text-blue-400')).toBe(false);
    expect(all().classList.contains('text-neutral-400')).toBe(true);
    expect(all().classList.contains('text-xs')).toBe(true);
  });

  it('mine でなければ「公開一覧」を強調する。', () => {
    syncHeaderDocumentsNav(root, '/documents', '?mine=1');
    syncHeaderDocumentsNav(root, '/documents', '');

    expect(all().classList.contains('text-blue-400')).toBe(true);
    expect(mine().classList.contains('text-blue-400')).toBe(false);
  });

  it('文書一覧のページ以外では、何も変えない。', () => {
    syncHeaderDocumentsNav(root, '/p/abc', '?mine=1');

    expect(all().classList.contains('text-blue-400')).toBe(true);
    expect(mine().classList.contains('text-blue-400')).toBe(false);
  });

  it.each(['/documents-foo', '/documents/foo'])(
    '`/documents` の前方一致になるだけの %j では、何も変えない。',
    (pathname) => {
      syncHeaderDocumentsNav(root, pathname, '?mine=1');

      expect(all().classList.contains('text-blue-400')).toBe(true);
      expect(mine().classList.contains('text-blue-400')).toBe(false);
    },
  );

  it('末尾にスラッシュの付いた `/documents/` でも、強調を合わせる。', () => {
    syncHeaderDocumentsNav(root, '/documents/', '?mine=1');

    expect(mine().classList.contains('text-blue-400')).toBe(true);
    expect(all().classList.contains('text-blue-400')).toBe(false);
  });

  it('項目が無いページでも、例外を投げない。', () => {
    expect(() =>
      syncHeaderDocumentsNav(document.createElement('div'), '/documents', ''),
    ).not.toThrow();
  });

  it('登録の時点で、今の URL に合わせる (静的な HTML は、ビルド時のクエリを持たない)。', () => {
    const stop = watchHeaderDocumentsNav(root, window, () => ({
      pathname: '/documents',
      search: '?mine=1',
    }));

    expect(mine().classList.contains('text-blue-400')).toBe(true);
    expect(all().classList.contains('text-blue-400')).toBe(false);
    stop();
  });

  it('戻る操作と、一覧の URL の書き換えのイベントで、今の URL に合わせ、解除できる。', () => {
    let location = { pathname: '/documents', search: '?mine=1' };
    const stop = watchHeaderDocumentsNav(root, window, () => location);

    window.dispatchEvent(new Event(DOCUMENT_LIST_URL_CHANGED_EVENT));
    expect(mine().classList.contains('text-blue-400')).toBe(true);

    location = { pathname: '/documents', search: '' };
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(all().classList.contains('text-blue-400')).toBe(true);
    expect(mine().classList.contains('text-blue-400')).toBe(false);

    stop();
    location = { pathname: '/documents', search: '?mine=1' };
    window.dispatchEvent(new Event(DOCUMENT_LIST_URL_CHANGED_EVENT));
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(mine().classList.contains('text-blue-400')).toBe(false);
  });
});
