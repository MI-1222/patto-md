import { MAX_OGP_IMAGE_SIZE } from '@patto-md/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  drawOgpImage,
  generateOgpImage,
  OGP_IMAGE_HEIGHT,
  OGP_IMAGE_LOGO_PATH,
  OGP_IMAGE_WIDTH,
  wrapText,
  type OgpCanvas,
  type OgpDrawingContext,
} from '../image';

/** 半角を 10、それ以外を 20 とする、テスト用の文字幅。 */
const measure = (value: string) =>
  Array.from(value).reduce(
    (sum, character) => sum + (character.charCodeAt(0) < 128 ? 10 : 20),
    0,
  );

/** 描画の呼び出しを記録する、テスト用のコンテキスト。 */
function createContext() {
  const texts: Array<{ text: string; x: number; y: number }> = [];
  const images: unknown[] = [];
  const logoArguments: unknown[][] = [];
  /** 幅を測った時点のフォント。 */
  const measuredFonts: string[] = [];
  const context = {
    fillStyle: '',
    font: '',
    textBaseline: 'alphabetic',
    fillRect: vi.fn(),
    fillText: (text: string, x: number, y: number) => {
      texts.push({ text, x, y });
    },
    drawImage: (image: unknown, ...rest: unknown[]) => {
      images.push(image);
      logoArguments.push(rest);
    },
    measureText: (value: string) => {
      measuredFonts.push(context.font);
      return { width: measure(value) };
    },
  } as unknown as OgpDrawingContext;
  return { context, texts, images, logoArguments, measuredFonts };
}

describe('折り返し (`wrapText`)', () => {
  it('幅に収まる文字列は 1 行のまま返すこと。', () => {
    expect(wrapText('週次レポート', 1000, 3, measure)).toEqual([
      '週次レポート',
    ]);
  });

  it('空の文字列と空白だけの文字列は、空配列を返すこと。', () => {
    expect(wrapText('', 1000, 3, measure)).toEqual([]);
    expect(wrapText('  \n\t ', 1000, 3, measure)).toEqual([]);
  });

  it('英数字の語は、語の途中で折り返さないこと。', () => {
    // 1 行 100 (半角 10 文字) で、各語は 5 文字。
    expect(wrapText('alpha bravo charlie', 100, 5, measure)).toEqual([
      'alpha',
      'bravo',
      'charlie',
    ]);
  });

  it('1 行に収まらない語は、文字の単位で切ること。', () => {
    expect(wrapText('abcdefghijklmnop', 100, 5, measure)).toEqual([
      'abcdefghij',
      'klmnop',
    ]);
  });

  it('日本語は文字の単位で折り返すこと。', () => {
    // 1 行 100 (全角 5 文字)。
    expect(wrapText('あいうえおかきくけこ', 100, 5, measure)).toEqual([
      'あいうえお',
      'かきくけこ',
    ]);
  });

  it('最大行数を超える分を切り捨て、最後の行の末尾を「…」にして幅に収めること。', () => {
    const lines = wrapText('あいうえおかきくけこさしすせそ', 100, 2, measure);

    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe('あいうえお');
    // 1 行 100 に収まる、「…」(幅 20) の前の 4 文字が残る。
    expect(lines[1]).toBe('かきくけ…');
    expect(measure(lines[1])).toBeLessThanOrEqual(100);
  });

  it('最大行数ちょうどに収まる場合は、「…」を付けないこと。', () => {
    expect(wrapText('あいうえおかきくけこ', 100, 2, measure)).toEqual([
      'あいうえお',
      'かきくけこ',
    ]);
  });

  it('行末の空白だけが次の行へ送られず、空の行もできないこと。', () => {
    // 1 行 100 (半角 10 文字)。1 語目で行が埋まり、空白が収まらない。
    expect(wrapText('abcdefghij klmnopqrst', 100, 5, measure)).toEqual([
      'abcdefghij',
      'klmnopqrst',
    ]);
    // 2 行に収まるため、「…」を付けない。
    expect(wrapText('abcdefghij klmnopqrst', 100, 2, measure)).toEqual([
      'abcdefghij',
      'klmnopqrst',
    ]);
  });

  it('行頭に空白を残さず、2 行に収まる文は切り詰めないこと。', () => {
    // 1 行 100 (全角 5 文字)。1 行目が埋まった直後に空白が来る。
    expect(wrapText('あいうえお かきくけこ', 100, 2, measure)).toEqual([
      'あいうえお',
      'かきくけこ',
    ]);
  });

  it('語の末尾の空白を除いて幅を測り、収まる語は同じ行に置くこと。', () => {
    // 'abcde fghi' は半角 10 文字で 100 に収まる。
    expect(wrapText('abcde fghi jkl', 100, 5, measure)).toEqual([
      'abcde fghi',
      'jkl',
    ]);
  });

  it('長い語の後に続く語は、次の行に置くこと。', () => {
    expect(wrapText('abcdefghijklmnop qrs', 100, 5, measure)).toEqual([
      'abcdefghij',
      'klmnop qrs',
    ]);
  });

  it('アクセント付きの文字と記号を含む語は、語の途中で折り返さないこと。', () => {
    expect(wrapText('xxxxxxxxxx café C++ 100%', 100, 5, measure)).toEqual([
      'xxxxxxxxxx',
      'café C++',
      '100%',
    ]);
  });

  it('結合文字を使った表記 (NFD) の語も、語の途中で折り返さないこと。', () => {
    const decomposed = 'Poke\u0301mon';
    // NFC では「é」が 1 文字 (幅 20) で、語の幅は 80。1 行 80 に 1 語が収まる。
    expect(wrapText(`xxxxxxx ${decomposed}`, 80, 5, measure)).toEqual([
      'xxxxxxx',
      'Pokémon',
    ]);
  });

  it('空白の連なりと改行を、1 つの空白にそろえること。', () => {
    expect(wrapText('a  b\n\nc', 1000, 3, measure)).toEqual(['a b c']);
  });
});

