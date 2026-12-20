// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { TagCandidateScope } from '../../../lib/documents/tagCandidateCache';
import { clearTagCandidates } from '../../../lib/documents/tagCandidateCache';
import { useTagCandidates, type TagCandidatesState } from '../useTagCandidates';

const fetchTagCounts = vi.fn();
vi.mock('../../../lib/api/client', () => ({
  fetchTagCounts: (params: unknown) => fetchTagCounts(params),
}));

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** タグの件数の応答を作る。 */
function counts(...tags: string[]) {
  return {
    data: {
      items: tags.map((tag, index) => ({ tag, count: 10 - index })),
      basis: 'all',
    },
    cacheControl: null,
  };
}

describe('タグの候補の取得 (`useTagCandidates`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let latest: TagCandidatesState;

  /** 戻り値を `latest` に控える検査用のコンポーネント。範囲だけを変えて描画し直せるよう、1 つに固定する。 */
  function Probe({ scope }: { scope: TagCandidateScope }) {
    latest = useTagCandidates(scope);
    return null;
  }

  /** フックを描画する。同じ `root` へ描画し直すと、状態を保ったまま範囲だけが変わる。 */
  async function render(scope: TagCandidateScope) {
    await act(async () => {
      root.render(<Probe scope={scope} />);
    });
  }

  beforeEach(() => {
    clearTagCandidates();
    fetchTagCounts.mockReset();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it('取得を求めるまでは、通信しない。', async () => {
    await render({ mine: true });

    expect(fetchTagCounts).not.toHaveBeenCalled();
    expect(latest.tags).toEqual([]);
  });

  it('取得を求めると、範囲のタグを件数の順に返す。', async () => {
    fetchTagCounts.mockResolvedValue(counts('設計', '運用'));
    await render({ mine: true });
    await act(async () => {
      latest.request();
    });

    expect(fetchTagCounts).toHaveBeenCalledTimes(1);
    expect(fetchTagCounts.mock.calls[0][0]).toMatchObject({ mine: true });
    expect(latest.tags).toEqual(['設計', '運用']);
  });

  it('取得を何度求めても、同じ範囲では通信を 1 回にまとめる。', async () => {
    fetchTagCounts.mockResolvedValue(counts('設計'));
    await render({ mine: true });
    await act(async () => {
      latest.request();
    });
    await act(async () => {
      latest.request();
    });

    expect(fetchTagCounts).toHaveBeenCalledTimes(1);
  });

  it('範囲が変わると、前の範囲のタグを見せず、新しい範囲を取得する。', async () => {
    fetchTagCounts
      .mockResolvedValueOnce(counts('自分のタグ'))
      .mockResolvedValueOnce(counts('フォルダのタグ'));
    await render({ mine: true });
    await act(async () => {
      latest.request();
    });
    expect(latest.tags).toEqual(['自分のタグ']);

    await render({ folder: 'team', descendants: true });

    expect(fetchTagCounts).toHaveBeenCalledTimes(2);
    expect(fetchTagCounts.mock.calls[1][0]).toMatchObject({
      folder: 'team',
      descendants: true,
    });
    expect(latest.tags).toEqual(['フォルダのタグ']);
  });

  it('取得に失敗したときは候補なしにし、次に求めたときに取り直す。', async () => {
    fetchTagCounts
      .mockRejectedValueOnce(new Error('通信に失敗'))
      .mockResolvedValueOnce(counts('設計'));
    await render({ mine: true });
    await act(async () => {
      latest.request();
    });
    expect(latest.tags).toEqual([]);

    await act(async () => {
      latest.request();
    });

    expect(fetchTagCounts).toHaveBeenCalledTimes(2);
    expect(latest.tags).toEqual(['設計']);
  });
});
