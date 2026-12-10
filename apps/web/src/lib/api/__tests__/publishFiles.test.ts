import { describe, it, expect } from 'vitest';
import { parseMarkdown } from '@patto-md/shared/markdown';
import { reconcileAssets } from '../../markdown/reconcile';
import { assessPublishFiles } from '../publishFiles';
import type {
  ParsedFiles,
  VirtualFile,
} from '../../../components/dropzone/types';

/** 1 MiB。 */
const MIB = 1024 * 1024;

/**
 * 指定の相対パスとサイズの仮想ファイルを作る。
 * `File` の中身を確保せずに、`size` だけを指定の値にする。
 */
function createVirtualFile(
  relativePath: string,
  options: {
    size?: number;
    type?: string;
    isSizeExceeded?: boolean;
    isTypeUnsupported?: boolean;
  } = {},
): VirtualFile {
  const file = new File(['x'], relativePath.split('/').pop()!, {
    type: options.type ?? 'image/png',
  });
  if (options.size !== undefined) {
    Object.defineProperty(file, 'size', { value: options.size });
  }
  return {
    file,
    relativePath,
    isSizeExceeded: options.isSizeExceeded ?? false,
    isTypeUnsupported: options.isTypeUnsupported ?? false,
  };
}

/** Markdown と添付を照合し、判定する。 */
async function assess(
  markdown: string,
  assets: VirtualFile[],
  markdownOptions: { isSizeExceeded?: boolean } = {},
) {
  const parsedFiles: ParsedFiles = {
    markdownFile: createVirtualFile('notes/readme.md', {
      type: 'text/markdown',
      isSizeExceeded: markdownOptions.isSizeExceeded,
    }),
    assetFiles: new Map(assets.map((asset) => [asset.relativePath, asset])),
    otherMarkdownFiles: [],
    totalSize: 0,
  };
  const parsed = await parseMarkdown(markdown, {
    basePath: 'notes/readme.md',
  });
  const reconciliation = reconcileAssets(
    parsed.imageRefs,
    parsedFiles.assetFiles,
  );
  return assessPublishFiles(parsedFiles, reconciliation);
}

