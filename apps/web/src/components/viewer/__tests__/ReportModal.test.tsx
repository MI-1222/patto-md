// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ReportModal } from '../ReportModal';
import { renderMarkdown } from '../../../lib/markdown';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** テスト用のドキュメントID。 */
const DOCUMENT_ID = 'AbCdEf123456';

describe('ReportModal 通報モーダル', () => {
  let article: HTMLElement;
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    window.localStorage.clear();
    article = document.createElement('article');
    document.body.appendChild(article);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    article.remove();
    window.localStorage.clear();
    vi.useRealTimers();
  });

  it('本文に通報モーダルの旧い ID と同じ見出しがあっても、aria-labelledby と label はモーダル内の要素を指す。', async () => {
    const { html } = await renderMarkdown(
      '# report-modal-title\n\n## report-details',
    );
    article.innerHTML = html;
    expect(
      Array.from(article.querySelectorAll('h1, h2'), (heading) => heading.id),
    ).toEqual(['report-modal-title', 'report-details']);

    await act(async () => {
      root.render(<ReportModal documentId={DOCUMENT_ID} />);
    });
    const openButton = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.includes('規約違反を通報'),
    );
    await act(async () => {
      openButton?.click();
    });

    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();

    const labelledById = dialog?.getAttribute('aria-labelledby') ?? '';
    const titleElement = document.getElementById(labelledById);
    expect(titleElement?.textContent).toBe('ドキュメントの通報');
    expect(dialog?.contains(titleElement)).toBe(true);

    const detailsLabel = Array.from(
      dialog?.querySelectorAll('label') ?? [],
    ).find((label) => label.htmlFor !== '');
    const detailsInput = document.getElementById(detailsLabel?.htmlFor ?? '');
    expect(detailsInput?.tagName).toBe('TEXTAREA');
    expect(dialog?.contains(detailsInput)).toBe(true);
  });

  it('開いたとき、外側の要素が不透明度のフェードで現れる。', async () => {
    await act(async () => {
      root.render(<ReportModal documentId={DOCUMENT_ID} />);
    });
    const openButton = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.includes('規約違反を通報'),
    );
    await act(async () => {
      openButton?.click();
    });

    const overlay = container.querySelector('[role="dialog"]');
    expect(overlay).not.toBeNull();
    expect(overlay?.classList.contains('animate-fade-in')).toBe(true);
  });
});
