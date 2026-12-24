// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MORE_LEFT_CLASS,
  MORE_RIGHT_CLASS,
  initTableOverflow,
} from '../tableOverflow';

/** `ResizeObserver` の代わり。通知はテストから起こす。 */
class ResizeObserverMock {
  static instances: ResizeObserverMock[] = [];
  observed: Element[] = [];
  disconnect = vi.fn();
  constructor(readonly callback: () => void) {
    ResizeObserverMock.instances.push(this);
  }
  observe(element: Element) {
    this.observed.push(element);
  }
}

/** 表の包みを持つ本文を作り、横スクロールの寸法を差し替える。 */
function createArticle(size: { scrollWidth: number; clientWidth: number }) {
  const article = document.createElement('article');
  article.innerHTML =
    '<div class="table-container"><div class="table-scroll"><table></table></div></div>';
  document.body.appendChild(article);
  const scroller = article.querySelector<HTMLElement>('.table-scroll')!;
  const metrics = { ...size, scrollLeft: 0 };
  for (const name of ['scrollWidth', 'clientWidth', 'scrollLeft'] as const) {
    Object.defineProperty(scroller, name, {
      configurable: true,
      get: () => metrics[name],
    });
  }
  const container = scroller.parentElement!;
  /** 包みに付いた目印を、左、右の順で返す。 */
  const marks = () => [
    container.classList.contains(MORE_LEFT_CLASS),
    container.classList.contains(MORE_RIGHT_CLASS),
  ];
  return { article, scroller, metrics, marks };
}

describe('横にはみ出した表の目印', () => {
  beforeEach(() => {
    ResizeObserverMock.instances = [];
    vi.stubGlobal('ResizeObserver', ResizeObserverMock);
  });

  afterEach(() => {
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
  });

  it('はみ出していない表には、目印を付けない。', () => {
    const { article, marks } = createArticle({
      scrollWidth: 300,
      clientWidth: 300,
    });

    initTableOverflow(article);

    expect(marks()).toEqual([false, false]);
  });

  it.each([
    ['左端', 0, [false, true]],
    ['左端 (1px の残り)', 1, [false, true]],
    ['途中', 100, [true, true]],
    ['右端 (1px 未満の残り)', 199.5, [true, false]],
  ])(
    '%sまで送った表は、続きがある側にだけ目印を付ける。',
    (_name, scrollLeft, expected) => {
      const { article, scroller, metrics, marks } = createArticle({
        scrollWidth: 500,
        clientWidth: 300,
      });
      initTableOverflow(article);

      metrics.scrollLeft = scrollLeft;
      scroller.dispatchEvent(new Event('scroll'));

      expect(marks()).toEqual(expected);
    },
  );

  it('包みと表の幅が変わったら、目印を付け直す。', () => {
    const { article, scroller, metrics, marks } = createArticle({
      scrollWidth: 300,
      clientWidth: 300,
    });
    initTableOverflow(article);
    const [observer] = ResizeObserverMock.instances;

    metrics.clientWidth = 200;
    observer.callback();

    expect(observer.observed).toEqual([scroller, scroller.firstElementChild]);
    expect(marks()).toEqual([false, true]);
  });

  it('本文に表が複数あれば、それぞれに目印を付ける。', () => {
    const first = createArticle({ scrollWidth: 300, clientWidth: 300 });
    const second = createArticle({ scrollWidth: 500, clientWidth: 300 });
    first.article.append(second.article.firstElementChild!);

    initTableOverflow(first.article);

    expect(first.marks()).toEqual([false, false]);
    expect(second.marks()).toEqual([false, true]);
  });

  it('解除した後は、監視を止めて、目印を変えない。', () => {
    const { article, scroller, metrics, marks } = createArticle({
      scrollWidth: 500,
      clientWidth: 300,
    });
    const cleanup = initTableOverflow(article);

    cleanup();
    metrics.scrollLeft = 100;
    scroller.dispatchEvent(new Event('scroll'));

    expect(ResizeObserverMock.instances[0].disconnect).toHaveBeenCalled();
    expect(marks()).toEqual([false, true]);
  });
});
