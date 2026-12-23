// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  useMarkdownPreview,
  type MarkdownPreview,
} from '../useMarkdownPreview';

const renderMarkdown = vi.fn();
vi.mock('../../markdown', () => ({
  renderMarkdown: (...args: unknown[]) => renderMarkdown(...args),
}));
const renderAllMermaidBlocks = vi.fn();
const loadPele = vi.fn();
vi.mock('../../mermaid', () => ({
  renderAllMermaidBlocks: (...args: unknown[]) =>
    renderAllMermaidBlocks(...args),
  loadPele: () => loadPele(),
}));
const renderAllMathBlocks = vi.fn();
vi.mock('../../math', () => ({
  renderAllMathBlocks: (...args: unknown[]) => renderAllMathBlocks(...args),
}));

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('Markdown のプレビュー (`useMarkdownPreview`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let preview: MarkdownPreview;

  function Probe({
    markdown,
    enabled,
  }: {
    markdown: string;
    enabled: boolean;
  }) {
    preview = useMarkdownPreview({ markdown, apiBaseUrl: 'api', enabled });
    return <div ref={preview.containerRef} />;
  }

  const render = (markdown: string, enabled = true) =>
    act(async () => {
      root.render(<Probe markdown={markdown} enabled={enabled} />);
    });

  /** 変化をまとめる時間を進める。 */
  const settle = () =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(150);
    });

  beforeEach(() => {
    vi.useFakeTimers();
    renderMarkdown.mockReset();
    renderMarkdown.mockImplementation(async (markdown: string) => ({
      html: `<p>${markdown}</p>`,
    }));
    renderAllMermaidBlocks.mockReset();
    renderAllMathBlocks.mockReset();
    loadPele.mockReset();
    container = document.createElement('div');
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('変化をまとめてから変換し、変換の後に図と数式を描画する。', async () => {
    await render('a');
    await render('ab');
    expect(renderMarkdown).not.toHaveBeenCalled();

    await settle();

    expect(renderMarkdown).toHaveBeenCalledTimes(1);
    expect(renderMarkdown).toHaveBeenCalledWith('ab', { assetBaseUrl: 'api' });
    expect(preview.html).toBe('<p>ab</p>');
    expect(renderAllMermaidBlocks).toHaveBeenLastCalledWith(
      preview.containerRef.current,
    );
    expect(renderAllMathBlocks).toHaveBeenLastCalledWith(
      preview.containerRef.current,
    );
  });

  it('表示していない間は変換も描画もせず、表示したら最新の本文を変換して描画する。', async () => {
    await render('a', false);
    await settle();
    expect(renderMarkdown).not.toHaveBeenCalled();
    expect(renderAllMermaidBlocks).not.toHaveBeenCalled();
    expect(loadPele).not.toHaveBeenCalled();

    await render('ab', false);
    await render('ab', true);
    // 表示し直した直後は、変化をまとめる時間を待たない。
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(renderMarkdown).toHaveBeenCalledTimes(1);
    expect(preview.html).toBe('<p>ab</p>');
    expect(loadPele).toHaveBeenCalled();
  });

  it('本文が同じでも、表示し直すと図の描画を呼び直す。', async () => {
    await render('a');
    await settle();
    await render('a', false);
    renderAllMermaidBlocks.mockClear();

    await render('a', true);

    expect(renderAllMermaidBlocks).toHaveBeenCalledTimes(1);
  });

  it('変換に失敗すると、直前の結果を残して、失敗を知らせる。', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await render('a');
    await settle();
    renderMarkdown.mockRejectedValue(new Error('失敗'));

    await render('b');
    await settle();

    expect(preview.failed).toBe(true);
    expect(preview.html).toBe('<p>a</p>');

    renderMarkdown.mockResolvedValue({ html: '<p>c</p>' });
    await render('c');
    await settle();

    expect(preview.failed).toBe(false);
    expect(preview.html).toBe('<p>c</p>');
  });

  it('変換の途中で表示しなくなったら、遅れて届いた結果を反映しない。', async () => {
    let answer!: (value: { html: string }) => void;
    renderMarkdown.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    await render('a');
    await settle();

    await render('a', false);
    await act(async () => answer({ html: '<p>a</p>' }));

    expect(preview.html).toBe('');
  });
});
