/**
 * 画像のメタデータ処理を検査するための、最小構成の画像バイト列を組み立てる補助。
 *
 * 画素データはデコードできない仮の値であり、コンテナ構造 (JPEG のセグメント、
 * PNG のチャンク、WebP の RIFF チャンク) だけを正しく組み立てる。
 * PNG の CRC は `withValidCrc` を指定しない限り 0 で埋める。
 */

import { crc32 } from 'node:zlib';
import { vi } from 'vitest';

/**
 * 画像を再エンコードできるブラウザの環境 (`createImageBitmap` と `OffscreenCanvas`) を再現する。
 *
 * Vitest の環境には `OffscreenCanvas` も `document` も無く、`createImageBitmap` だけを
 * 差し替えても「非対応環境」の経路で原本が採用される。再エンコードしないことを検査する場合は、
 * この関数で変換できる環境を作る。
 *
 * @param encodedSize - 再エンコードで得る WebP のバイト数。既定は 10 (原本より小さい想定)。
 * @returns `createImageBitmap` のモックと、元の環境に戻す関数。
 */
export function mockCanvasEncodingEnvironment(encodedSize = 10) {
  const originalCreateImageBitmap = globalThis.createImageBitmap;
  const originalOffscreenCanvas = globalThis.OffscreenCanvas;
  const createImageBitmapMock = vi.fn().mockResolvedValue({
    width: 16,
    height: 16,
    close: vi.fn(),
  } as unknown as ImageBitmap);

  class MockOffscreenCanvas {
    getContext() {
      return { drawImage: vi.fn() };
    }
    convertToBlob = vi
      .fn()
      .mockResolvedValue(
        new Blob([new Uint8Array(encodedSize)], { type: 'image/webp' }),
      );
  }

  globalThis.createImageBitmap = createImageBitmapMock;
  globalThis.OffscreenCanvas =
    MockOffscreenCanvas as unknown as typeof OffscreenCanvas;

  return {
    createImageBitmapMock,
    restore: () => {
      globalThis.createImageBitmap = originalCreateImageBitmap;
      globalThis.OffscreenCanvas = originalOffscreenCanvas;
    },
  };
}

/** 文字列を Latin-1 相当のバイト列へ変換する。 */
export function ascii(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(text, (char) => char.charCodeAt(0));
}

/** 複数のバイト列を連結する。 */
export function concatBytes(
  ...parts: ArrayLike<number>[]
): Uint8Array<ArrayBuffer> {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const result = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

/** `haystack` が `needle` を部分列として含むかを判定する。 */
export function containsBytes(
  haystack: Uint8Array,
  needle: Uint8Array | string,
): boolean {
  const target = typeof needle === 'string' ? ascii(needle) : needle;
  outer: for (let i = 0; i + target.length <= haystack.length; i++) {
    for (let j = 0; j < target.length; j++) {
      if (haystack[i + j] !== target[j]) continue outer;
    }
    return true;
  }
  return false;
}

/** `Blob` の中身を `Uint8Array` として読み出す。 */
export async function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer());
}

/** TIFF (EXIF の本体) の組み立てオプション。 */
export interface TiffOptions {
  /** IFD0 に書く Orientation (省略時は書かない)。 */
  orientation?: number;
  /** IFD0 の ImageDescription に書く文字列 (位置情報の代わりの目印)。 */
  secret?: string;
  /** バイト順。既定はリトルエンディアン (`'II'`)。 */
  byteOrder?: 'II' | 'MM';
}

/**
 * IFD0 だけを持つ TIFF 構造を組み立てる。
 *
 * @param options - Orientation と目印の文字列。
 * @returns TIFF ヘッダから始まるバイト列。
 */
