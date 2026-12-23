/**
 * 要素が画面の近くに入った時点を 1 回だけ知らせる。
 *
 * 多数の行が同じ監視を共有するよう、`IntersectionObserver` を 1 つだけ作る。
 * `IntersectionObserver` が無い環境では、すぐに表示されたものとして通知する。
 *
 * @module
 */

/** 画面の外でも、通知を早める余白。スクロールで見える前に、計算を終えておく。 */
const ROOT_MARGIN = '400px 0px';

/** 要素ごとの、表示されたときに呼ぶ関数。 */
const callbacks = new Map<Element, () => void>();

/** 共有する監視。最初の利用で作る。 */
let sharedObserver: IntersectionObserver | null = null;

/** 共有する監視を作ったときの `IntersectionObserver` の実装。実装が差し替わったら、作り直す。 */
let sharedObserverImplementation: typeof IntersectionObserver | null = null;

/** 共有する監視を返す。作れない環境では `null`。 */
function getObserver(): IntersectionObserver | null {
  if (typeof IntersectionObserver === 'undefined') {
    return null;
  }
  if (sharedObserverImplementation !== IntersectionObserver) {
    sharedObserver = null;
    sharedObserverImplementation = IntersectionObserver;
    callbacks.clear();
  }
  sharedObserver ??= new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const callback = callbacks.get(entry.target);
        if (callback === undefined) continue;
        callbacks.delete(entry.target);
        sharedObserver?.unobserve(entry.target);
        callback();
      }
    },
    { rootMargin: ROOT_MARGIN },
  );
  return sharedObserver;
}

/**
 * 要素が画面の近くに入ったら、`onVisible` を 1 回だけ呼ぶ。
 *
 * @param element - 監視する要素。
 * @param onVisible - 表示されたときに呼ぶ関数。
 * @returns 監視をやめる関数。表示の通知の前に呼ぶと、`onVisible` は呼ばれない。
 */
export function observeVisibleOnce(
  element: Element,
  onVisible: () => void,
): () => void {
  const observer = getObserver();
  if (observer === null) {
    let isCancelled = false;
    queueMicrotask(() => {
      if (!isCancelled) onVisible();
    });
    return () => {
      isCancelled = true;
    };
  }
  callbacks.set(element, onVisible);
  observer.observe(element);
  return () => {
    callbacks.delete(element);
    observer.unobserve(element);
  };
}
