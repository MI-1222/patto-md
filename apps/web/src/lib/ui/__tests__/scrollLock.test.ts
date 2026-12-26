// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { lockBackgroundScroll } from '../scrollLock';

const root = document.documentElement;

describe('lockBackgroundScroll', () => {
  afterEach(() => {
    root.removeAttribute('style');
    vi.restoreAllMocks();
  });

  it('止めている間だけ、<html> の overflow を hidden にすることに成功。', () => {
    root.style.overflow = 'auto';
    const release = lockBackgroundScroll();
    expect(root.style.overflow).toBe('hidden');
    release();
    expect(root.style.overflow).toBe('auto');
  });

  it.each([
    { name: '幅がある', scrollbarWidth: 15, expected: '15px' },
    { name: '幅が無い', scrollbarWidth: 0, expected: '4px' },
  ])(
    'スクロールバーに$name場合の右の余白は、止めている間だけ $expected にすることに成功。',
    ({ scrollbarWidth, expected }) => {
      vi.spyOn(root, 'clientWidth', 'get').mockReturnValue(
        window.innerWidth - scrollbarWidth,
      );
      root.style.paddingRight = '4px';
      const release = lockBackgroundScroll();
      expect(root.style.paddingRight).toBe(expected);
      release();
      expect(root.style.paddingRight).toBe('4px');
    },
  );

  it('重ねて止めた場合は、すべてを戻すまで止め続けることに成功。', () => {
    const releaseOuter = lockBackgroundScroll();
    const releaseInner = lockBackgroundScroll();
    releaseInner();
    releaseInner();
    expect(root.style.overflow).toBe('hidden');
    releaseOuter();
    expect(root.style.overflow).toBe('');
  });
});
