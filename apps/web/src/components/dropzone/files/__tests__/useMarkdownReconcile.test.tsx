// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { parseMarkdown } from '@patto-md/shared/markdown';
import { useMarkdownReconcile } from '../useMarkdownReconcile';
import type { ParsedFiles, VirtualFile } from '../../../../lib/publish/types';

// 解析の失敗を起こせるように、解析の関数だけを差し替えられるようにする。
vi.mock('@patto-md/shared/markdown', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('@patto-md/shared/markdown')>();
  return { ...original, parseMarkdown: vi.fn(original.parseMarkdown) };
});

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

describe('useMarkdownReconcile の状態の移り変わりと blob URL の寿命', () => {
  let container: HTMLDivElement;
  let root: Root;
  let latest: ReturnType<typeof useMarkdownReconcile>;
  /** 描画ごとの、解決中かどうか。 */
  let resolvingHistory: boolean[];
  /** 描画ごとの、本文が空かどうか。 */
  let emptyHistory: boolean[];
  let created: string[];
  let revoked: string[];

  function Probe({
    parsedFiles,
    selections,
  }: {
    parsedFiles: ParsedFiles;
    selections?: ReadonlyMap<string, string>;
  }) {
    latest = useMarkdownReconcile(parsedFiles, selections);
    resolvingHistory.push(latest.isResolving);
    emptyHistory.push(latest.hasEmptyContent);
    return null;
  }

  const image: VirtualFile = {
    file: new File(['png'], 'a.png', { type: 'image/png' }),
    relativePath: 'a.png',
    isSizeExceeded: false,
    isTypeUnsupported: false,
  };
  const markdown = createMarkdown('doc.md', '# 文書\n\n![図](a.png)\n');
  const assets = new Map([['a.png', image]]);

  const filesWith = (
    markdownFile: VirtualFile | null,
    assetFiles: ParsedFiles['assetFiles'] = assets,
  ): ParsedFiles => ({
    markdownFile,
    otherMarkdownFiles: [],
    assetFiles,
    totalSize: 0,
  });

  const render = (
    parsedFiles: ParsedFiles,
    selections?: ReadonlyMap<string, string>,
  ) => {
    resolvingHistory = [];
    emptyHistory = [];
    return act(async () => {
      root.render(<Probe parsedFiles={parsedFiles} selections={selections} />);
    });
  };

  const waitForSettled = () =>
    vi.waitFor(async () => {
      await act(async () => {});
      expect(latest.isResolving).toBe(false);
    });

  beforeEach(() => {
    created = [];
    revoked = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      const url = `blob:test-${created.length}`;
      created.push(url);
      return url;
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => {
      revoked.push(url);
    });
    container = document.createElement('div');
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    vi.restoreAllMocks();
  });

  /** 読み込みの完了を、呼び出し側が決められる本文を作る。 */
  function createDeferredMarkdown(relativePath: string) {
    const controls = {
      resolve: (_text: string) => {},
      reject: (_error: Error) => {},
    };
    const file = createMarkdown(relativePath, '');
    Object.defineProperty(file.file, 'text', {
      value: () =>
        new Promise<string>((resolve, reject) => {
          controls.resolve = resolve;
          controls.reject = reject;
        }),
    });
    return { file, controls };
  }

  it('成功すると、原文と、画像を blob URL に置き換えた本文を返す。', async () => {
    await render(filesWith(markdown));
    await waitForSettled();

    expect(latest.markdownContent).toBe('# 文書\n\n![図](a.png)\n');
    expect(latest.previewMarkdown).toContain('![図](blob:test-0)');
    expect(latest.reconciliation?.isComplete).toBe(true);
  });

  it('解決中は前の結果と URL を保って公開できなくし、失敗したら URL を解放する。', async () => {
    await render(filesWith(markdown));
    await waitForSettled();
    const next = createDeferredMarkdown('next.md');

    await render(filesWith(next.file));

    expect(latest.isResolving).toBe(true);
    expect(latest.isReadyToPublish).toBe(false);
    expect(latest.parseResult?.title).toBe('文書');
    expect(latest.previewUrlMap.get('a.png')).toBe('blob:test-0');
    expect(revoked).toEqual([]);

    await act(async () => next.controls.reject(new Error('読み込みに失敗')));

    expect(latest).toMatchObject({
      parseResult: null,
      isResolving: false,
      hasParseFailed: true,
    });
    expect(revoked).toEqual(['blob:test-0']);
  });

  it('読み込みの失敗は、今の本文の照合を終えた場合だけ知らせる。', async () => {
    const broken = createDeferredMarkdown('broken.md');
    await render(filesWith(broken.file));
    expect(latest.hasParseFailed).toBe(false);
    await act(async () => broken.controls.reject(new Error('読み込みに失敗')));
    expect(latest.hasParseFailed).toBe(true);

    const next = createDeferredMarkdown('next.md');
    await render(filesWith(next.file));
    expect(latest.hasParseFailed).toBe(false);

    await render(filesWith(null));
    expect(latest.hasParseFailed).toBe(false);
  });

  it('本文を続けて入れ替えたとき、前の本文の遅れた結果で上書きしない。', async () => {
    const first = createDeferredMarkdown('first.md');
    await render(filesWith(first.file));

    await render(filesWith(markdown));
    await waitForSettled();
    await act(async () => first.controls.resolve('# 遅れた本文\n'));

    expect(latest.parseResult?.title).toBe('文書');
  });

  it('本文を外すと、結果を空にして、発行した URL を解放する。', async () => {
    await render(filesWith(markdown));
    await waitForSettled();
    expect(latest.previewUrlMap.get('a.png')).toBe('blob:test-0');
    expect(latest.isReadyToPublish).toBe(true);

    await render(filesWith(null));

    expect(latest).toMatchObject({
      parseResult: null,
      markdownContent: '',
      reconciliation: null,
      previewMarkdown: '',
      isResolving: false,
      isReadyToPublish: false,
    });
    expect(latest.previewUrlMap.size).toBe(0);
    expect(revoked).toEqual(['blob:test-0']);
  });

  it('外した本文を入れ直すと、解決中を経て、もう一度結果を返す。', async () => {
    await render(filesWith(markdown));
    await waitForSettled();
    await render(filesWith(null));

    await render(filesWith(markdown));
    await waitForSettled();

    expect(latest.parseResult?.title).toBe('文書');
    expect(latest.previewUrlMap.get('a.png')).toBe('blob:test-1');
  });

  it('解決の途中で本文を外すと、解決中をやめ、遅れた結果を反映しない。', async () => {
    let answer!: (text: string) => void;
    const slow = createMarkdown('slow.md', '');
    Object.defineProperty(slow.file, 'text', {
      value: () =>
        new Promise<string>((resolve) => {
          answer = resolve;
        }),
    });
    await render(filesWith(slow));
    expect(latest.isResolving).toBe(true);

    await render(filesWith(null));
    await act(async () => answer('# 遅れた本文\n\n![図](a.png)\n'));

    expect(latest).toMatchObject({ parseResult: null, isResolving: false });
    expect(created).toEqual([]);
  });

  it('添付が変わっても、同じファイルの URL は使い回し、参照されなくなった URL は解放する。', async () => {
    await render(filesWith(markdown));
    await waitForSettled();

    await render(filesWith(markdown, new Map(assets)));
    await waitForSettled();
    expect(created).toEqual(['blob:test-0']);
    expect(revoked).toEqual([]);

    await render(filesWith(markdown, new Map()));
    await waitForSettled();
    expect(revoked).toEqual(['blob:test-0']);
    expect(latest.isReadyToPublish).toBe(false);
  });

  it('添付か選択が変わった直後は、解決中として返す。', async () => {
    const selections = new Map<string, string>();
    await render(filesWith(markdown), selections);
    await waitForSettled();

    await render(filesWith(markdown), selections);
    expect(resolvingHistory).not.toContain(true);

    await render(filesWith(markdown, new Map(assets)), selections);
    expect(resolvingHistory[0]).toBe(true);
    await waitForSettled();

    await render(filesWith(markdown, assets), selections);
    await waitForSettled();
    await render(filesWith(markdown, assets), new Map());
    expect(resolvingHistory[0]).toBe(true);
  });

  it('取り外されるときに、発行した URL を解放する。', async () => {
    await render(filesWith(markdown));
    await waitForSettled();

    await act(async () => {
      root.unmount();
    });

    expect(revoked).toEqual(['blob:test-0']);
  });

  it('空の本文は、空と判定する。', async () => {
    const empty = createDeferredMarkdown('empty.md');
    await render(filesWith(empty.file));
    expect(latest.hasEmptyContent).toBe(false);

    await act(async () => empty.controls.resolve(''));
    await waitForSettled();

    expect(latest.hasEmptyContent).toBe(true);
    expect(latest.isReadyToPublish).toBe(false);
  });

  it('BOM だけの本文は、大きさが 0 でなくても空と判定する。', async () => {
    const bomOnly = createMarkdown('bom.md', '\uFEFF');
    // ブラウザの `File.text()` は BOM を取り除くが、テスト環境は取り除かないため差し替える。
    Object.defineProperty(bomOnly.file, 'text', { value: async () => '' });
    expect(bomOnly.file.size).toBe(3);

    await render(filesWith(bomOnly));
    await waitForSettled();

    expect(latest.hasEmptyContent).toBe(true);
  });

  it('解析に失敗した本文は、読み込みの失敗と同じく失敗とする。', async () => {
    vi.mocked(parseMarkdown).mockResolvedValueOnce({
      ast: { type: 'root', children: [] },
      imageRefs: [],
      uniqueAssetPaths: [],
      title: null,
      externalImageCount: 0,
      hostedAssetUrls: [],
      hostedAssetRefs: [],
      nonImageNotations: [],
      isParseFailed: true,
    });

    await render(filesWith(createMarkdown('broken.md', '# 題名\n')));
    await vi.waitFor(() => {
      expect(latest.hasParseFailed).toBe(true);
    });

    expect(latest).toMatchObject({
      parseResult: null,
      reconciliation: null,
      isReadyToPublish: false,
    });
  });

  it('添付を差し替えて照合し直す間も、空の本文の判定を保つ。', async () => {
    const empty = createMarkdown('empty.md', '');
    await render(filesWith(empty));
    await vi.waitFor(() => {
      expect(latest.hasEmptyContent).toBe(true);
    });

    await render(filesWith(empty, new Map()));
    await waitForSettled();

    // 添付を差し替えた直後の描画は、解決中でも空のままにする。
    expect(resolvingHistory[0]).toBe(true);
    expect(emptyHistory).not.toContain(false);
  });

  it('本文を入れ替えたら、前の本文が空だった判定は持ち越さない。', async () => {
    await render(filesWith(createMarkdown('empty.md', '')));
    await vi.waitFor(() => {
      expect(latest.hasEmptyContent).toBe(true);
    });

    await render(filesWith(createDeferredMarkdown('next.md').file));

    expect(latest.isResolving).toBe(true);
    expect(latest.hasEmptyContent).toBe(false);
  });
});
