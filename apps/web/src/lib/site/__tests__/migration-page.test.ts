// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initMigrationPage, prepareMigrationPage } from '../migration-page';
import { encodeMigrationHash } from '../../storage/migration';
import { getMyDocumentIds } from '../../storage/myDocuments';
import { getDocumentTokens, saveDocumentTokens } from '../../storage/tokens';

const EDIT_TOKEN = `pt_edt_${'a'.repeat(43)}`;
const DOCUMENT_ID = 'AbCdEf123456';
const TARGET = 'https://docs.example.com/migrate';

/**
 * 移行元か移行先の画面の要素を作る。
 *
 * @param mode - 移行元 (`export`) か移行先 (`import`)。
 */
function renderSection(mode: 'export' | 'import'): HTMLElement {
  const section = document.createElement('section');
  section.setAttribute(`data-migration-${mode}`, '');
  if (mode === 'export') {
    section.dataset.target = TARGET;
  }
  section.innerHTML = `
    <p data-migration-summary>初期の文言</p>
    <p role="alert" data-migration-error hidden></p>
    <button type="button" data-migration-action hidden>実行</button>
    <a data-migration-done href="/my">設定</a>
  `;
  document.body.append(section);
  return section;
}

/** 画面の要素を取り出す。 */
function parts(section: HTMLElement) {
  return {
    summary: section.querySelector<HTMLElement>('[data-migration-summary]')!,
    action: section.querySelector<HTMLButtonElement>(
      '[data-migration-action]',
    )!,
    error: section.querySelector<HTMLElement>('[data-migration-error]')!,
    done: section.querySelector<HTMLElement>('[data-migration-done]')!,
  };
}