describe('assessPublishFiles 公開するファイルの判定', () => {
  it('本文から参照されない非対応のファイルとサイズ超過のファイルは、除外して公開を止めない。', async () => {
    const memo = createVirtualFile('notes/memo.pdf', {
      type: 'application/pdf',
      isTypeUnsupported: true,
    });
    const huge = createVirtualFile('notes/raw/huge.png', {
      isSizeExceeded: true,
    });
    const figure = createVirtualFile('notes/img/a.png');

    const result = await assess('![図](img/a.png)\n', [memo, huge, figure]);

    expect(result.hasBlockingIssues).toBe(false);
    expect(result.uploadAssets).toEqual([figure]);
    expect(result.excludedAssets).toEqual([memo, huge]);
  });

  it('本文から参照される非対応のファイルは、公開を止める。', async () => {
    const heic = createVirtualFile('notes/img/a.heic', {
      type: 'image/heic',
      isTypeUnsupported: true,
    });

    const result = await assess('![図](img/a.heic)\n', [heic]);

    expect(result.hasBlockingIssues).toBe(true);
    expect(result.unsupportedReferencedAssets).toEqual([heic]);
  });

  it('本文から参照されるサイズ超過のファイルは、公開を止める。', async () => {
    const huge = createVirtualFile('notes/img/huge.png', {
      isSizeExceeded: true,
    });

    const result = await assess('![図](img/huge.png)\n', [huge]);

    expect(result.hasBlockingIssues).toBe(true);
    expect(result.oversizedReferencedAssets).toEqual([huge]);
  });

  it('本文のファイルがサイズを超える場合は、公開を止める。', async () => {
    const result = await assess('本文\n', [], { isSizeExceeded: true });

    expect(result.hasBlockingIssues).toBe(true);
  });

  it('合計サイズは、アップロードするファイルだけで判定する。', async () => {
    const referenced = ['a', 'b'].map((name) =>
      createVirtualFile(`notes/img/${name}.gif`, {
        type: 'image/gif',
        size: 8 * MIB,
      }),
    );
    const unreferenced = ['c', 'd', 'e'].map((name) =>
      createVirtualFile(`notes/unused/${name}.gif`, {
        type: 'image/gif',
        size: 8 * MIB,
      }),
    );

    const result = await assess('![a](img/a.gif)\n\n![b](img/b.gif)\n', [
      ...referenced,
      ...unreferenced,
    ]);

    expect(result.isUploadTotalSizeExceeded).toBe(false);
    expect(result.hasBlockingIssues).toBe(false);
    expect(result.uploadTotalSize).toBe(1 + 16 * MIB);
  });

  it('アップロードするファイルの合計が上限を超える場合は、公開を止める。同じファイルの複数の参照は 1 回だけ数える。', async () => {
    const assets = ['a', 'b', 'c', 'd'].map((name) =>
      createVirtualFile(`notes/img/${name}.gif`, {
        type: 'image/gif',
        size: 8 * MIB,
      }),
    );

    const twice = await assess(
      '![a](img/a.gif)\n\n![a](./img/a.gif)\n',
      assets,
    );
    expect(twice.uploadTotalSize).toBe(1 + 8 * MIB);

    const result = await assess(
      ['a', 'b', 'c', 'd']
        .map((name) => `![${name}](img/${name}.gif)`)
        .join('\n\n'),
      assets,
    );
    expect(result.isUploadTotalSizeExceeded).toBe(true);
    expect(result.hasBlockingIssues).toBe(true);
  });

  it('照合が済んでいない間は、添付をアップロードにも除外にも数えない。', () => {
    const asset = createVirtualFile('notes/memo.pdf', {
      type: 'application/pdf',
      isTypeUnsupported: true,
    });

    const result = assessPublishFiles(
      {
        markdownFile: createVirtualFile('notes/readme.md', {
          type: 'text/markdown',
        }),
        assetFiles: new Map([[asset.relativePath, asset]]),
        otherMarkdownFiles: [],
        totalSize: 0,
      },
      null,
    );

    expect(result.uploadAssets).toEqual([]);
    expect(result.excludedAssets).toEqual([]);
    expect(result.hasBlockingIssues).toBe(false);
  });

  it('照合の後に外したファイルや入れ替えたファイルがあれば、照合が古いとして公開を止める。', async () => {
    const figure = createVirtualFile('notes/img/a.png');
    const parsed = await parseMarkdown('![図](img/a.png)\n', {
      basePath: 'notes/readme.md',
    });
    const reconciliation = reconcileAssets(parsed.imageRefs, [figure]);
    const markdownFile = createVirtualFile('notes/readme.md', {
      type: 'text/markdown',
    });

    const removed = assessPublishFiles(
      {
        markdownFile,
        assetFiles: new Map(),
        otherMarkdownFiles: [],
        totalSize: 0,
      },
      reconciliation,
    );
    expect(removed.isReconciliationStale).toBe(true);
    expect(removed.hasBlockingIssues).toBe(true);

    const replaced = createVirtualFile('notes/img/a.png');
    const swapped = assessPublishFiles(
      {
        markdownFile,
        assetFiles: new Map([[replaced.relativePath, replaced]]),
        otherMarkdownFiles: [],
        totalSize: 0,
      },
      reconciliation,
    );
    expect(swapped.isReconciliationStale).toBe(true);
    expect(swapped.hasBlockingIssues).toBe(true);

    const current = assessPublishFiles(
      {
        markdownFile,
        assetFiles: new Map([[figure.relativePath, figure]]),
        otherMarkdownFiles: [],
        totalSize: 0,
      },
      reconciliation,
    );
    expect(current.isReconciliationStale).toBe(false);
  });
});
