/**
 * 文書の OGP 画像 (題名と説明を描いた PNG) をブラウザで生成する。
 *
 * Discord などの展開で、文書ごとの題名が見える画像にするための処理である。
 * 描画と PNG への変換はブラウザの Canvas で行い、Workers の CPU 時間を使わない。
 * 画像は付加的な情報のため、生成に失敗した場合は `null` を返し、公開や更新を止めない。
 *
 * @module
 */
import { MAX_OGP_IMAGE_SIZE } from '@patto-md/shared';

/** 画像の幅 (px)。 */
export const OGP_IMAGE_WIDTH = 1200;

/** 画像の高さ (px)。 */
export const OGP_IMAGE_HEIGHT = 630;

/** 描画に使う、同一オリジンのロゴの URL。 */
export const OGP_IMAGE_LOGO_PATH = '/logo.png';

/** 題名の最大行数。 */
const TITLE_MAX_LINES = 3;

/** 本文の領域の幅 (px)。左の余白を除いた、折り返しの幅である。 */
const TEXT_WIDTH = 1080;

/** 左の余白 (px)。 */
const MARGIN_LEFT = 60;

/** 文字の描画に使うフォントの候補。端末にある日本語のフォントへ順に落とす。 */
const FONT_FAMILY =
  '"Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic", "Noto Sans CJK JP", "Noto Sans JP", Meiryo, system-ui, sans-serif';

/** ロゴの読み込みを待つ時間の上限 (ミリ秒)。応答が返らない場合に、公開を止めないための値である。 */
const LOGO_TIMEOUT_MS = 5000;

/** 画像に載せる標語。 */
const TAGLINE = 'Markdownを、パッと共有。';

/** 画像に描く内容。 */
export interface OgpImageSource {
  /** 文書の題名。 */
  title: string;
  /** 文書の説明。無い場合は描かない。 */
  description?: string | null;
}

/** 描画に必要な 2D コンテキストの範囲。`Canvas` と `OffscreenCanvas` のどちらでも満たす。 */
export type OgpDrawingContext = Pick<
  CanvasRenderingContext2D,
  | 'fillRect'
  | 'fillText'
  | 'drawImage'
  | 'measureText'
  | 'fillStyle'
  | 'font'
  | 'textBaseline'
>;

/** 画像を生成するための描画面。 */
export interface OgpCanvas {
  /** 2D コンテキスト。取得できない場合は `null`。 */
  context: OgpDrawingContext | null;
  /** 描いた内容を PNG にする。 */
  toPngBlob: () => Promise<Blob | null>;
}

/** 生成が使う外部の機能。テストで差し替える。 */
export interface OgpImageDependencies {
  /** 指定の大きさの描画面を作る。 */
  createCanvas: (width: number, height: number) => OgpCanvas;
  /** ロゴを読み込む。読み込めない場合は `null`。 */
  loadLogo: () => Promise<CanvasImageSource | null>;
}

/**
 * 指定の幅に収まるよう、文字列を折り返す。
 *
 * 英数字の連なりは 1 つの語として扱い、語の途中では折り返さない。
 * 語が 1 行に収まらない場合に限り、文字の単位で切る。
 * 最大行数を超える分は切り捨て、最後の行の末尾を「…」にする。
 * 結合文字を含む語 (ファイル名に多い NFD の表記) が途中で切れないよう、先に NFC へ正規化する。
 *
 * @param text - 折り返す文字列。空白の連なりは 1 つの空白にそろえる。
 * @param maxWidth - 1 行の最大幅。
 * @param maxLines - 最大行数。
 * @param measure - 文字列の幅を返す関数。描画時のフォントで測ること。
 * @returns 折り返した行。空の文字列では空配列。
 */