describe('移行の画面の操作', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.history.replaceState(null, '', '/migrate');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
    window.history.replaceState(null, '', '/migrate');
  });

  it('移行元は、保存した情報の件数を示し、押すと情報を載せて移行先へ移る。', () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    const section = renderSection('export');
    const navigate = vi.fn();

    initMigrationPage(document, { navigate });
    const { summary, action } = parts(section);

    expect(summary.textContent).toContain('トークンを保存した文書: 1 件');
    expect(action.hidden).toBe(false);
    action.click();
    expect(navigate).toHaveBeenCalledOnce();
    const url = new URL(navigate.mock.calls[0][0] as string);
    expect(`${url.origin}${url.pathname}`).toBe(TARGET);
    expect(url.hash.startsWith('#migrate=')).toBe(true);
  });

  it('移行元に移す情報が無ければ、ボタンを出さない。', () => {
    const section = renderSection('export');
    const navigate = vi.fn();

    initMigrationPage(document, { navigate });
    const { summary, action } = parts(section);

    expect(summary.textContent).toBe(
      'このブラウザには、移す情報がありません。',
    );
    expect(action.hidden).toBe(true);
  });

  it('移行先は、開いた時点でフラグメントを消し、押すまで取り込まない。', () => {
    const hash = encodeMigrationHash({
      documents: [{ id: DOCUMENT_ID, editToken: EDIT_TOKEN }],
      documentIds: [DOCUMENT_ID],
    });
    window.history.replaceState(null, '', `/migrate?x=1#${hash}`);
    const section = renderSection('import');

    initMigrationPage(document);
    const { summary, action, done } = parts(section);

    expect(window.location.hash).toBe('');
    expect(window.location.search).toBe('?x=1');
    expect(summary.textContent).toContain('トークンを保存した文書: 1 件');
    expect(getDocumentTokens(DOCUMENT_ID)).toBeNull();
    expect(done.hidden).toBe(true);

    action.click();

    expect(getDocumentTokens(DOCUMENT_ID)?.editToken).toBe(EDIT_TOKEN);
    expect(getMyDocumentIds()).toEqual([DOCUMENT_ID]);
    expect(summary.textContent).toContain('取り込みに成功しました。');
    expect(summary.dataset.result).toBe('success');
    expect(action.hidden).toBe(true);
    expect(done.hidden).toBe(false);
    expect(document.activeElement).toBe(done);
  });

  it('保存に失敗したら、理由を示して情報とボタンを残し、もう一度取り込める。', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const hash = encodeMigrationHash({
      documents: [{ id: DOCUMENT_ID, editToken: EDIT_TOKEN }],
      documentIds: [DOCUMENT_ID],
    });
    window.history.replaceState(null, '', `/migrate#${hash}`);
    const section = renderSection('import');
    initMigrationPage(document);
    const { summary, error, action, done } = parts(section);
    const setItem = vi
      .spyOn(window.localStorage, 'setItem')
      .mockImplementation(() => {
        throw new DOMException('quota', 'QuotaExceededError');
      });

    action.focus();
    action.click();

    expect(getDocumentTokens(DOCUMENT_ID)).toBeNull();
    expect(error.hidden).toBe(false);
    expect(error.textContent).toContain('保存できませんでした');
    expect(summary.textContent).not.toContain('成功');
    expect(action.hidden).toBe(false);
    expect(document.activeElement).toBe(action);
    expect(done.hidden).toBe(true);

    setItem.mockRestore();
    action.click();

    expect(getDocumentTokens(DOCUMENT_ID)?.editToken).toBe(EDIT_TOKEN);
    expect(summary.textContent).toContain('取り込みに成功しました。');
    expect(error.hidden).toBe(true);
    expect(action.hidden).toBe(true);
    expect(done.hidden).toBe(false);
  });

  it('移行元に移行先の URL が無ければ、何もしない。', () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    const section = renderSection('export');
    delete section.dataset.target;

    initMigrationPage(document, { navigate: vi.fn() });

    expect(parts(section).summary.textContent).toBe('初期の文言');
    expect(parts(section).action.hidden).toBe(true);
  });

  it('移行先は、解釈できない情報もアドレスバーから消し、読み取れなかったことを示す。', () => {
    window.history.replaceState(null, '', '/migrate#migrate=broken');
    const section = renderSection('import');

    initMigrationPage(document);
    const { summary, action, done } = parts(section);

    expect(window.location.hash).toBe('');
    expect(summary.textContent).toContain('読み取れませんでした');
    expect(summary.dataset.result).toBe('error');
    expect(action.hidden).toBe(true);
    expect(done.hidden).toBe(false);
  });

  it('既に保存している情報は、取り込んだ件数に数えず、その旨を示す。', () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    const hash = encodeMigrationHash({
      documents: [{ id: DOCUMENT_ID, editToken: `pt_edt_${'z'.repeat(43)}` }],
      documentIds: [DOCUMENT_ID],
    });
    window.history.replaceState(null, '', `/migrate#${hash}`);
    const section = renderSection('import');

    initMigrationPage(document);
    parts(section).action.click();

    expect(parts(section).summary.textContent).toContain(
      'トークンを保存した文書: 0 件',
    );
    expect(parts(section).summary.textContent).toContain('取り込んでいません');
    expect(getDocumentTokens(DOCUMENT_ID)?.editToken).toBe(EDIT_TOKEN);
  });

  it('移行先にフラグメントが無ければ、初期の文言のままにする。', () => {
    window.history.replaceState(null, '', '/migrate#L10');
    const section = renderSection('import');

    initMigrationPage(document);
    const { summary, action, done } = parts(section);

    expect(summary.textContent).toBe('初期の文言');
    expect(action.hidden).toBe(true);
    expect(done.hidden).toBe(false);
    expect(window.location.hash).toBe('#L10');
  });

  it('移行先の情報が空なら、フラグメントを消して、ボタンを出さない。', () => {
    const hash = encodeMigrationHash({ documents: [], documentIds: [] });
    window.history.replaceState(null, '', `/migrate#${hash}`);
    const section = renderSection('import');

    initMigrationPage(document);

    expect(window.location.hash).toBe('');
    expect(parts(section).action.hidden).toBe(true);
  });
});

