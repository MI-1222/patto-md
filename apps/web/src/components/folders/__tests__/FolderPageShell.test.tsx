// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { FolderPageShell } from '../FolderPageShell';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** 開いているアドレスを差し替える。 */
function setUrl(url: string): void {
  (
    window as unknown as { happyDOM: { setURL: (url: string) => void } }
  ).happyDOM.setURL(url);
}

describe('フォルダのページの殻の island(`FolderPageShell`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  const originalFetch = globalThis.fetch;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    container = window.document.createElement('div');
    window.document.body.appendChild(container);
    root = createRoot(container);
    fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ error: { message: '見つかりません。' } }),
          {
            status: 404,
          },
        ),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    globalThis.fetch = originalFetch;
  });

  /** 描画し、読み込みを流し切る。 */
  async function render() {
    await act(async () => {
      root.render(<FolderPageShell />);
    });
    await act(async () => {
      await Promise.resolve();
    });
  }

  it('開いたパスの slug で、フォルダを API から取得する。', async () => {
    setUrl('https://web.example.test/f/team-notes?tag=rust');

    await render();

    const urls = fetchMock.mock.calls.map(([input]) => new URL(String(input)));
    expect(urls[0]?.pathname).toBe('/api/folders/team-notes');
    expect(container.textContent).toContain('フォルダが見つかりません。');
  });

  it('slug の形式が正しくないパスは、API を呼ばずに見つからない旨を出す。', async () => {
    setUrl('https://web.example.test/f/Not_A_Slug');

    await render();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(container.textContent).toContain('フォルダが見つかりません。');
  });
});