describe('描画 (`drawOgpImage`)', () => {
  it('題名と標語を描き、ロゴを指定した場合はロゴも描くこと。', () => {
    const { context, texts, images } = createContext();
    const logo = {} as CanvasImageSource;

    drawOgpImage(context, { title: '週次レポート' }, logo);

    expect(texts.map((entry) => entry.text)).toEqual([
      '週次レポート',
      'patto-md',
      'Markdownを、パッと共有。',
    ]);
    expect(images).toEqual([logo]);
  });

  it('ロゴが無い場合は、ロゴを描かないこと。', () => {
    const { context, images } = createContext();

    drawOgpImage(context, { title: '題名' }, null);

    expect(images).toEqual([]);
  });

  it('説明がある場合は、題名の下に描くこと。', () => {
    const { context, texts } = createContext();

    drawOgpImage(context, { title: '題名', description: '説明文' }, null);

    const title = texts.find((entry) => entry.text === '題名');
    const description = texts.find((entry) => entry.text === '説明文');
    expect(description).toBeDefined();
    expect(description!.y).toBeGreaterThan(title!.y);
  });

  it('題名が 2 行以下の場合は、説明を 2 行まで描くこと。', () => {
    const { context, texts } = createContext();
    const description = 'い'.repeat(54 * 3);

    drawOgpImage(context, { title: '題名', description }, null);

    const descriptionLines = texts.filter((entry) =>
      entry.text.startsWith('い'),
    );
    expect(descriptionLines).toHaveLength(2);
    expect(descriptionLines[1].text.endsWith('…')).toBe(true);
  });

  it('題名がちょうど 2 行の場合も、説明を 2 行まで描くこと。', () => {
    const { context, texts } = createContext();

    drawOgpImage(
      context,
      { title: 'あ'.repeat(54 * 2), description: 'い'.repeat(54 * 3) },
      null,
    );

    expect(texts.filter((entry) => entry.text.startsWith('い'))).toHaveLength(
      2,
    );
  });

  it('幅を測る前に、描画に使うフォントを設定すること。', () => {
    const { context, measuredFonts } = createContext();

    drawOgpImage(context, { title: '題名', description: '説明' }, null);

    // 題名の幅は題名のフォントで、説明の幅は説明のフォントで測る。
    expect(measuredFonts.length).toBeGreaterThanOrEqual(2);
    expect(measuredFonts[0]).toMatch(/^700 64px /);
    expect(measuredFonts.at(-1)).toMatch(/^400 30px /);
  });

  it('ロゴを左下の決まった位置と大きさで描くこと。', () => {
    const { context, logoArguments } = createContext();

    drawOgpImage(context, { title: '題名' }, {} as CanvasImageSource);

    expect(logoArguments).toEqual([[60, 500, 64, 64]]);
  });

  it('題名がちょうど 3 行に収まる場合は、「…」を付けず、説明は 1 行までにすること。', () => {
    const { context, texts } = createContext();

    drawOgpImage(
      context,
      { title: 'あ'.repeat(54 * 3), description: 'い'.repeat(54 * 2) },
      null,
    );

    const titleLines = texts.filter((entry) => entry.text.startsWith('あ'));
    expect(titleLines).toHaveLength(3);
    expect(titleLines.every((entry) => !entry.text.endsWith('…'))).toBe(true);
    expect(texts.filter((entry) => entry.text.startsWith('い'))).toHaveLength(
      1,
    );
  });

  it('背景と帯を、画像の全体に描くこと。', () => {
    const { context } = createContext();

    drawOgpImage(context, { title: '題名' }, null);

    const fillRect = vi.mocked(context.fillRect);
    expect(fillRect).toHaveBeenCalledWith(
      0,
      0,
      OGP_IMAGE_WIDTH,
      OGP_IMAGE_HEIGHT,
    );
    expect(fillRect).toHaveBeenCalledWith(0, 470, OGP_IMAGE_WIDTH, 160);
  });

  it('説明が空または空白だけの場合は、描かないこと。', () => {
    const { context, texts } = createContext();

    drawOgpImage(context, { title: '題名', description: '  ' }, null);

    expect(texts.map((entry) => entry.text)).toEqual([
      '題名',
      'patto-md',
      'Markdownを、パッと共有。',
    ]);
  });

  it('題名が 3 行を超える場合は 3 行までとし、説明は 1 行までにすること。', () => {
    const { context, texts } = createContext();
    // 描画の幅は 1080 のため、全角 54 文字で 1 行になる。
    const longTitle = 'あ'.repeat(54 * 5);
    const longDescription = 'い'.repeat(54 * 5);

    drawOgpImage(
      context,
      { title: longTitle, description: longDescription },
      null,
    );

    const titleLines = texts.filter((entry) => entry.text.startsWith('あ'));
    const descriptionLines = texts.filter((entry) =>
      entry.text.startsWith('い'),
    );
    expect(titleLines).toHaveLength(3);
    expect(titleLines[2].text.endsWith('…')).toBe(true);
    expect(descriptionLines).toHaveLength(1);
  });
});

