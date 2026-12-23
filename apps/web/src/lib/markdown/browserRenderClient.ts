/**
 * 大きい文書を、Web Worker で HTML へ描画するクライアント。
 *
 * 描画の時間は本文の大きさに応じて長くなるため、Web Worker で行い、画面を止めない。
 * Web Worker を作れない場合と、実行に失敗した場合は、メインスレッドで描き直さず失敗にする。
 * 大きい文書をメインスレッドで描くと、画面が止まるためである。呼び出し側は原文の表示へ切り替える。
 *
 * @module
 */

import type {
  BrowserRenderRequest,
  BrowserRenderResponse,
} from './browserRenderMessages';

/** 描画を打ち切る時間 (ミリ秒)。 */
export const BROWSER_RENDER_TIMEOUT_MS = 60_000;

/** 描画を取り消したときに、結果の `Promise` が拒否される理由。 */
export class BrowserRenderCancelledError extends Error {
  constructor() {
    super('描画を取り消しました。');
    this.name = 'BrowserRenderCancelledError';
  }
}

/** 描画できなかったときに、結果の `Promise` が拒否される理由。 */
export class BrowserRenderFailedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BrowserRenderFailedError';
  }
}

/** 描画に使う Web Worker のうち、使う部分だけの形。 */
export interface BrowserRenderWorkerLike {
  onmessage: ((event: MessageEvent<BrowserRenderResponse>) => void) | null;
  onmessageerror: ((event: MessageEvent) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(message: BrowserRenderRequest): void;
  terminate(): void;
}

/** 実行中の描画。 */
export interface BrowserRenderJob {
  /** サニタイズ済みの HTML。取り消すと `BrowserRenderCancelledError`、失敗すると `BrowserRenderFailedError` で拒否される。 */
  result: Promise<string>;
  /** 描画を取り消し、Web Worker を止める。描画が終わった後に呼んでも害は無い。 */
  cancel(): void;
}

/** 描画の開始に渡す、差し替え可能な依存。 */
export interface StartBrowserRenderDependencies {
  /** Web Worker を作る。作れない場合は `null` を返す。 */
  createWorker?: () => BrowserRenderWorkerLike | null;
  /** 描画を打ち切る時間 (ミリ秒)。 */
  timeoutMs?: number;
}

/** 既定の Web Worker の作成。対応していない環境と、作成に失敗した場合は `null`。 */
function createDefaultWorker(): BrowserRenderWorkerLike | null {
  if (typeof Worker === 'undefined') {
    return null;
  }
  try {
    return new Worker(new URL('./browserRenderWorker.ts', import.meta.url), {
      type: 'module',
    });
  } catch {
    return null;
  }
}

/**
 * Markdown の描画を始める。
 *
 * @param markdown - 描画する本文。
 * @param options - 描画の指定。`assetBaseUrl` は画像のパスに前置する API のベース URL、`documentTitle` は画面が本文の上に出すタイトル。
 * @param dependencies - 差し替え可能な依存。テストで Web Worker を差し替える。
 * @returns 結果の `Promise` と、取り消しの関数。
 */
export function startBrowserRender(
  markdown: string,
  options: { assetBaseUrl?: string; documentTitle?: string } = {},
  dependencies: StartBrowserRenderDependencies = {},
): BrowserRenderJob {
  const createWorker = dependencies.createWorker ?? createDefaultWorker;
  const timeoutMs = dependencies.timeoutMs ?? BROWSER_RENDER_TIMEOUT_MS;
  let worker: BrowserRenderWorkerLike | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let isSettled = false;
  let rejectResult: (reason: unknown) => void = () => {};

  /** 後始末をして、まだ決まっていなければ決める。 */
  const settle = (action: () => void) => {
    if (isSettled) return;
    isSettled = true;
    clearTimeout(timer);
    worker?.terminate();
    worker = null;
    action();
  };

  const result = new Promise<string>((resolve, reject) => {
    rejectResult = reject;
    worker = createWorker();
    if (worker === null) {
      settle(() =>
        reject(new BrowserRenderFailedError('描画の準備に失敗しました。')),
      );
      return;
    }
    worker.onmessage = (event) => {
      const response = event.data;
      if (response.ok) {
        settle(() => resolve(response.html));
      } else {
        settle(() => reject(new BrowserRenderFailedError(response.message)));
      }
    };
    worker.onmessageerror = () => {
      settle(() =>
        reject(
          new BrowserRenderFailedError('描画の結果を受け取れませんでした。'),
        ),
      );
    };
    worker.onerror = () => {
      settle(() =>
        reject(new BrowserRenderFailedError('描画の実行に失敗しました。')),
      );
    };
    timer = setTimeout(() => {
      settle(() =>
        reject(
          new BrowserRenderFailedError('描画が時間内に終わりませんでした。'),
        ),
      );
    }, timeoutMs);
    worker.postMessage({
      markdown,
      assetBaseUrl: options.assetBaseUrl,
      documentTitle: options.documentTitle,
    });
  });

  return {
    result,
    cancel: () => {
      settle(() => rejectResult(new BrowserRenderCancelledError()));
    },
  };
}
