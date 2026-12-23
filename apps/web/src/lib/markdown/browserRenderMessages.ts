/** メインスレッドから Web Worker へ送る、Markdown の描画の依頼。 */
export interface BrowserRenderRequest {
  /** 描画する Markdown の本文。 */
  markdown: string;
  /** `/api/assets/` で始まる画像のパスに前置する API のベース URL。 */
  assetBaseUrl?: string;
  /** 画面が本文の上に出す文書のタイトル。 */
  documentTitle?: string;
}

/** Web Worker からメインスレッドへ返す、Markdown の描画の結果。 */
export type BrowserRenderResponse =
  | {
      ok: true;
      /** サニタイズ済みの HTML。 */
      html: string;
    }
  | {
      ok: false;
      /** 失敗の内容。 */
      message: string;
    };
