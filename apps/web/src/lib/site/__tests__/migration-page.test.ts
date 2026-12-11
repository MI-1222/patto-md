// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initMigrationPage } from '../migration-page';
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
    <button type="button" data-migration-action hidden>実行</button>
    <a data-migration-done hidden href="/my">マイページ</a>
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
    done: section.querySelector<HTMLElement>('[data-migration-done]')!,
  };
}

describe('移行の画面の操作', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.history.replaceState(null, '', '/migrate');
  });

  afterEach(() => {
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

    action.click();

    expect(getDocumentTokens(DOCUMENT_ID)?.editToken).toBe(EDIT_TOKEN);
    expect(getMyDocumentIds()).toEqual([DOCUMENT_ID]);
    expect(summary.textContent).toContain('取り込みに成功しました。');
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
    const { summary, action } = parts(section);

    expect(window.location.hash).toBe('');
    expect(summary.textContent).toContain('読み取れませんでした');
    expect(action.hidden).toBe(true);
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
    const { summary, action } = parts(section);

    expect(summary.textContent).toBe('初期の文言');
    expect(action.hidden).toBe(true);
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