/** PNG の代わりに、指定の大きさの Blob を返す描画面を作る。 */
function createCanvas(blobSize: number | null, hasContext = true) {
  const { context } = createContext();
  const canvas: OgpCanvas = {
    context: hasContext ? context : null,
    toPngBlob: async () =>
      blobSize === null
        ? null
        : new Blob([new Uint8Array(blobSize)], { type: 'image/png' }),
  };
  return canvas;
}

describe('画像の生成 (`generateOgpImage`)', () => {
  it('1200×630 の描画面を作り、PNG の Blob を返すこと。', async () => {
    const createCanvasMock = vi.fn(() => createCanvas(1000));

    const blob = await generateOgpImage(
      { title: '題名' },
      { createCanvas: createCanvasMock, loadLogo: async () => null },
    );

    expect(createCanvasMock).toHaveBeenCalledWith(
      OGP_IMAGE_WIDTH,
      OGP_IMAGE_HEIGHT,
    );
    expect(blob?.type).toBe('image/png');
    expect(blob?.size).toBe(1000);
  });

  it('上限ちょうどの大きさは受け付け、上限を超える大きさは null を返すこと。', async () => {
    const generate = (size: number) =>
      generateOgpImage(
        { title: '題名' },
        { createCanvas: () => createCanvas(size), loadLogo: async () => null },
      );

    expect(await generate(MAX_OGP_IMAGE_SIZE)).not.toBeNull();
    expect(await generate(MAX_OGP_IMAGE_SIZE + 1)).toBeNull();
  });

  it('描画面のコンテキストを得られない場合は、null を返すこと。', async () => {
    const blob = await generateOgpImage(
      { title: '題名' },
      {
        createCanvas: () => createCanvas(1000, false),
        loadLogo: async () => null,
      },
    );

    expect(blob).toBeNull();
  });

  it('PNG への変換が失敗した場合と、大きさが 0 の場合は、null を返すこと。', async () => {
    const rejecting: OgpCanvas = {
      context: createContext().context,
      toPngBlob: async () => {
        throw new Error('変換の失敗');
      },
    };

    expect(
      await generateOgpImage(
        { title: '題名' },
        { createCanvas: () => rejecting, loadLogo: async () => null },
      ),
    ).toBeNull();
    expect(
      await generateOgpImage(
        { title: '題名' },
        { createCanvas: () => createCanvas(0), loadLogo: async () => null },
      ),
    ).toBeNull();
  });

  it('PNG にできない場合は、null を返すこと。', async () => {
    const blob = await generateOgpImage(
      { title: '題名' },
      { createCanvas: () => createCanvas(null), loadLogo: async () => null },
    );

    expect(blob).toBeNull();
  });

  it('ロゴの読み込みが失敗しても、ロゴなしで生成すること。', async () => {
    const blob = await generateOgpImage(
      { title: '題名' },
      {
        createCanvas: () => createCanvas(1000),
        loadLogo: async () => {
          throw new Error('読み込みの失敗');
        },
      },
    );

    expect(blob).not.toBeNull();
  });

  it('描画面の作成で例外が起きた場合は、例外を送出せず null を返すこと。', async () => {
    const blob = await generateOgpImage(
      { title: '題名' },
      {
        createCanvas: () => {
          throw new Error('描画面の失敗');
        },
        loadLogo: async () => null,
      },
    );

    expect(blob).toBeNull();
  });
});

