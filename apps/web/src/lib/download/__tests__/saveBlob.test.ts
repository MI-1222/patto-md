// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveBlob } from '../saveBlob';

describe('saveBlob ファイルの保存', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:sample');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('ファイル名を付けたリンクを押して保存し、保存の開始から少し置いて URL を解放する。', () => {
    const blob = new Blob(['本文']);

    saveBlob(blob, 'ノート.md');

    expect(URL.createObjectURL).toHaveBeenCalledWith(blob);
    const link = vi.mocked(HTMLAnchorElement.prototype.click).mock
      .contexts[0] as HTMLAnchorElement;
    expect(link.download).toBe('ノート.md');
    expect(link.href).toBe('blob:sample');
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();

    vi.advanceTimersByTime(9_999);
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);

    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:sample');
  });
});
