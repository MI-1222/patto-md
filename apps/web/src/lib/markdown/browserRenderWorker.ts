/**
 * Markdown を HTML へ描画する Web Worker の入口。
 *
 * サーバーで描画しない大きい文書と深い入れ子の文書を、画面を止めずに描画するため、
 * `browserRenderClient.ts` から起動する。依頼を 1 件受け取り、描画の結果か失敗を返す。
 * サニタイズは `renderMarkdown` のパイプラインに含まれるため、返す HTML は挿入してよい。
 *
 * @module
 */

import type {
  BrowserRenderRequest,
  BrowserRenderResponse,
} from './browserRenderMessages';
import { renderMarkdown } from './renderer';

/** Web Worker のグローバルのうち、使う部分だけの形。 */
interface WorkerScope {
  onmessage: ((event: MessageEvent<BrowserRenderRequest>) => void) | null;
  postMessage(message: BrowserRenderResponse): void;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = (event) => {
  const { markdown, assetBaseUrl, documentTitle } = event.data;
  renderMarkdown(markdown, { assetBaseUrl, documentTitle }).then(
    ({ html }) => {
      scope.postMessage({ ok: true, html });
    },
    (error: unknown) => {
      scope.postMessage({
        ok: false,
        message:
          error instanceof Error ? error.message : '描画に失敗しました。',
      });
    },
  );
};
