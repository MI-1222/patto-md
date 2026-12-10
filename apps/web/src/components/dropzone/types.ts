/**
 * ドロップゾーン関連の型定義および状態定義。
 */

/**
 * 仮想ファイル情報インターフェース。
 * 相対パス情報を保持する。
 */
export interface VirtualFile {
  /** ファイル実体。 */
  file: File;
  /** 相対パス(例: "images/screenshot.png" または "README.md")。 */
  relativePath: string;
  /** 単一ファイルサイズ制約エラーの有無。 */
  isSizeExceeded: boolean;
  /** 未許可MIMEタイプエラーの有無。 */
  isTypeUnsupported: boolean;
}

/** 分類済みファイル群インターフェース。 */
export interface ParsedFiles {
  /**
   * 本文にする Markdown ファイル。
   * Markdown が複数ある場合は、浅い階層のものを初期値にし、利用者が `otherMarkdownFiles` から選び直せる。
   */
  markdownFile: VirtualFile | null;
  /** 本文の候補のうち、本文にしていない Markdown ファイル。添付としては扱わない。 */
  otherMarkdownFiles: VirtualFile[];
  /** 添付アセットファイルマップ(キー: 相対パス)。 */
  assetFiles: Map<string, VirtualFile>;
  /**
   * 受け付けた全ファイルの合計サイズ(バイト単位)。
   * 本文から参照されないファイルも含む。公開できるかの判定は `assessPublishFiles` で、アップロードする分だけで行う。
   */
  totalSize: number;
}

/** ドロップゾーンのインタラクション状態型。 */
export type DropZoneStatus = 'idle' | 'dragover' | 'ready';
