/** 印刷の前後を知るために使うメディアクエリ。 */
const PRINT_MEDIA_QUERY = 'print';

/** `MediaQueryList` のうち、使う部分だけの形。 */
export interface PrintMediaQueryList {
  matches: boolean;
  addEventListener?(
    type: 'change',
    listener: (event: { matches: boolean }) => void,
  ): void;
  removeEventListener?(
    type: 'change',
    listener: (event: { matches: boolean }) => void,
  ): void;
  addListener?(listener: (event: { matches: boolean }) => void): void;
  removeListener?(listener: (event: { matches: boolean }) => void): void;
}

/** 印刷の前後を知るウィンドウの、必要な部分だけの形。 */
export interface PrintEventHost {
  addEventListener(
    type: 'beforeprint' | 'afterprint',
    listener: () => void,
  ): void;
  removeEventListener(
    type: 'beforeprint' | 'afterprint',
    listener: () => void,
  ): void;
  matchMedia?(query: string): PrintMediaQueryList;
}

/** 印刷の前後に行う処理。 */
export interface PrintHandlers {
  /** 印刷の用意をする。`beforeprint` の経路では、印刷用のレイアウトの前に呼ばれる。 */
  onBeforePrint(): void;
  /** 印刷の後始末をする。 */
  onAfterPrint(): void;
}

/**
 * 印刷の前後に処理を行うよう、登録する。
 *
 * `beforeprint` と `afterprint` に加え、印刷のメディアクエリ (`print`) の変化も使う。
 * ブラウザによっては、前者のイベントが届かない可能性に備えるためである (デスクトップ Safari で数式の収め直しが働かなかった原因は、確かめていない)。
 * メディアクエリの変化が、印刷用のレイアウトより前に届くかは、ブラウザの実装による。
 * どちらの経路からも同じ処理が呼ばれうるため、処理は繰り返し呼ばれても害が無いようにする。
 *
 * @param host - ウィンドウ。通常は `window`。
 * @param handlers - 印刷の前後の処理。
 * @returns 登録を解除する関数。
 */
export function subscribePrintEvents(
  host: PrintEventHost,
  handlers: PrintHandlers,
): () => void {
  const handleBefore = () => handlers.onBeforePrint();
  const handleAfter = () => handlers.onAfterPrint();
  host.addEventListener('beforeprint', handleBefore);
  host.addEventListener('afterprint', handleAfter);

  const handleChange = (event: { matches: boolean }) => {
    if (event.matches) {
      handlers.onBeforePrint();
    } else {
      handlers.onAfterPrint();
    }
  };
  const mediaQueryList =
    typeof host.matchMedia === 'function'
      ? host.matchMedia(PRINT_MEDIA_QUERY)
      : null;
  if (mediaQueryList?.addEventListener) {
    mediaQueryList.addEventListener('change', handleChange);
  } else {
    mediaQueryList?.addListener?.(handleChange);
  }

  return () => {
    host.removeEventListener('beforeprint', handleBefore);
    host.removeEventListener('afterprint', handleAfter);
    if (mediaQueryList?.removeEventListener) {
      mediaQueryList.removeEventListener('change', handleChange);
    } else {
      mediaQueryList?.removeListener?.(handleChange);
    }
  };
}
