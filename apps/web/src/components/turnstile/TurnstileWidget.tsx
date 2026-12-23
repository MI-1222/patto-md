import {
  useEffect,
  useRef,
  useState,
  useImperativeHandle,
  forwardRef,
} from 'react';
import { TURNSTILE_TEST_SITE_KEY_PASS } from '@patto-md/shared';

/** `TurnstileWidget` コンポーネントの操作ハンドル型定義。 */
export interface TurnstileWidgetHandle {
  /** ウィジェットを明示的にリセットし、トークンを再取得する。 */
  reset: () => void;
}

/** `TurnstileWidget` コンポーネントのプロパティ定義。 */
export interface TurnstileWidgetProps {
  /**
   * Turnstile サイトキー。
   * 未指定時は環境変数 `PUBLIC_TURNSTILE_SITE_KEY` または公式ダミーキーを使用する。
   */
  siteKey?: string;
  /** チャレンジ成功時のコールバック関数。 */
  onSuccess: (token: string) => void;
  /** トークン有効期限切れ時のコールバック関数。 */
  onExpire?: () => void;
  /** チャレンジ失敗・エラー時と、スクリプトの読み込みの時間切れ時のコールバック関数。 */
  onError?: (error?: unknown) => void;
  /** 失敗の表示を消して、検証をやり直すときのコールバック関数。 */
  onRetry?: () => void;
  /** 表示テーマ (`'dark'` | `'light'` | `'auto'`)。既定値は `'dark'`。 */
  theme?: 'dark' | 'light' | 'auto';
  /** ウィジェットサイズ (`'normal'` | `'compact'` | `'flexible'`)。既定値は `'flexible'`。 */
  size?: 'normal' | 'compact' | 'flexible';
  /** 追加クラス名。 */
  className?: string;
}

/** 失敗の種類。`load` はスクリプトの読み込み、`verify` は検証の失敗。 */
type TurnstileFailure = 'load' | 'verify';

/** 失敗の種類ごとの、利用者に示す文言。 */
const FAILURE_MESSAGES: Record<TurnstileFailure, string> = {
  load: 'ボット検証の読み込みに失敗しました。',
  verify: 'ボット検証に失敗しました。',
};

/** 失敗の表示に添える、遮断の可能性の案内。 */
const FAILURE_GUIDANCE =
  '広告ブロックなどの拡張機能や、ネットワークが challenges.cloudflare.com を遮断していないか確認してください。';

/** スクリプトの読み込みを失敗とみなすまでの時間 (ミリ秒)。 */
const SCRIPT_TIMEOUT_MS = 10_000;

/** 読み込みに失敗した Turnstile のスクリプトの要素を差し替えて、取得し直す。 */
function reloadTurnstileScript(): void {
  const src =
    'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  document
    .querySelector(
      'script[src^="https://challenges.cloudflare.com/turnstile/"]',
    )
    ?.remove();
  const script = document.createElement('script');
  script.src = src;
  script.async = true;
  document.head.appendChild(script);
}

/**
 * 読み込み済みの Turnstile の API を返す。
 *
 * `id="turnstile"` の要素 (本文の見出しなど) があると、スクリプトの読み込み前の
 * `window.turnstile` はその要素を返す (名前付きアクセス)。
 * 値の有無だけでは判定せず、`render` が関数であるかを確かめる。
 *
 * @returns 読み込み済みの API。読み込み前の場合は `null`。
 */
function getTurnstileApi(): TurnstileApi | null {
  const candidate: unknown = window.turnstile;
  if (
    typeof candidate === 'object' &&
    candidate !== null &&
    typeof (candidate as { render?: unknown }).render === 'function'
  ) {
    return candidate as TurnstileApi;
  }
  return null;
}

/**
 * Cloudflare Turnstile ボット検証ウィジェットコンポーネント。
 *
 * 公式スクリプト (`challenges.cloudflare.com`) の読み込み状態を監視し、
 * 非対話型チャレンジを実行してトークンを取得する。
 * 読み込みや検証に失敗した場合は、理由の案内と再試行のボタンを表示する。
 * 再試行は、ページを再読み込みせずに検証だけをやり直す。
 */
export const TurnstileWidget = forwardRef<
  TurnstileWidgetHandle,
  TurnstileWidgetProps
