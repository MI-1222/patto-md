// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { FolderSubmissionNotice } from '../FolderSubmissionNotice';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('投稿の受付の案内(`FolderSubmissionNotice`)', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = window.document.createElement('div');
    window.document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('投稿を受け付けているときは、受付中と、整理・統合される場合がある旨を出す。', () => {
    act(() => root.render(<FolderSubmissionNotice acceptSubmissions />));
    expect(container.textContent).toContain('投稿を受け付けています');
    expect(container.textContent).toContain(
      'フォルダ管理者および AI によって整理・統合される場合があります。',
    );
  });

  it('遷移先を渡したときは、「このフォルダへ投稿」のリンクを出す。', () => {
    act(() =>
      root.render(
        <FolderSubmissionNotice acceptSubmissions postHref="/?folder=notes" />,
      ),
    );
    const link = container.querySelector('a');
    expect(link?.textContent).toBe('このフォルダへ投稿');
    expect(link?.getAttribute('href')).toBe('/?folder=notes');
  });

  it('遷移先を渡さないときは、リンクを出さない。', () => {
    act(() => root.render(<FolderSubmissionNotice acceptSubmissions />));
    expect(container.querySelector('a')).toBeNull();
  });

  it('受け付けていないときは、遷移先を渡しても何も出さない。', () => {
    act(() =>
      root.render(
        <FolderSubmissionNotice
          acceptSubmissions={false}
          postHref="/?folder=notes"
        />,
      ),
    );
    expect(container.innerHTML).toBe('');
  });

  it('受け付けていないときは、何も出さない。', () => {
    act(() =>
      root.render(<FolderSubmissionNotice acceptSubmissions={false} />),
    );
    expect(container.innerHTML).toBe('');
  });
});
