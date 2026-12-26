// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { markPublished } from '../../../lib/publish/publishedMarker';
import { saveDocumentTokens } from '../../../lib/storage';
import { DOCUMENT_TITLE_ID } from '../../../lib/ui/elementIds';
import { PublishedNotice } from '../PublishedNotice';

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const DOCUMENT_ID = 'AbCdEf123456';
const EDIT_TOKEN = 'pt_edt_0123456789abcdef0123456789abcdef0123456789a';

describe('公開直後の案内 (`PublishedNotice`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  const writeText = vi.fn(async (_text: string) => {});

  beforeEach(() => {
    window.history.replaceState({}, '', `/p/${DOCUMENT_ID}?from=top#L3`);
    writeText.mockClear();
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState({}, '', '/');
  });

  const publish = () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    markPublished(DOCUMENT_ID);
  };

  const render = (isAnonymous = true) =>
    act(async () => {
      root.render(
        <PublishedNotice documentId={DOCUMENT_ID} isAnonymous={isAnonymous} />,
      );
    });

  const button = (label: string) =>
    Array.from(container.querySelectorAll('button')).find(
      (element) => element.textContent === label,
    );

  const click = (label: string) => act(async () => button(label)!.click());

  const shareUrl = () => `${window.location.origin}/p/${DOCUMENT_ID}`;

  it('公開の印が無ければ、案内を出さない。', async () => {
    await render();

    expect(container.querySelector('section')).toBeNull();
    expect(container.querySelector('[role="status"]')?.textContent).toBe('');
  });

  it('公開した直後は、共有用のURLをクエリとハッシュを除いて示し、コピーできる。', async () => {
    publish();
    await render();

    expect(container.querySelector('section')?.textContent).toContain(
      shareUrl(),
    );
    await click('URLをコピー');
    expect(writeText).toHaveBeenCalledWith(shareUrl());
    expect(container.textContent).toContain('URLをコピーしました。');
  });

  it('匿名の公開では、管理用URLを表示せずにコピーできる。', async () => {
    publish();
    await render();

    expect(container.innerHTML).not.toContain(EDIT_TOKEN);
    await click('管理用URLをコピー');
    expect(writeText).toHaveBeenCalledWith(
      `${shareUrl()}#edit_token=${EDIT_TOKEN}`,
    );
    expect(container.textContent).toContain(
      'ブラウザのデータを消すと失われます。',
    );
  });

  it('所有者のある文書では、管理用URLのコピーを出さない。', async () => {
    publish();
    await render(false);

    expect(button('管理用URLをコピー')).toBeUndefined();
    expect(container.textContent).toContain(
      '編集の権限は、このブラウザに保存されています。',
    );
    expect(container.textContent).not.toContain('失われます');
  });

  it('トークンを保存できなかった場合は、権限の案内を出さない。', async () => {
    markPublished(DOCUMENT_ID);
    await render();

    expect(button('URLをコピー')).toBeDefined();
    expect(button('管理用URLをコピー')).toBeUndefined();
    expect(container.textContent).not.toContain('このブラウザに保存');
  });

  it('コピーに失敗した場合は、失敗を示す。', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    writeText.mockRejectedValueOnce(new Error('拒否。'));
    publish();
    await render();

    await click('URLをコピー');

    const notice = container.querySelector('section [role="status"]');
    expect(notice?.textContent).toBe('コピーに失敗しました。');
    expect(notice?.classList.contains('text-danger')).toBe(true);
  });

  it('閉じると消えて題名へフォーカスを移し、描画し直しても出ない。', async () => {
    const title = document.createElement('h1');
    title.id = DOCUMENT_TITLE_ID;
    title.tabIndex = -1;
    document.body.appendChild(title);
    publish();
    await render();

    await click('閉じる');
    expect(container.querySelector('section')).toBeNull();
    expect(document.activeElement).toBe(title);
    title.remove();

    await act(async () => root.unmount());
    root = createRoot(container);
    await render();
    expect(container.querySelector('section')).toBeNull();
  });
});
