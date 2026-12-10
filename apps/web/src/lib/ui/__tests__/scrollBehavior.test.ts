// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getPreferredScrollBehavior } from '../scrollBehavior';

describe('スクロールの挙動の選択 (`getPreferredScrollBehavior`)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  /**
   * `matchMedia` を、動きを減らす設定の有無を返すモックに差し替える。
   *
   * @param reduce - `(prefers-reduced-motion: reduce)` に一致させるかどうか。
   */
  const mockReducedMotion = (reduce: boolean) =>
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query: string) =>
        ({
          matches: reduce && query === '(prefers-reduced-motion: reduce)',
          media: query,
        }) as MediaQueryList,
    );

  it('動きを減らす設定では `auto` を返す。', () => {
    mockReducedMotion(true);
    expect(getPreferredScrollBehavior()).toBe('auto');
  });

  it('動きを減らす設定が無ければ `smooth` を返す。', () => {
    mockReducedMotion(false);
    expect(getPreferredScrollBehavior()).toBe('smooth');
  });

  it('呼び出しのたびに設定を読み直す。', () => {
    /** 利用者が途中で設定を変えたことを表すため、同じ照会の結果の `matches` を書き換える。 */
    const mediaQueryList = {
      matches: false,
      media: '(prefers-reduced-motion: reduce)',
    } as { matches: boolean; media: string };
    vi.spyOn(window, 'matchMedia').mockReturnValue(
      mediaQueryList as MediaQueryList,
    );
    expect(getPreferredScrollBehavior()).toBe('smooth');

    mediaQueryList.matches = true;
    expect(getPreferredScrollBehavior()).toBe('auto');
  });

  it('`matchMedia` が無い環境では `smooth` を返す。', () => {
    vi.stubGlobal('matchMedia', undefined);
    expect(window.matchMedia).toBeUndefined();
    expect(getPreferredScrollBehavior()).toBe('smooth');
  });

  it('`window` が無い環境 (サーバー側の描画) では `smooth` を返す。', () => {
    vi.stubGlobal('window', undefined);
    expect(typeof window).toBe('undefined');
    expect(getPreferredScrollBehavior()).toBe('smooth');
  });
});
