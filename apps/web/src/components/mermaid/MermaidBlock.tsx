import React, { useState, useEffect, type FC } from 'react';
import {
  MERMAID_TOOL_BUTTON_CLASS,
  MERMAID_TOOLBAR_CLASS,
  renderMermaidToSvg,
  openMermaidModal,
} from '../../lib/mermaid/renderer';
import { useTransientValue } from '../../lib/ui/useTransientValue';

/** `MermaidBlock` コンポーネントのプロパティ定義。 */
export interface MermaidBlockProps {
  /** 描画対象のMermaidコード文字列。 */
  code: string;
}

/**
 * Reactコンテキスト内でMermaidダイアグラムを動的に描画するコンポーネント。
 *
 * `MarkdownPreview` 等のASTベースプレビューにおいて、クライアントサイドでSVGを描画し、
 * テーマ連動、構文エラー時のフォールバック、拡大モーダル、および生コードコピートグル機能を提供する。
 */
export const MermaidBlock: FC<MermaidBlockProps> = ({ code }) => {
  /** レンダリング済みのインラインSVG文字列。 */
  const [svg, setSvg] = useState<string | null>(null);
  /** レンダリング失敗時のエラーメッセージ。 */
  const [error, setError] = useState<string | null>(null);
  /** 原本コードの表示トグル状態。 */
  const [isShowingCode, setIsShowingCode] = useState<boolean>(false);
  /** 一定時間だけ表示する、コピーの結果。 */
  const { value: copyResult, show: showCopyResult } = useTransientValue<
    'success' | 'failure'
  >(1500);

  /** 前後の空白を除去したMermaidコード文字列。 */
  const trimmedCode = code.trim();

  useEffect(() => {
    let isMounted = true;

    /** MermaidコードをパースしてSVGを生成・状態更新する非同期処理。 */
    async function generateSvg() {
      if (!trimmedCode) {
        setSvg(null);
        setError('ダイアグラムのコードが空です。');
        return;
      }

      const result = await renderMermaidToSvg(trimmedCode);
      if (!isMounted) {
        return;
      }

      if (result.error) {
        setError(result.error);
        setSvg(null);
      } else {
        setError(null);
        setSvg(result.svg || null);
      }
    }

    void generateSvg();

    return () => {
      isMounted = false;
    };
  }, [trimmedCode]);

  /** 原本コードをクリップボードにコピーするハンドラー。 */
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(trimmedCode);
      showCopyResult('success');
    } catch {
      showCopyResult('failure');
    }
  };

  return (
    <div
      className="mermaid-block relative my-6 overflow-hidden rounded-xl border border-neutral-800 bg-neutral-950/70 backdrop-blur-sm"
      data-mermaid-rendered={svg || error ? 'true' : 'false'}
    >
      <div className={MERMAID_TOOLBAR_CLASS}>
        <div className="flex items-center gap-2">
          {error ? (
            <span className="inline-flex items-center gap-1.5 rounded border border-danger/40 bg-danger/10 px-2 py-0.5 text-xs font-medium text-danger">
              <svg className="size-3.5" viewBox="0 0 20 20" fill="currentColor">
                <path
                  fillRule="evenodd"
                  d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z"
                  clipRule="evenodd"
                />
              </svg>
              Mermaid構文エラー
            </span>
          ) : (
            <span className="font-mono text-xs font-medium tracking-wide">
              Mermaid
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCopy}
            className={`${MERMAID_TOOL_BUTTON_CLASS} ${
              copyResult === 'success'
                ? 'text-success'
                : copyResult === 'failure'
                  ? 'text-danger'
                  : ''
            }`}
          >
            {copyResult === 'success'
              ? 'コピー完了'
              : copyResult === 'failure'
                ? 'コピー失敗'
                : 'コピー'}
          </button>

          {!error && svg && (
            <>
              <button
                type="button"
                onClick={() => setIsShowingCode(!isShowingCode)}
                className={MERMAID_TOOL_BUTTON_CLASS}
              >
                {isShowingCode ? '図を表示' : 'コード'}
              </button>
              <button
                type="button"
                onClick={(event) =>
                  openMermaidModal(svg, undefined, event.currentTarget)
                }
                className={MERMAID_TOOL_BUTTON_CLASS}
              >
                拡大
              </button>
            </>
          )}
        </div>
      </div>

      {error ? (
        <div>
          <div className="border-b border-danger/40 bg-danger/10 px-4 py-2 font-mono text-xs text-red-300">
            {error}
          </div>
          <div className="overflow-x-auto bg-neutral-950/80 p-4">
            <pre className="font-mono text-xs text-neutral-300">
              <code>{trimmedCode}</code>
            </pre>
          </div>
        </div>
      ) : isShowingCode ? (
        <div className="overflow-x-auto bg-neutral-950/80 p-4">
          <pre className="font-mono text-xs text-neutral-300">
            <code>{trimmedCode}</code>
          </pre>
        </div>
      ) : svg ? (
        <div
          className="mermaid-rendered flex min-h-18 items-center justify-center overflow-x-auto p-5 [&>svg]:h-auto [&>svg]:max-w-full"
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      ) : (
        <div className="flex min-h-18 items-center justify-center p-5 text-xs text-fg-subtle">
          ダイアグラムを描画中...
        </div>
      )}
    </div>
  );
};
