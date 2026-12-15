// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { DocumentCommitResponse } from '@patto-md/shared';
import {
  useDocumentPublish,
  type UseDocumentPublishReturn,
} from '../useDocumentPublish';
import type { ParsedFiles } from '../types';

const executePublishPipeline = vi.fn();

vi.mock('../../../lib/api/publish', () => ({
  executePublishPipeline: (params: unknown) => executePublishPipeline(params),
}));

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** コミット成功の応答。 */
const COMMIT_RESPONSE: DocumentCommitResponse = {
  id: 'testSlug123',
  url: '/p/testSlug123',
  title: 'テスト',
  editToken: 'pt_edt_0123456789abcdef0123456789abcdef0123456789a',
  modifyToken: 'pt_mod_0123456789abcdef0123456789abcdef0123456789a',
  expiresAt: '2026-11-05T00:00:00.000Z',
  createdAt: '2026-10-29T00:00:00.000Z',
};

describe('useDocumentPublish 投稿先の受け渡し', () => {
  let container: HTMLDivElement;
  let root: Root;
  let latest: UseDocumentPublishReturn | null = null;

  /** フックを呼び、最新の返り値を覚える。 */
  function Probe() {
    latest = useDocumentPublish();
    return null;
  }

  beforeEach(() => {
    executePublishPipeline.mockReset();
    executePublishPipeline.mockResolvedValue(COMMIT_RESPONSE);
    latest = null;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('folderId と tags を、公開のパイプラインにそのまま渡す。', async () => {
    act(() => root.render(<Probe />));

    await act(async () => {
      await latest!.publish({
        parsedFiles: {} as ParsedFiles,
        reconciliation: null,
        parseResult: null,
        markdownContent: '# テスト',
        expiration: '7days',
        folderId: 'folder-id-1',
        tags: ['設計', 'メモ'],
        onSuccess: () => {},
      });
    });

    expect(executePublishPipeline).toHaveBeenCalledTimes(1);
    const params = executePublishPipeline.mock.calls[0][0] as {
      folderId?: string;
      tags?: string[];
    };
    expect(params.folderId).toBe('folder-id-1');
    expect(params.tags).toEqual(['設計', 'メモ']);
  });
});