export function wrapText(
  text: string,
  maxWidth: number,
  maxLines: number,
  measure: (value: string) => number,
): string[] {
  // 空白は単独のトークンにする。語に空白を含めて測ると、行末の空白だけが次の行へ送られ、空の行や行頭の空白ができる。
  const tokens =
    text
      .normalize('NFC')
      .replace(/\s+/g, ' ')
      .trim()
      .match(/[A-Za-z0-9\u00C0-\u024F_.,:;/'’\-@#%+]+|./gu) ?? [];
  const lines: string[] = [];
  let line = '';
  let truncated = false;
  const pushLine = (value: string) => {
    const trimmed = value.trimEnd();
    if (!trimmed) {
      return;
    }
    if (lines.length < maxLines) {
      lines.push(trimmed);
    } else {
      truncated = true;
    }
  };

  for (const token of tokens) {
    if (token === ' ') {
      // 行頭の空白は捨てる。行末の空白は、行を確定するときに除く。
      if (line) {
        line += ' ';
      }
      continue;
    }
    if (measure(line + token) <= maxWidth) {
      line += token;
      continue;
    }
    if (line) {
      pushLine(line);
      line = '';
    }
    if (measure(token) <= maxWidth) {
      line = token;
      continue;
    }
    for (const character of Array.from(token)) {
      if (line && measure(line + character) > maxWidth) {
        pushLine(line);
        line = '';
      }
      line += character;
    }
  }
  pushLine(line);

  if (truncated && lines.length > 0) {
    let last = lines[lines.length - 1];
    while (last.length > 0 && measure(`${last}…`) > maxWidth) {
      last = Array.from(last).slice(0, -1).join('');
    }
    lines[lines.length - 1] = `${last}…`;
  }
  return lines;
}

/**
 * 画像の内容を描画面に描く。
 *
 * 紺の背景に、題名 (3 行まで)、説明 (2 行まで。題名が 3 行のときは 1 行)、左下にロゴと名称と標語を置く。
 * グラデーションは PNG の大きさを数倍にするため使わず、単色の帯で代える。
 *
 * @param context - 描画先の 2D コンテキスト。
 * @param source - 描く内容。
 * @param logo - ロゴ。`null` の場合はロゴを描かない。
 */
export function drawOgpImage(
  context: OgpDrawingContext,
  source: OgpImageSource,
  logo: CanvasImageSource | null,
): void {
  context.fillStyle = '#020c24';
  context.fillRect(0, 0, OGP_IMAGE_WIDTH, OGP_IMAGE_HEIGHT);
  context.fillStyle = '#0a1f4d';
  context.fillRect(0, 470, OGP_IMAGE_WIDTH, 160);

  context.textBaseline = 'top';
  context.fillStyle = '#ffffff';
  context.font = `700 64px ${FONT_FAMILY}`;
  const measure = (value: string) => context.measureText(value).width;
  const titleLines = wrapText(
    source.title,
    TEXT_WIDTH,
    TITLE_MAX_LINES,
    measure,
  );
  let y = 70;
  for (const line of titleLines) {
    context.fillText(line, MARGIN_LEFT, y);
    y += 84;
  }

  const description = source.description?.trim();
  if (description) {
    context.fillStyle = '#9fb3d9';
    context.font = `400 30px ${FONT_FAMILY}`;
    const descriptionLines = wrapText(
      description,
      TEXT_WIDTH,
      titleLines.length >= TITLE_MAX_LINES ? 1 : 2,
      measure,
    );
    for (const line of descriptionLines) {
      context.fillText(line, MARGIN_LEFT, y + 14);
      y += 44;
    }
  }

  if (logo) {
    context.drawImage(logo, MARGIN_LEFT, 500, 64, 64);
  }
  context.fillStyle = '#ffffff';
  context.font = `700 34px ${FONT_FAMILY}`;
  context.fillText('patto-md', 140, 516);
  context.fillStyle = '#facc15';
  context.font = `400 22px ${FONT_FAMILY}`;
  context.fillText(TAGLINE, 140, 556);
}

/** 実行環境の Canvas で描画面を作る。`OffscreenCanvas` があればそれを使う。 */
function createBrowserCanvas(width: number, height: number): OgpCanvas {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    return {
      context: canvas.getContext('2d'),
      toPngBlob: () => canvas.convertToBlob({ type: 'image/png' }),
    };
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return {
    context: canvas.getContext('2d'),
    toPngBlob: () =>
      new Promise((resolve) => canvas.toBlob(resolve, 'image/png')),
  };
}

/**
 * 同一オリジンのロゴを読み込む。
 *
 * 別のオリジンの画像を描くと Canvas が汚染され、PNG にできなくなるため、同一オリジンの URL だけを使う。
 */
async function loadBrowserLogo(): Promise<CanvasImageSource | null> {
  try {
    const response = await fetch(OGP_IMAGE_LOGO_PATH, {
      signal: AbortSignal.timeout(LOGO_TIMEOUT_MS),
    });
    if (!response.ok) {
      return null;
    }
    return await createImageBitmap(await response.blob());
  } catch {
    return null;
  }
}

/** 既定の外部の機能。 */
const browserDependencies: OgpImageDependencies = {
  createCanvas: createBrowserCanvas,
  loadLogo: loadBrowserLogo,
};

/**
 * 題名と説明から、OGP 画像 (PNG) を生成する。
 *
 * ロゴを読み込めない場合は、ロゴなしで描く。描画面を得られない場合、PNG にできない場合、
 * 大きさが上限を超える場合は、画像を付けないよう `null` を返す。
 *
 * @param source - 描く内容。
 * @param dependencies - 外部の機能。省くとブラウザの Canvas を使う。
 * @returns 生成した PNG。生成できない場合は `null`。
 */
export async function generateOgpImage(
  source: OgpImageSource,
  dependencies: OgpImageDependencies = browserDependencies,
): Promise<Blob | null> {
  try {
    const canvas = dependencies.createCanvas(OGP_IMAGE_WIDTH, OGP_IMAGE_HEIGHT);
    if (!canvas.context) {
      return null;
    }
    const logo = await dependencies.loadLogo().catch(() => null);
    drawOgpImage(canvas.context, source, logo);
    // ImageBitmap は GPU のメモリを持つため、描き終えたら解放する。
    if (logo && 'close' in logo && typeof logo.close === 'function') {
      logo.close();
    }
    const blob = await canvas.toPngBlob();
    if (!blob || blob.size === 0 || blob.size > MAX_OGP_IMAGE_SIZE) {
      return null;
    }
    return blob;
  } catch {
    return null;
  }
}
