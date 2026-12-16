// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { observeVisibleOnce } from '../visibilityObserver';

/** 交差の通知を手元で送れる、テスト用の `IntersectionObserver`。 */
function stubIntersectionObserver() {
  const observed = new Set<Element>();
  let notify: IntersectionObserverCallback = () => {};
  class FakeObserver {
    constructor(callback: IntersectionObserverCallback) {
      notify = callback;
    }
    observe(element: Element) {
      observed.add(element);
    }
    unobserve(element: Element) {
      observed.delete(element);
    }
    disconnect() {}
  }
  vi.stubGlobal('IntersectionObserver', FakeObserver);
  return {
    observed,
    intersect(element: Element, isIntersecting = true) {
      notify(
        [{ target: element, isIntersecting } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
    },
  };
}

describe('画面の近くに入った時点の通知 (`observeVisibleOnce`)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('画面の近くに入ると 1 回だけ呼び、監視をやめる。', () => {
    const observer = stubIntersectionObserver();
    const element = document.createElement('div');
    const onVisible = vi.fn();

    observeVisibleOnce(element, onVisible);
    expect(observer.observed.has(element)).toBe(true);
    observer.intersect(element);
    observer.intersect(element);

    expect(onVisible).toHaveBeenCalledTimes(1);
    expect(observer.observed.has(element)).toBe(false);
  });

  it('画面の外にある間は呼ばない。', () => {
    const observer = stubIntersectionObserver();
    const element = document.createElement('div');
    const onVisible = vi.fn();

    observeVisibleOnce(element, onVisible);
    observer.intersect(element, false);

    expect(onVisible).not.toHaveBeenCalled();
    expect(observer.observed.has(element)).toBe(true);
  });

  it('監視をやめた後に画面へ入っても、呼ばない。', () => {
    const observer = stubIntersectionObserver();
    const element = document.createElement('div');
    const onVisible = vi.fn();

    const stop = observeVisibleOnce(element, onVisible);
    stop();
    observer.intersect(element);

    expect(onVisible).not.toHaveBeenCalled();
    expect(observer.observed.has(element)).toBe(false);
  });

  it('複数の要素が同じ監視を共有し、通知は要素ごとに届く。', () => {
    const observer = stubIntersectionObserver();
    const first = document.createElement('div');
    const second = document.createElement('div');
    const onFirst = vi.fn();
    const onSecond = vi.fn();

    observeVisibleOnce(first, onFirst);
    observeVisibleOnce(second, onSecond);
    observer.intersect(second);

    expect(onFirst).not.toHaveBeenCalled();
    expect(onSecond).toHaveBeenCalledTimes(1);
  });

  it('`IntersectionObserver` が無い環境では、すぐに表示されたものとして呼ぶ。', async () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    const onVisible = vi.fn();

    observeVisibleOnce(document.createElement('div'), onVisible);
    await Promise.resolve();

    expect(onVisible).toHaveBeenCalledTimes(1);
  });

  it('`IntersectionObserver` が無い環境で、通知の前に止めると呼ばない。', async () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    const onVisible = vi.fn();

    const stop = observeVisibleOnce(document.createElement('div'), onVisible);
    stop();
    await Promise.resolve();

    expect(onVisible).not.toHaveBeenCalled();
  });
});