describe('静的な移行の画面の準備 (`prepareMigrationPage`)', () => {
  const WORKERS_DEV_PAGE = 'https://patto-md-web.example.workers.dev/migrate';
  const CUSTOM_DOMAIN_PAGE = 'https://docs.example.com/migrate';

  /**
   * 静的な HTML と同じ、3 つの区画を持つ画面を作る。
   *
   * @param siteOrigin - `data-site-origin` に埋める正規のオリジン。
   */
  function renderStaticPage(siteOrigin: string): void {
    document.body.innerHTML = `
      <div data-site-origin="${siteOrigin}">
        <section data-migration-missing hidden>移行先なし</section>
        <section data-migration-export hidden>
          <p data-migration-summary>確認中</p>
          <button type="button" data-migration-action hidden>移す</button>
          <a href="/" data-migration-home>開く</a>
        </section>
        <section data-migration-import hidden>
          <p data-migration-summary>受け取りなし</p>
          <p role="alert" data-migration-error hidden></p>
          <button type="button" data-migration-action hidden>取り込む</button>
          <a href="/documents?mine=1" data-migration-done>開く</a>
        </section>
      </div>
    `;
  }

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('workers.dev で正規のオリジンがあれば、移行元だけを残し、移行先の URL を設定する。', () => {
    renderStaticPage('https://docs.example.com');

    prepareMigrationPage(document, WORKERS_DEV_PAGE);

    const section = document.querySelector<HTMLElement>(
      '[data-migration-export]',
    );
    expect(section?.hidden).toBe(false);
    expect(section?.dataset.target).toBe('https://docs.example.com/migrate');
    expect(
      section?.querySelector<HTMLAnchorElement>('[data-migration-home]')?.href,
    ).toBe('https://docs.example.com/');
    expect(document.querySelector('[data-migration-import]')).toBeNull();
    expect(document.querySelector('[data-migration-missing]')).toBeNull();
  });

  it('workers.dev で正規のオリジンが無ければ、移行先が無い旨だけを残す。', () => {
    renderStaticPage('');

    prepareMigrationPage(document, WORKERS_DEV_PAGE);

    expect(
      document.querySelector<HTMLElement>('[data-migration-missing]')?.hidden,
    ).toBe(false);
    expect(document.querySelector('[data-migration-export]')).toBeNull();
    expect(document.querySelector('[data-migration-import]')).toBeNull();
  });

  it.each(['', 'not-a-url', 'http://docs.example.com'])(
    'workers.dev で正規のオリジン「%s」が無効なら、移行先が無い旨だけを残す。',
    (origin) => {
      renderStaticPage(origin);

      prepareMigrationPage(document, WORKERS_DEV_PAGE);

      expect(document.querySelector('[data-migration-missing]')).not.toBeNull();
      expect(document.querySelector('[data-migration-export]')).toBeNull();
    },
  );

  it('正規のオリジンの要素が無い場合は、workers.dev でも移行先が無い旨を残す。', () => {
    renderStaticPage('https://docs.example.com');
    document
      .querySelector('[data-site-origin]')
      ?.removeAttribute('data-site-origin');

    prepareMigrationPage(document, WORKERS_DEV_PAGE);

    expect(document.querySelector('[data-migration-missing]')).not.toBeNull();
    expect(document.querySelector('[data-migration-export]')).toBeNull();
  });

  it('それ以外のアドレスでは、移行先だけを残す。', () => {
    renderStaticPage('https://docs.example.com');

    prepareMigrationPage(document, CUSTOM_DOMAIN_PAGE);

    expect(
      document.querySelector<HTMLElement>('[data-migration-import]')?.hidden,
    ).toBe(false);
    expect(document.querySelector('[data-migration-export]')).toBeNull();
    expect(document.querySelector('[data-migration-missing]')).toBeNull();
  });

  it('準備の後の初期化で、移行先は受け取った情報を取り込める。', () => {
    renderStaticPage('https://docs.example.com');
    window.localStorage.clear();
    const hash = encodeMigrationHash({
      documents: [{ id: DOCUMENT_ID, editToken: EDIT_TOKEN }],
      documentIds: [DOCUMENT_ID],
    });
    window.history.replaceState(null, '', `/migrate#${hash}`);

    prepareMigrationPage(document, CUSTOM_DOMAIN_PAGE);
    initMigrationPage(document);

    const action = document.querySelector<HTMLButtonElement>(
      '[data-migration-import] [data-migration-action]',
    );
    expect(action?.hidden).toBe(false);
  });
});