>(function TurnstileWidget(
  {
    siteKey,
    onSuccess,
    onExpire,
    onError,
    onRetry,
    theme = 'dark',
    size = 'flexible',
    className = '',
  },
  ref,
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);

  const [failure, setFailure] = useState<TurnstileFailure | null>(null);
  /** 値を進めると、ウィジェットの初期化をやり直す。 */
  const [attempt, setAttempt] = useState(0);

  const callbacksRef = useRef({ onSuccess, onExpire, onError, onRetry });
  callbacksRef.current = { onSuccess, onExpire, onError, onRetry };

  useImperativeHandle(ref, () => ({
    reset: () => {
      const turnstile = getTurnstileApi();
      if (widgetIdRef.current && turnstile) {
        try {
          turnstile.reset(widgetIdRef.current);
          setFailure(null);
          callbacksRef.current.onRetry?.();
        } catch (error) {
          console.warn('Turnstile ウィジェットのリセットに失敗:', error);
        }
      }
    },
  }));

  /** 失敗の表示を消して、検証をやり直す。 */
  const handleRetry = () => {
    setFailure(null);
    callbacksRef.current.onRetry?.();

    const turnstile = getTurnstileApi();
    if (turnstile && widgetIdRef.current) {
      try {
        turnstile.reset(widgetIdRef.current);
        return;
      } catch (error) {
        console.warn('Turnstile ウィジェットのリセットに失敗:', error);
      }
    }
    if (!turnstile) {
      reloadTurnstileScript();
    }
    setAttempt((current) => current + 1);
  };

  useEffect(() => {
    if (typeof window === 'undefined' || !containerRef.current) {
      return;
    }

    const resolvedSiteKey =
      siteKey ||
      import.meta.env?.PUBLIC_TURNSTILE_SITE_KEY ||
      TURNSTILE_TEST_SITE_KEY_PASS;

    let isDisposed = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;

    /** 失敗を表示して、呼び出し元へ通知する。 */
    const fail = (kind: TurnstileFailure, error?: unknown) => {
      setFailure(kind);
      callbacksRef.current.onError?.(error);
    };

    /** ウィジェットを初期化・描画する内部関数。 */
    const mountWidget = () => {
      const turnstile = getTurnstileApi();
      if (isDisposed || !containerRef.current || !turnstile) {
        return;
      }

      if (widgetIdRef.current) {
        try {
          turnstile.remove(widgetIdRef.current);
        } catch {
          /* noop */
        }
        widgetIdRef.current = null;
      }

      try {
        const id = turnstile.render(containerRef.current, {
          sitekey: resolvedSiteKey,
          theme,
          size,
          callback: (token: string) => {
            if (!isDisposed) {
              setFailure(null);
              callbacksRef.current.onSuccess(token);
            }
          },
          'expired-callback': () => {
            if (!isDisposed) {
              callbacksRef.current.onExpire?.();
              if (widgetIdRef.current) {
                try {
                  turnstile.reset(widgetIdRef.current);
                } catch {
                  /* noop */
                }
              }
            }
          },
          'error-callback': (err?: unknown) => {
            if (!isDisposed) {
              console.warn('Turnstile 検証エラー検知:', err);
              fail('verify', err);
            }
          },
          'unsupported-callback': () => {
            if (!isDisposed) {
              console.warn('Turnstile が対応していないブラウザ。');
              fail('verify');
            }
          },
        });
        widgetIdRef.current = id;
      } catch (error) {
        console.error('Turnstile ウィジェットの描画に失敗:', error);
        fail('verify', error);
      }
    };

    if (getTurnstileApi()) {
      mountWidget();
    } else {
      let elapsed = 0;
      pollTimer = setInterval(() => {
        elapsed += 100;
        if (getTurnstileApi()) {
          if (pollTimer) clearInterval(pollTimer);
          // 時間切れの後に読み込めた場合は、失敗の表示を消して描画する。
          if (elapsed > SCRIPT_TIMEOUT_MS) {
            setFailure(null);
            callbacksRef.current.onRetry?.();
          }
          mountWidget();
        } else if (
          elapsed > SCRIPT_TIMEOUT_MS &&
          elapsed <= SCRIPT_TIMEOUT_MS + 100
        ) {
          console.warn(
            'Turnstile APIスクリプトの読み込みがタイムアウトしました。',
          );
          fail('load');
        }
      }, 100);
    }

    return () => {
      isDisposed = true;
      if (pollTimer) {
        clearInterval(pollTimer);
      }
      const turnstile = getTurnstileApi();
      if (widgetIdRef.current && turnstile) {
        try {
          turnstile.remove(widgetIdRef.current);
        } catch {
          /* noop */
        }
        widgetIdRef.current = null;
      }
    };
  }, [siteKey, theme, size, attempt]);

  return (
    <div className={`flex flex-col items-center gap-2 ${className}`}>
      <div
        ref={containerRef}
        className={`flex items-center justify-center ${
          failure === 'load' ? '' : 'min-h-16.25'
        }`}
      />
      {failure && (
        <div
          role="alert"
          className="max-w-sm rounded-xl border border-red-500/30 bg-red-950/20 p-3 text-left text-xs text-red-300"
        >
          <p className="font-semibold">{FAILURE_MESSAGES[failure]}</p>
          <p className="mt-1 text-red-400">{FAILURE_GUIDANCE}</p>
          <div className="mt-2 flex justify-end">
            <button
              type="button"
              onClick={handleRetry}
              className="min-h-8 rounded-lg border border-neutral-600 px-3 text-neutral-200 hover:bg-neutral-800"
            >
              再試行
            </button>
          </div>
        </div>
      )}
    </div>
  );
});
