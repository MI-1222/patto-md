/** 描画の置き場所と、ブラウザへ回す理由。 */
export type RenderPlacement =
  | { placement: 'server' }
  | { placement: 'browser'; reason: 'too-large' | 'too-deep' };

/** 描画の置き場所を決める上限。 */
export interface RenderPlacementLimits {
  /** サーバーで描画する本文の UTF-8 での大きさの上限 (バイト)。 */
  maxBytes: number;
  /** サーバーで描画する入れ子 (引用とリスト) の深さの上限。 */
  maxNestingDepth: number;
}

/**
 * 既定の上限。
 *
 * 大きさの上限 (8KiB) は暫定の値である。手元の Node.js での計測 (2.4KB が約 10ms、12KB が約 34ms) の傾きでは、
 * Workers の無料枠の CPU 時間 (1 回 10ms) を超えるのは約 2.4KB からになる。ただし、Workers での実測ではない。
 * 上限を小さくするほど、ブラウザで描画する文書が増え、初回の表示と検索エンジンへの見え方に影響する。
 * 本番の実測 (描画の CPU 時間) を得て見直す。
 */
export const DEFAULT_RENDER_PLACEMENT_LIMITS: RenderPlacementLimits = {
  maxBytes: 8 * 1024,
  maxNestingDepth: 32,
};

/**
 * 本文の UTF-8 での大きさを返す。
 * 上限を超えることが文字数だけで分かる場合は、全体を符号化せずに上限より大きい値を返す。
 *
 * @param markdown - 対象の本文。
 * @param limit - 比べる上限 (バイト)。
 * @returns UTF-8 でのバイト数の見積もり。上限を超えるかどうかの判定に使える。文字数が上限を超える場合は文字数、3 倍しても上限以下の場合は文字数の 3 倍を返す。
 */
function measureUtf8Bytes(markdown: string, limit: number): number {
  // 1 文字は UTF-8 で 1 バイト以上になる。
  if (markdown.length > limit) {
    return markdown.length;
  }
  // 1 文字は UTF-16 の 1 コード単位あたり最大 3 バイトになる。
  if (markdown.length * 3 <= limit) {
    return markdown.length * 3;
  }
  return new TextEncoder().encode(markdown).length;
}

/** 先頭の BOM。Markdown の解析では読み飛ばされる。 */
const BYTE_ORDER_MARK = '\uFEFF';

/** 行の区切り (CRLF、CR のみ、LF)。 */
const LINE_BREAK_PATTERN = /\r\n|\r|\n/;

/** 水平線の行。リストの印と同じ文字が並ぶが、入れ子ではない。 */
const THEMATIC_BREAK_PATTERN = /^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$/;

/** 行頭で入れ子を作る印 (引用、リスト、脚注の定義) と、その間の空白を、順不同で繰り返し読む正規表現。 */
const NESTING_PREFIX_PATTERN =
  /^(?:[ \t]+|>|(?:[-*+]|\d{1,9}[.)])(?=[ \t]|$)|\[\^(?:\\[^\s]|[^\]\\\s])*\]:)+/;

/** 入れ子の印を 1 つずつ取り出す正規表現。 */
const NESTING_MARKER_PATTERN =
  />|(?:[-*+]|\d{1,9}[.)])(?=[ \t]|$)|\[\^(?:\\[^\s]|[^\]\\\s])*\]:/g;

/**
 * 行頭の印の列から、字下げの幅を測る。
 *
 * 行頭の空白は、全体を字下げとして数える。印の間の空白は、1 つの区切りを除いた分を字下げとして数える
 * (`> > a` は 0、`>   - a` は 2)。タブは 4 文字として数える。
 *
 * @param prefix - 行頭の印と空白の列。
 * @returns 字下げの幅。
 */
