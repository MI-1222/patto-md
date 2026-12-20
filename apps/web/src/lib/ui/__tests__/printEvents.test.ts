import { describe, expect, it, vi } from 'vitest';
import { subscribePrintEvents, type PrintEventHost } from '../printEvents';

/** 印刷のメディアクエリの変化を、手元で起こせる偽のウィンドウを作る。 */
function createHost(options: { modern: boolean; hasMatchMedia?: boolean }) {
  const listeners = new Map<string, Set<() => void>>();
  const mediaListeners = new Set<(event: { matches: boolean }) => void>();
  const mediaQueryList = options.modern
    ? {
        matches: false,
        addEventListener: vi.fn(
          (_type: string, listener: (event: { matches: boolean }) => void) => {
            mediaListeners.add(listener);
          },
        ),
        removeEventListener: vi.fn(
          (_type: string, listener: (event: { matches: boolean }) => void) => {
            mediaListeners.delete(listener);
          },
        ),
      }
    : {
        matches: false,
        addListener: vi.fn(
          (listener: (event: { matches: boolean }) => void) => {
            mediaListeners.add(listener);
          },
        ),
        removeListener: vi.fn(
          (listener: (event: { matches: boolean }) => void) => {
            mediaListeners.delete(listener);
          },
        ),
      };
  const host: PrintEventHost = {
    addEventListener: (type, listener) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)?.add(listener);
    },
    removeEventListener: (type, listener) => {
      listeners.get(type)?.delete(listener);
    },
    ...(options.hasMatchMedia === false
      ? {}
      : { matchMedia: vi.fn(() => mediaQueryList) }),
  };
  return {
    host,
    mediaQueryList,
    fire: (type: string) =>
      listeners.get(type)?.forEach((listener) => listener()),
    changeMedia: (matches: boolean) =>
      mediaListeners.forEach((listener) => listener({ matches })),
    listenerCount: () =>
      (listeners.get('beforeprint')?.size ?? 0) +
      (listeners.get('afterprint')?.size ?? 0) +
      mediaListeners.size,
  };
}

describe('印刷の前後の登録 (`subscribePrintEvents`)', () => {
  it('`beforeprint` と `afterprint` で、前後の処理を呼ぶことに成功。', () => {
    const { host, fire } = createHost({ modern: true });
    const handlers = { onBeforePrint: vi.fn(), onAfterPrint: vi.fn() };
    subscribePrintEvents(host, handlers);

    fire('beforeprint');
    expect(handlers.onBeforePrint).toHaveBeenCalledTimes(1);
    expect(handlers.onAfterPrint).not.toHaveBeenCalled();
    fire('afterprint');
    expect(handlers.onAfterPrint).toHaveBeenCalledTimes(1);
  });

  it('印刷のメディアクエリの変化だけでも、前後の処理を呼ぶことに成功。', () => {
    const { host, changeMedia } = createHost({ modern: true });
    const matchMedia = host.matchMedia as ReturnType<typeof vi.fn>;
    const handlers = { onBeforePrint: vi.fn(), onAfterPrint: vi.fn() };
    subscribePrintEvents(host, handlers);

    expect(matchMedia).toHaveBeenCalledWith('print');
    changeMedia(true);
    expect(handlers.onBeforePrint).toHaveBeenCalledTimes(1);
    changeMedia(false);
    expect(handlers.onAfterPrint).toHaveBeenCalledTimes(1);
  });

  it('`addListener` だけを持つ古いメディアクエリでも、前後の処理を呼ぶことに成功。', () => {
    const { host, changeMedia } = createHost({ modern: false });
    const handlers = { onBeforePrint: vi.fn(), onAfterPrint: vi.fn() };
    subscribePrintEvents(host, handlers);

    changeMedia(true);
    changeMedia(false);

    expect(handlers.onBeforePrint).toHaveBeenCalledTimes(1);
    expect(handlers.onAfterPrint).toHaveBeenCalledTimes(1);
  });

  it('`matchMedia` が無い環境でも、イベントだけで前後の処理を呼ぶことに成功。', () => {
    const { host, fire } = createHost({ modern: true, hasMatchMedia: false });
    const handlers = { onBeforePrint: vi.fn(), onAfterPrint: vi.fn() };
    subscribePrintEvents(host, handlers);

    fire('beforeprint');
    fire('afterprint');

    expect(handlers.onBeforePrint).toHaveBeenCalledTimes(1);
    expect(handlers.onAfterPrint).toHaveBeenCalledTimes(1);
  });

  it('どちらの経路からも届く場合は、処理が繰り返し呼ばれることに成功。', () => {
    const { host, fire, changeMedia } = createHost({ modern: true });
    const handlers = { onBeforePrint: vi.fn(), onAfterPrint: vi.fn() };
    subscribePrintEvents(host, handlers);

    fire('beforeprint');
    changeMedia(true);

    expect(handlers.onBeforePrint).toHaveBeenCalledTimes(2);
  });

  it.each([
    { name: '新しいメディアクエリ', modern: true },
    { name: '古いメディアクエリ', modern: false },
  ])(
    '解除の関数で、$name を含むすべての登録を外すことに成功。',
    ({ modern }) => {
      const { host, fire, changeMedia, listenerCount } = createHost({ modern });
      const handlers = { onBeforePrint: vi.fn(), onAfterPrint: vi.fn() };
      const unsubscribe = subscribePrintEvents(host, handlers);
      expect(listenerCount()).toBe(3);

      unsubscribe();
      fire('beforeprint');
      fire('afterprint');
      changeMedia(true);

      expect(listenerCount()).toBe(0);
      expect(handlers.onBeforePrint).not.toHaveBeenCalled();
      expect(handlers.onAfterPrint).not.toHaveBeenCalled();
    },
  );
});