export function buildTiff(options: TiffOptions = {}): Uint8Array<ArrayBuffer> {
  const littleEndian = (options.byteOrder ?? 'II') === 'II';
  const entries: {
    tag: number;
    type: number;
    count: number;
    value: number[];
  }[] = [];
  const secretBytes = options.secret ? ascii(`${options.secret}\0`) : null;

  if (secretBytes) {
    entries.push({
      tag: 0x010e,
      type: 2,
      count: secretBytes.length,
      value: [],
    });
  }
  if (options.orientation !== undefined) {
    entries.push({
      tag: 0x0112,
      type: 3,
      count: 1,
      value: [options.orientation],
    });
  }

  const ifdOffset = 8;
  const ifdSize = 2 + entries.length * 12 + 4;
  const dataOffset = ifdOffset + ifdSize;
  const buffer = new ArrayBuffer(dataOffset + (secretBytes?.length ?? 0));
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  bytes.set(ascii(littleEndian ? 'II' : 'MM'), 0);
  view.setUint16(2, 42, littleEndian);
  view.setUint32(4, ifdOffset, littleEndian);
  view.setUint16(ifdOffset, entries.length, littleEndian);

  entries.forEach((entry, index) => {
    const base = ifdOffset + 2 + index * 12;
    view.setUint16(base, entry.tag, littleEndian);
    view.setUint16(base + 2, entry.type, littleEndian);
    view.setUint32(base + 4, entry.count, littleEndian);
    if (entry.type === 2) {
      view.setUint32(base + 8, dataOffset, littleEndian);
    } else {
      view.setUint16(base + 8, entry.value[0], littleEndian);
    }
  });
  view.setUint32(ifdOffset + 2 + entries.length * 12, 0, littleEndian);

  if (secretBytes) {
    bytes.set(secretBytes, dataOffset);
  }
  return bytes;
}

/** JPEG のセグメント (マーカー、長さ、ペイロード) を組み立てる。 */
export function jpegSegment(
  marker: number,
  payload: Uint8Array,
): Uint8Array<ArrayBuffer> {
  const length = payload.length + 2;
  return concatBytes([0xff, marker, length >> 8, length & 0xff], payload);
}

/** JPEG の組み立てオプション。 */
export interface JpegOptions {
  /** APP0 (JFIF) を付けるか。既定は `true`。 */
  jfif?: boolean;
  /** APP1 (Exif) に入れる TIFF。 */
  exif?: TiffOptions;
  /** APP1 (XMP) に入れる文字列。 */
  xmp?: string;
  /** APP13 (IPTC) に入れる文字列。 */
  iptc?: string;
  /** COM に入れる文字列。 */
  comment?: string;
  /** APP2 (ICC_PROFILE) を付けるか。 */
  icc?: boolean;
  /** APP2 (MPF) を付けるか。 */
  mpf?: boolean;
  /** EOI の後ろに付けるデータ。 */
  trailing?: Uint8Array;
  /** EOI を省くか (途中で切れた JPEG の再現)。 */
  omitEoi?: boolean;
}

/** 仮の ICC プロファイルの中身。 */
export const ICC_PAYLOAD = concatBytes(
  ascii('ICC_PROFILE\0'),
  [1, 1],
  ascii('icc-body'),
);

/**
 * 最小構成の JPEG を組み立てる。
 *
 * 量子化テーブルとフレームヘッダは仮の値で、エントロピー符号化データには
 * バイトスタッフィング (`FF 00`) とリスタートマーカー (`FF D0`) を含める。
 *
 * @param options - 付けるメタデータ。
 * @returns JPEG のバイト列。
 */
export function buildJpeg(options: JpegOptions = {}): Uint8Array<ArrayBuffer> {
  const parts: ArrayLike<number>[] = [[0xff, 0xd8]];

  if (options.jfif ?? true) {
    parts.push(
      jpegSegment(
        0xe0,
        concatBytes(ascii('JFIF\0'), [1, 1, 0, 0, 1, 0, 1, 0, 0]),
      ),
    );
  }
  if (options.exif) {
    parts.push(
      jpegSegment(
        0xe1,
        concatBytes(ascii('Exif\0\0'), buildTiff(options.exif)),
      ),
    );
  }
  if (options.xmp) {
    parts.push(
      jpegSegment(
        0xe1,
        concatBytes(
          ascii('http://ns.adobe.com/xap/1.0/\0'),
          ascii(options.xmp),
        ),
      ),
    );
  }
  if (options.icc) {
    parts.push(jpegSegment(0xe2, ICC_PAYLOAD));
  }
  if (options.mpf) {
    parts.push(
      jpegSegment(0xe2, concatBytes(ascii('MPF\0'), ascii('mpf-index'))),
    );
  }
  if (options.iptc) {
    parts.push(
      jpegSegment(
        0xed,
        concatBytes(ascii('Photoshop 3.0\0'), ascii(options.iptc)),
      ),
    );
  }
  if (options.comment) {
    parts.push(jpegSegment(0xfe, ascii(options.comment)));
  }

  parts.push(jpegSegment(0xdb, new Uint8Array(65).fill(1)));
  parts.push(
    jpegSegment(0xc0, Uint8Array.from([8, 0, 16, 0, 16, 1, 1, 0x11, 0])),
  );
  parts.push(jpegSegment(0xda, Uint8Array.from([1, 1, 0, 0, 63, 0])));
  parts.push([0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56]);

  if (!options.omitEoi) {
    parts.push([0xff, 0xd9]);
  }
  if (options.trailing) {
    parts.push(options.trailing);
  }
  return concatBytes(...parts);
}

