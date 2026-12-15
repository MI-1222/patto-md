import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DiffWorkerResponse } from '../diffWorkerMessages';

/** Web Worker のグローバルの代わりに、`self` へ差し込む入れ物。 */
interface FakeScope {
  onmessage: ((event: { data: unknown }) => void) | null;
  postMessage: ReturnType<typeof vi.fn>;
}

describe('差分の計算の Web Worker (`diffWorker`)', () => {
  let scope: FakeScope;

  beforeEach(async () => {
    scope = { onmessage: null, postMessage: vi.fn() };
    vi.stubGlobal('self', scope);
    vi.resetModules();
    await import('../diffWorker');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** 依頼を送り、返した結果を取り出す。 */
  const request = (
    oldText: string,
    newText: string,
    options = {},
  ): DiffWorkerResponse => {
    scope.onmessage?.({ data: { oldText, newText, options } });
    expect(scope.postMessage).toHaveBeenCalledTimes(1);
    return scope.postMessage.mock.calls[0][0] as DiffWorkerResponse;
  };

  it('依頼を受けて、差分の計算の結果を返すことに成功。', () => {
    const response = request('a\nb\n', 'a\nc\n');

    expect(response.ok).toBe(true);
    if (response.ok) {
      expect(response.result.stats).toEqual({ added: 1, removed: 1 });
    }
  });

  it('依頼の指定 (`deferWordDiff`) を計算に反映することに成功。', () => {
    const response = request('abc def\n', 'abc xyz\n', { deferWordDiff: true });

    expect(response.ok).toBe(true);
    if (response.ok) {
      const change = response.result.rows.find((row) => row.kind === 'change');
      expect(change).toMatchObject({ wordDiffPending: true });
    }
  });

  it('上限を超えた場合は、打ち切りの失敗として返すことに成功。', () => {
    const response = request('a\nb\nc', 'a\nX\nc', { maxEditLength: 1 });

    expect(response).toMatchObject({ ok: false, tooLarge: true });
  });
});