function measureIndentation(prefix: string): number {
  let width = 0;
  const runs = prefix.split(NESTING_MARKER_PATTERN);
  runs.forEach((run, index) => {
    const runWidth = run.replace(/\t/g, '    ').length;
    width += index === 0 ? runWidth : Math.max(0, runWidth - 1);
  });
  return width;
}

/**
 * 本文の入れ子 (引用、リスト、脚注の定義) の深さを、行頭の印から軽く見積もる。
 *
 * 解析はしない。行ごとに、行頭の印の数と、字下げの 2 文字ごとを足した最大値を返す。
 * 引用とリストの印は、順序によらず数える (`- > > a` も `> - a` も同じ)。
 * 印のある行の字下げ (行頭と、印の間の余分な空白) は、リストの入れ子とみなして足す。
 * 水平線 (`- - -`) は数えない。字下げだけの行 (段落の字下げ、コードブロック) も数えない。
 * 構文の解釈より大きく、または小さく見積もることがある。小さく見積もった場合の安全網は、サーバーの描画の例外の捕捉である。
 *
 * @param markdown - 対象の本文。
 * @returns 入れ子の深さの見積もり。入れ子が無ければ 0。
 */
export function estimateNestingDepth(markdown: string): number {
  const text = markdown.startsWith(BYTE_ORDER_MARK)
    ? markdown.slice(1)
    : markdown;
  let maxDepth = 0;
  for (const line of text.split(LINE_BREAK_PATTERN)) {
    const prefix = NESTING_PREFIX_PATTERN.exec(line)?.[0];
    if (prefix === undefined || THEMATIC_BREAK_PATTERN.test(line)) {
      continue;
    }
    const markerCount = prefix.match(NESTING_MARKER_PATTERN)?.length ?? 0;
    if (markerCount === 0) {
      continue;
    }
    const depth = markerCount + Math.floor(measureIndentation(prefix) / 2);
    if (depth > maxDepth) {
      maxDepth = depth;
    }
  }
  return maxDepth;
}

/**
 * 閲覧ページの描画をサーバーで行うか、ブラウザへ回すかを決める。
 *
 * 描画の CPU 時間は本文の大きさに比例し、深い入れ子はスタックの溢れを起こす。
 * この関数の判定と、閲覧ページでのその後の流れを次の図に示す。
 *
 * ```mermaid
 * flowchart TD
 *   Size{{"本文が<br>maxBytes 超"}}
 *   Size -->|"はい"| Large["browser<br>（too-large）"]
 *   Size -->|"いいえ"| Depth{{"深さの見積もりが<br>maxNestingDepth 超"}}
 *   Depth -->|"はい"| Deep["browser<br>（too-deep）"]
 *   Depth -->|"いいえ"| Server["server"]
 *   Server --> Render{{"サーバーの描画で例外"}}
 *   Render -->|"ない"| Html["描画した HTML を返す"]
 *   Render -->|"ある"| Worker["ブラウザの<br>Web Worker で描画"]
 *   Large --> Worker
 *   Deep --> Worker
 *   Worker -->|"成功"| Replace["本文を HTML に<br>差し替える"]
 *   Worker -->|"失敗・時間切れ"| Source["原文の表示を残す"]
 * ```
 *
 * 例外の捕捉は、深さの見積もりが実際より小さかった場合の安全網である。
 *
 * @param markdown - 対象の本文。
 * @param limits - 上限。省略時は既定の上限。
 * @returns 描画の置き場所。両方の上限を超える場合は、大きさを理由にする。
 */
export function decideRenderPlacement(
  markdown: string,
  limits: RenderPlacementLimits = DEFAULT_RENDER_PLACEMENT_LIMITS,
): RenderPlacement {
  if (measureUtf8Bytes(markdown, limits.maxBytes) > limits.maxBytes) {
    return { placement: 'browser', reason: 'too-large' };
  }
  if (estimateNestingDepth(markdown) > limits.maxNestingDepth) {
    return { placement: 'browser', reason: 'too-deep' };
  }
  return { placement: 'server' };
}