/** PNG のシグネチャ。 */
export const PNG_SIGNATURE = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

/**
 * PNG のチャンクを組み立てる。
 *
 * @param type - 4 文字のチャンク種別。
 * @param data - チャンクのデータ。
 * @param withValidCrc - 正しい CRC を付けるか。既定は `false` (0 で埋める)。
 * @returns チャンクのバイト列。
 */
export function pngChunk(
  type: string,
  data: Uint8Array,
  withValidCrc = false,
): Uint8Array<ArrayBuffer> {
  const typeBytes = ascii(type);
  const crc = withValidCrc ? crc32(concatBytes(typeBytes, data)) : 0;
  const header = new Uint8Array(8);
  new DataView(header.buffer).setUint32(0, data.length);
  header.set(typeBytes, 4);
  const trailer = new Uint8Array(4);
  new DataView(trailer.buffer).setUint32(0, crc >>> 0);
  return concatBytes(header, data, trailer);
}

/** PNG の組み立てオプション。 */
export interface PngOptions {
  /** `acTL` と `fcTL`、`fdAT` を付けて APNG にするか。 */
  animated?: boolean;
  /** `eXIf` に入れる TIFF。 */
  exif?: TiffOptions;
  /** `tEXt` に入れる文字列。 */
  text?: string;
  /** `zTXt` に入れる文字列 (圧縮はしない仮の値)。 */
  compressedText?: string;
  /** `iTXt` (XMP) に入れる文字列。 */
  xmp?: string;
  /** `iCCP` を付けるか。 */
  icc?: boolean;
  /** IEND の後ろに付けるデータ。 */
  trailing?: Uint8Array;
  /** IEND を省くか。 */
  omitIend?: boolean;
  /** `IDAT` のデータのバイト数 (大きな画像の再現用)。省略時は数バイトの仮の値。 */
  idatSize?: number;
}

/**
 * 最小構成の PNG (または APNG) を組み立てる。
 *
 * @param options - 付けるメタデータとアニメーションの有無。
 * @returns PNG のバイト列。
 */
export function buildPng(options: PngOptions = {}): Uint8Array<ArrayBuffer> {
  const parts: ArrayLike<number>[] = [PNG_SIGNATURE];
  parts.push(
    pngChunk(
      'IHDR',
      Uint8Array.from([0, 0, 0, 16, 0, 0, 0, 16, 8, 6, 0, 0, 0]),
    ),
  );

  if (options.icc) {
    parts.push(
      pngChunk('iCCP', concatBytes(ascii('icc\0'), [0], ascii('icc-body'))),
    );
  }
  if (options.animated) {
    parts.push(pngChunk('acTL', Uint8Array.from([0, 0, 0, 2, 0, 0, 0, 0])));
  }
  if (options.exif) {
    parts.push(pngChunk('eXIf', buildTiff(options.exif)));
  }
  if (options.text) {
    parts.push(
      pngChunk('tEXt', concatBytes(ascii('Comment\0'), ascii(options.text))),
    );
  }
  if (options.compressedText) {
    parts.push(
      pngChunk(
        'zTXt',
        concatBytes(ascii('Comment\0'), [0], ascii(options.compressedText)),
      ),
    );
  }
  if (options.xmp) {
    parts.push(
      pngChunk(
        'iTXt',
        concatBytes(
          ascii('XML:com.adobe.xmp\0'),
          [0, 0, 0, 0],
          ascii(options.xmp),
        ),
      ),
    );
  }
  if (options.animated) {
    parts.push(pngChunk('fcTL', new Uint8Array(26)));
  }
  parts.push(
    pngChunk(
      'IDAT',
      options.idatSize === undefined
        ? ascii('idat-body')
        : new Uint8Array(options.idatSize),
    ),
  );
  if (options.animated) {
    parts.push(pngChunk('fcTL', new Uint8Array(26)));
    parts.push(pngChunk('fdAT', ascii('fdat-body')));
  }
  if (!options.omitIend) {
    parts.push(pngChunk('IEND', new Uint8Array(0)));
  }
  if (options.trailing) {
    parts.push(options.trailing);
  }
  return concatBytes(...parts);
}

