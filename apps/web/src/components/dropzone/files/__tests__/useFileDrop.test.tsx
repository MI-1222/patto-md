// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useFileDrop } from '../useFileDrop';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('useFileDrop ファイルの受け付け', () => {
  let container: HTMLDivElement;
  let root: Root;
  let drop: ReturnType<typeof useFileDrop>;

  /** フックを呼び、最新の返り値を保持する。 */
  function Probe() {
    drop = useFileDrop();
    return null;
  }

  beforeEach(async () => {
    container = document.createElement('div');
    root = createRoot(container);
    await act(async () => {
      root.render(<Probe />);
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
  });

  /** ファイルの選択欄で、まとめて選んだ操作を送る。 */
  async function selectFiles(files: File[]) {
    await act(async () => {
      drop.handleFileInputChange({
        target: { files: files as unknown as FileList, value: '' },
      } as unknown as React.ChangeEvent<HTMLInputElement>);
    });
  }

  it('同じ相対パスの Markdown をまとめて選ぶと、後のファイルだけを残す。', async () => {
    const first = new File(['# 1\n'], 'README.md', { type: 'text/markdown' });
    const second = new File(['# 二つ目\n'], 'README.md', {
      type: 'text/markdown',
    });

    await selectFiles([first, second]);

    expect(drop.parsedFiles.markdownFile?.file).toBe(second);
    expect(drop.parsedFiles.otherMarkdownFiles).toEqual([]);
    expect(drop.parsedFiles.totalSize).toBe(second.size);
  });

  it('本文の候補でも、同じ相対パスの Markdown は後のファイルだけを残す。', async () => {
    const primary = new File(['# 本文\n'], '0.md', { type: 'text/markdown' });
    const first = new File(['# 1\n'], 'README.md', { type: 'text/markdown' });
    const second = new File(['# 二つ目\n'], 'README.md', {
      type: 'text/markdown',
    });

    await selectFiles([primary, first, second]);

    expect(drop.parsedFiles.markdownFile?.file).toBe(primary);
    expect(drop.parsedFiles.otherMarkdownFiles.map(({ file }) => file)).toEqual(
      [second],
    );
  });
});
