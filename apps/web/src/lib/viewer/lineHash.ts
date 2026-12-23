/**
 * 行番号リンクの URL ハッシュの解析と構築。
 *
 * DOM に触れない純粋な処理だけを置く。`#L15`、`#L15-L30` の形式を扱う。
 *
 * @module
 */

/** パースされた行番号範囲情報。 */
export interface LineRange {
  /** 開始行番号(1始まり)。 */
  startLine: number;
  /** 終了行番号(1始まり)。単一行指定の場合は `startLine` と同値。 */
  endLine: number;
}

/**
 * URLハッシュフラグメントから行番号範囲を解析する。
 *
 * `#L15`, `#L15-L30`, `#L15-30`, `#L30-L15`(逆順) を受け付ける。
 * `#edit_token=...` など `#L` 以外で始まるハッシュは無視して `null` を返却する。
 *
 * @param hash - 解析対象のURLハッシュ文字列(例: `#L15` または `#L15-L30`)。
 * @returns 抽出された行番号範囲。一致しない場合は `null`。
 */
export function parseLineHash(hash: string): LineRange | null {
  if (!hash || typeof hash !== 'string') {
    return null;
  }

  const trimmed = hash.trim();
  /** `#L` から始まる行指定のみを対象とする正規表現。 */
  const match = trimmed.match(/^#L(\d+)(?:[-~]L?(\d+))?$/i);
  if (!match) {
    return null;
  }

  const rawStart = parseInt(match[1], 10);
  const rawEnd = match[2] ? parseInt(match[2], 10) : rawStart;

  if (
    Number.isNaN(rawStart) ||
    Number.isNaN(rawEnd) ||
    rawStart <= 0 ||
    rawEnd <= 0
  ) {
    return null;
  }

  return {
    startLine: Math.min(rawStart, rawEnd),
    endLine: Math.max(rawStart, rawEnd),
  };
}

/**
 * 開始行と終了行から標準形式の行ハッシュ文字列を生成する。
 *
 * @param startLine - 開始行番号。
 * @param endLine - 終了行番号(任意)。省略時または開始行と同値の場合は単一行形式。
 * @returns 整形されたハッシュ文字列(例: `#L15` または `#L15-L30`)。
 */
export function formatLineHash(startLine: number, endLine?: number): string {
  if (!endLine || startLine === endLine) {
    return `#L${startLine}`;
  }

  const min = Math.min(startLine, endLine);
  const max = Math.max(startLine, endLine);
  return `#L${min}-L${max}`;
}

/**
 * 共有用クリーンURLに行ハッシュを付与したパーマリンクを構築する。
 * 管理トークンなどの既存ハッシュは安全に排除される。
 *
 * @param currentUrl - 現在のフルURLまたは相対パス。
 * @param startLine - 開始行番号。
 * @param endLine - 終了行番号(任意)。
 * @returns 構築された共有URL。
 */
export function buildLineShareUrl(
  currentUrl: string,
  startLine: number,
  endLine?: number,
): string {
  try {
    const url = new URL(currentUrl, 'http://localhost');
    const hash = formatLineHash(startLine, endLine);

    if (currentUrl.startsWith('/')) {
      return `${url.pathname}${url.search}${hash}`;
    }

    return `${url.origin}${url.pathname}${url.search}${hash}`;
  } catch {
    const hash = formatLineHash(startLine, endLine);
    const cleanUrl = currentUrl.split('#')[0];
    return `${cleanUrl}${hash}`;
  }
}