/** WebP (RIFF) のチャンクを組み立てる。奇数長のデータには詰め物を 1 バイト付ける。 */
export function webpChunk(
  fourCc: string,
  data: Uint8Array,
): Uint8Array<ArrayBuffer> {
  const header = new Uint8Array(8);
  header.set(ascii(fourCc), 0);
  new DataView(header.buffer).setUint32(4, data.length, true);
  const padding = data.length % 2 === 1 ? [0] : [];
  return concatBytes(header, data, padding);
}

/** WebP の組み立てオプション。 */
export interface WebpOptions {
  /** 拡張形式 (`VP8X`) を使わない単純な形式にするか。 */
  simple?: boolean;
  /** `ANIM` と `ANMF` を付けてアニメーションにするか。 */
  animated?: boolean;
  /** `VP8X` のアニメーションのフラグだけを立てるか (`ANIM` は付けない)。 */
  animationFlagOnly?: boolean;
  /** `animated` でも `VP8X` のアニメーションのフラグを立てないか (`ANIM` と `ANMF` だけで判定させる)。 */
  omitAnimationFlag?: boolean;
  /** 最初のフレームの画像データのバイト数 (大きな画像の再現用)。省略時は数バイトの仮の値。 */
  frameSize?: number;
  /** `EXIF` チャンクに入れる TIFF。 */
  exif?: TiffOptions;
  /** `EXIF` チャンクの先頭に `Exif\0\0` を付けるか。 */
  exifWithHeader?: boolean;
  /** `XMP ` チャンクに入れる文字列。 */
  xmp?: string;
  /** `ICCP` を付けるか。 */
  icc?: boolean;
  /** RIFF の後ろに付けるデータ。 */
  trailing?: Uint8Array;
}

/** `VP8X` のフラグのビット。 */
export const VP8X_FLAGS = {
  animation: 0x02,
  xmp: 0x04,
  exif: 0x08,
  alpha: 0x10,
  icc: 0x20,
} as const;

/**
 * 最小構成の WebP を組み立てる。
 *
 * @param options - 形式、アニメーション、メタデータ。
 * @returns WebP のバイト列。
 */
export function buildWebp(options: WebpOptions = {}): Uint8Array<ArrayBuffer> {
  const chunks: Uint8Array[] = [];

  if (options.simple) {
    chunks.push(webpChunk('VP8 ', ascii('vp8-body')));
  } else {
    let flags = 0;
    if (
      (options.animated && !options.omitAnimationFlag) ||
      options.animationFlagOnly
    )
      flags |= VP8X_FLAGS.animation;
    if (options.xmp) flags |= VP8X_FLAGS.xmp;
    if (options.exif) flags |= VP8X_FLAGS.exif;
    if (options.icc) flags |= VP8X_FLAGS.icc;
    chunks.push(
      webpChunk('VP8X', Uint8Array.from([flags, 0, 0, 0, 15, 0, 0, 15, 0, 0])),
    );
    if (options.icc) {
      chunks.push(webpChunk('ICCP', ascii('icc-body')));
    }
    if (options.animated) {
      chunks.push(webpChunk('ANIM', new Uint8Array(6)));
      chunks.push(
        webpChunk(
          'ANMF',
          concatBytes(
            new Uint8Array(16),
            webpChunk(
              'VP8 ',
              options.frameSize === undefined
                ? ascii('f1')
                : new Uint8Array(options.frameSize),
            ),
          ),
        ),
      );
      chunks.push(
        webpChunk(
          'ANMF',
          concatBytes(new Uint8Array(16), webpChunk('VP8 ', ascii('f2'))),
        ),
      );
    } else {
      chunks.push(webpChunk('VP8 ', ascii('vp8-body')));
    }
    if (options.exif) {
      const tiff = buildTiff(options.exif);
      chunks.push(
        webpChunk(
          'EXIF',
          options.exifWithHeader ? concatBytes(ascii('Exif\0\0'), tiff) : tiff,
        ),
      );
    }
    if (options.xmp) {
      chunks.push(webpChunk('XMP ', ascii(options.xmp)));
    }
  }

  const body = concatBytes(ascii('WEBP'), ...chunks);
  const header = new Uint8Array(8);
  header.set(ascii('RIFF'), 0);
  new DataView(header.buffer).setUint32(4, body.length, true);
  return concatBytes(header, body, options.trailing ?? []);
}
