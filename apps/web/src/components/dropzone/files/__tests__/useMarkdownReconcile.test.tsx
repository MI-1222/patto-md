// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useMarkdownReconcile } from '../useMarkdownReconcile';
import type { ParsedFiles, VirtualFile } from '../../../../lib/publish/types';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** 描画ごとに記録する、フックの返り値の一部。 */
interface RenderRecord {
  markdownFile: VirtualFile | null;
  title: string | null;
  isResolving: boolean;
}

/** Markdown の仮想ファイルを作る。 */
function createMarkdown(relativePath: string, content: string): VirtualFile {
  return {
    file: new File([content], relativePath, { type: 'text/markdown' }),
    relativePath,
    isSizeExceeded: false,
    isTypeUnsupported: false,
  };
}

describe('useMarkdownReconcile 照合の結果と元のファイルの対応', () => {
  let container: HTMLDivElement;
  let root: Root;
  const records: RenderRecord[] = [];

  /** フックを呼び、描画ごとの返り値を記録する。 */
  function Probe({ parsedFiles }: { parsedFiles: ParsedFiles }) {
    const { parseResult, isResolving } = useMarkdownReconcile(parsedFiles);
    records.push({
      markdownFile: parsedFiles.markdownFile,
      title: parseResult?.title ?? null,
      isResolving,
    });
    return null;
  }

  beforeEach(() => {
    records.length = 0;
    container = document.createElement('div');
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
  });

  it('本文を入れ替えた直後は、前の本文の結果を返す間も解決中として返す。', async () => {
    const markdownA = createMarkdown('a.md', '# A\n');
    const markdownB = createMarkdown('b.md', '# B\n');
    const filesWith = (markdownFile: VirtualFile): ParsedFiles => ({
      markdownFile,
      otherMarkdownFiles: [],
      assetFiles: new Map(),
      totalSize: 0,
    });

    await act(async () => {
      root.render(<Probe parsedFiles={filesWith(markdownA)} />);
    });
    await vi.waitFor(() => {
      expect(records.at(-1)).toMatchObject({ title: 'A', isResolving: false });
    });

    await act(async () => {
      root.render(<Probe parsedFiles={filesWith(markdownB)} />);
    });
    await vi.waitFor(() => {
      expect(records.at(-1)).toMatchObject({ title: 'B', isResolving: false });
    });

    // 本文が B の描画で、解決中でないものは、B の結果を返している。
    const settledWithB = records.filter(
      (record) => record.markdownFile === markdownB && !record.isResolving,
    );
    expect(settledWithB.map((record) => record.title)).not.toContain('A');
    expect(
      records.find((record) => record.markdownFile === markdownB)?.isResolving,
    ).toBe(true);
  });

  it('本文の読み込みに失敗した場合は、前の本文の解析結果を残さない。', async () => {
    const markdownA = createMarkdown('a.md', '# A\n');
    const unreadable = createMarkdown('b.md', '# B\n');
    Object.defineProperty(unreadable.file, 'text', {
      value: () => Promise.reject(new Error('読み込みに失敗')),
    });
    const filesWith = (markdownFile: VirtualFile): ParsedFiles => ({
      markdownFile,
      otherMarkdownFiles: [],
      assetFiles: new Map(),
      totalSize: 0,
    });

    await act(async () => {
      root.render(<Probe parsedFiles={filesWith(markdownA)} />);
    });
    await vi.waitFor(() => {
      expect(records.at(-1)).toMatchObject({ title: 'A', isResolving: false });
    });

    await act(async () => {
      root.render(<Probe parsedFiles={filesWith(unreadable)} />);
    });
    await vi.waitFor(() => {
      expect(records.at(-1)?.isResolving).toBe(false);
    });

    expect(records.at(-1)).toMatchObject({
      markdownFile: unreadable,
      title: null,
    });
  });
});
