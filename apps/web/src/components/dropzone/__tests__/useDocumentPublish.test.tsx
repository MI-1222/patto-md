// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { DocumentCommitResponse } from '@patto-md/shared';
import {
  useDocumentPublish,
  type UseDocumentPublishReturn,
} from '../useDocumentPublish';
import type { ParsedFiles } from '../../../lib/publish/types';
import { getDocumentTokens } from '../../../lib/storage/tokens';

const executePublishPipeline = vi.fn();

vi.mock('../../../lib/api/pipeline/publish', () => ({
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

  describe('公開の後の遷移', () => {
    const originalLocation = window.location;
    /** 文書の ID の形式 (12 文字) を満たす、コミット成功の応答。 */
    const VALID_COMMIT_RESPONSE: DocumentCommitResponse = {
      ...COMMIT_RESPONSE,
      id: 'testSlug1234',
      url: '/p/testSlug1234',
    };
    let navigatedTo: string | null;

    beforeEach(() => {
      executePublishPipeline.mockResolvedValue(VALID_COMMIT_RESPONSE);
      window.localStorage.clear();
      navigatedTo = null;
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: {
          get href() {
            return navigatedTo ?? '';
          },
          set href(value: string) {
            navigatedTo = value;
          },
        },
      });
    });

    afterEach(() => {
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: originalLocation,
      });
      window.localStorage.clear();
    });

    it.each([
      ['パスコード保護の文書', 'secret-passcode'],
      ['パスコードの無い文書', undefined],
    ])(
      '%s を公開した後は、編集トークンを含まない URL へ遷移する。',
      async (_label, passcode) => {
        act(() => root.render(<Probe />));

        await act(async () => {
          await latest!.publish({
            parsedFiles: {} as ParsedFiles,
            reconciliation: null,
            parseResult: null,
            markdownContent: '# テスト',
            expiration: '7days',
            visibility: passcode ? 'protected' : 'public',
            passcode,
          });
        });

        expect(navigatedTo).toBe(VALID_COMMIT_RESPONSE.url);
        expect(navigatedTo).not.toContain('#');
        expect(navigatedTo).not.toContain(VALID_COMMIT_RESPONSE.editToken);
        expect(latest!.publishedUrl).toBe(VALID_COMMIT_RESPONSE.url);
      },
    );

    it('遷移の前に、編集トークンを localStorage へ保存する。', async () => {
      act(() => root.render(<Probe />));

      await act(async () => {
        await latest!.publish({
          parsedFiles: {} as ParsedFiles,
          reconciliation: null,
          parseResult: null,
          markdownContent: '# テスト',
          expiration: '7days',
        });
      });

      expect(getDocumentTokens(VALID_COMMIT_RESPONSE.id)?.editToken).toBe(
        VALID_COMMIT_RESPONSE.editToken,
      );
      expect(getDocumentTokens(VALID_COMMIT_RESPONSE.id)?.modifyToken).toBe(
        VALID_COMMIT_RESPONSE.modifyToken,
      );
    });
  });
});