describe('ブラウザの描画面とロゴの読み込み (既定の外部の機能)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** 描画の呼び出しを記録する `OffscreenCanvas` の代わりを、グローバルに登録する。 */
  const canvasSizes: number[][] = [];
  function stubOffscreenCanvas(drawImage: (image: unknown) => void) {
    const { context } = createContext();
    (context as unknown as { drawImage: typeof drawImage }).drawImage =
      drawImage;
    class FakeOffscreenCanvas {
      constructor(width: number, height: number) {
        canvasSizes.push([width, height]);
      }
      getContext() {
        return context;
      }
      async convertToBlob(options: { type: string }) {
        return new Blob([new Uint8Array(500)], { type: options.type });
      }
    }
    vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
  }

  it('OffscreenCanvas があれば PNG を生成し、同一オリジンのロゴを読み込んで描くこと。', async () => {
    const drawn: unknown[] = [];
    stubOffscreenCanvas((image) => drawn.push(image));
    const bitmap = { close: vi.fn() };
    const fetchMock = vi.fn(
      async (_url: string) => new Response(new Blob(['png'])),
    );
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => bitmap),
    );

    const blob = await generateOgpImage({ title: '題名' });

    expect(blob?.type).toBe('image/png');
    expect(canvasSizes.at(-1)).toEqual([OGP_IMAGE_WIDTH, OGP_IMAGE_HEIGHT]);
    expect(fetchMock.mock.calls[0][0]).toBe(OGP_IMAGE_LOGO_PATH);
    expect(OGP_IMAGE_LOGO_PATH.startsWith('/')).toBe(true);
    expect(drawn).toEqual([bitmap]);
    // 描き終えたロゴは解放する。
    expect(bitmap.close).toHaveBeenCalledTimes(1);
    // 応答が返らない場合に待ち続けないよう、中断の信号を渡す。
    const init = (
      fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    )[1];
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('ロゴの応答が失敗した場合と、読み込みが例外になる場合は、ロゴなしで生成すること。', async () => {
    const drawn: unknown[] = [];
    stubOffscreenCanvas((image) => drawn.push(image));
    const createImageBitmapMock = vi.fn(async () => ({}));
    vi.stubGlobal('createImageBitmap', createImageBitmapMock);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 404 })),
    );
    expect(await generateOgpImage({ title: '題名' })).not.toBeNull();

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('通信の失敗');
      }),
    );
    expect(await generateOgpImage({ title: '題名' })).not.toBeNull();

    expect(createImageBitmapMock).not.toHaveBeenCalled();
    expect(drawn).toEqual([]);
  });

  it('OffscreenCanvas が無い環境では、canvas 要素で生成すること。', async () => {
    const { context } = createContext();
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => context,
      toBlob: (callback: (blob: Blob | null) => void, type: string) =>
        callback(new Blob([new Uint8Array(500)], { type })),
    };
    vi.stubGlobal('OffscreenCanvas', undefined);
    vi.stubGlobal('document', { createElement: () => canvas });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 404 })),
    );

    const blob = await generateOgpImage({ title: '題名' });

    expect(blob?.type).toBe('image/png');
    expect([canvas.width, canvas.height]).toEqual([
      OGP_IMAGE_WIDTH,
      OGP_IMAGE_HEIGHT,
    ]);
  });
});
