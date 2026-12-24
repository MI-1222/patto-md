// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DOCUMENT_LIST_URL_CHANGED_EVENT,
  syncHeaderDocumentsNav,
  watchHeaderDocumentsNav,
} from '../headerNav';

describe('ヘッダーの現在のページの印 (`headerNav`)', () => {
  let root: HTMLDivElement;
  const all = () => root.querySelector('[data-header-nav="all-documents"]')!;
  const mine = () => root.querySelector('[data-header-nav="my-documents"]')!;
  const isCurrent = (element: Element) =>
    element.getAttribute('aria-current') === 'page';

  beforeEach(() => {
    root = document.createElement('div');
    root.innerHTML = `
      <a data-header-nav="all-documents" class="nav" aria-current="page">公開一覧</a>
      <a data-header-nav="my-documents" class="nav">マイ文書</a>`;
    document.body.appendChild(root);
  });

  afterEach(() => {
    root.remove();
  });

  it('mine=1 なら「マイ文書」に印を付け、「公開一覧」の印を外す。', () => {
    syncHeaderDocumentsNav(root, '/documents', '?mine=1');

    expect(isCurrent(mine())).toBe(true);
    expect(all().hasAttribute('aria-current')).toBe(false);
    expect(all().getAttribute('class')).toBe('nav');
  });

  it('mine でなければ「公開一覧」に印を付ける。', () => {
    syncHeaderDocumentsNav(root, '/documents', '?mine=1');
    syncHeaderDocumentsNav(root, '/documents', '');

    expect(isCurrent(all())).toBe(true);
    expect(isCurrent(mine())).toBe(false);
  });

  it('文書一覧のページ以外では、何も変えない。', () => {
    syncHeaderDocumentsNav(root, '/p/abc', '?mine=1');

    expect(isCurrent(all())).toBe(true);
    expect(isCurrent(mine())).toBe(false);
  });

  it.each(['/documents-foo', '/documents/foo'])(
    '`/documents` の前方一致になるだけの %j では、何も変えない。',
    (pathname) => {
      syncHeaderDocumentsNav(root, pathname, '?mine=1');

      expect(isCurrent(all())).toBe(true);
      expect(isCurrent(mine())).toBe(false);
    },
  );

  it('末尾にスラッシュの付いた `/documents/` でも、印を合わせる。', () => {
    syncHeaderDocumentsNav(root, '/documents/', '?mine=1');

    expect(isCurrent(mine())).toBe(true);
    expect(isCurrent(all())).toBe(false);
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

    expect(isCurrent(mine())).toBe(true);
    expect(isCurrent(all())).toBe(false);
    stop();
  });

  it('戻る操作と、一覧の URL の書き換えのイベントで、今の URL に合わせ、解除できる。', () => {
    let location = { pathname: '/documents', search: '?mine=1' };
    const stop = watchHeaderDocumentsNav(root, window, () => location);

    window.dispatchEvent(new Event(DOCUMENT_LIST_URL_CHANGED_EVENT));
    expect(isCurrent(mine())).toBe(true);

    location = { pathname: '/documents', search: '' };
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(isCurrent(all())).toBe(true);
    expect(isCurrent(mine())).toBe(false);

    stop();
    location = { pathname: '/documents', search: '?mine=1' };
    window.dispatchEvent(new Event(DOCUMENT_LIST_URL_CHANGED_EVENT));
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(isCurrent(mine())).toBe(false);
  });
});
