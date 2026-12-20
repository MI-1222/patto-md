import { describe, it, expect } from 'vitest';
import { crc32 } from 'node:zlib';
import {
  detectImageFormat,
  ImageMetadataError,
  isAnimatedImage,
  stripImageMetadata,
} from '../imageMetadata';
import {
  ascii,
  buildJpeg,
  buildPng,
  buildTiff,
  buildWebp,
  concatBytes,
  containsBytes,
  ICC_PAYLOAD,
  jpegSegment,
  PNG_SIGNATURE,
  pngChunk,
  VP8X_FLAGS,
  webpChunk,
} from '../../../test-utils/imageFixtures';

/** チャンクを並べて RIFF のヘッダーを付け、WebP を組み立てる。 */
function riffWebp(...chunks: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const body = concatBytes(ascii('WEBP'), ...chunks);
  const header = concatBytes(ascii('RIFF'), new Uint8Array(4));
  new DataView(header.buffer).setUint32(4, body.length, true);
  return concatBytes(header, body);
}

/** 位置情報の代わりに EXIF へ埋める目印。 */
const SECRET = 'GPS-35.6812N-139.7671E';

/** Orientation だけを持つ、ビッグエンディアンの最小の TIFF 構造。 */
function orientationTiff(orientation: number): Uint8Array {
  return Uint8Array.from([
    0x4d,
    0x4d,
    0x00,
    0x2a,
    0x00,
    0x00,
    0x00,
    0x08,
    0x00,
    0x01,
    0x01,
    0x12,
    0x00,
    0x03,
    0x00,
    0x00,
    0x00,
    0x01,
    0x00,
    orientation,
    0x00,
    0x00,
    0x00,
    0x00,
    0x00,
    0x00,
  ]);
}

/** PNG のチャンクの種別を先頭から順に列挙する。 */
function listPngChunks(
  bytes: Uint8Array,
): { type: string; data: Uint8Array; crc: number }[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunks: { type: string; data: Uint8Array; crc: number }[] = [];
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    chunks.push({
      type,
      data: bytes.subarray(offset + 8, offset + 8 + length),
      crc: view.getUint32(offset + 8 + length),
    });
    offset += 12 + length;
  }
  return chunks;
}

/** WebP のチャンクの FourCC を先頭から順に列挙し、RIFF の大きさと VP8X のフラグを返す。 */
function inspectWebp(bytes: Uint8Array): {
  riffSize: number;
  fourCcs: string[];
  flags: number;
} {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const fourCcs: string[] = [];
  let flags = 0;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const fourCc = String.fromCharCode(...bytes.subarray(offset, offset + 4));
    const size = view.getUint32(offset + 4, true);
    if (fourCc === 'VP8X') flags = bytes[offset + 8];
    fourCcs.push(fourCc);
    offset += 8 + size + (size % 2);
  }
  return { riffSize: view.getUint32(4, true), fourCcs, flags };
}

describe('画像のメタデータ処理 (`imageMetadata.ts`)', () => {
  describe('形式の判別 (`detectImageFormat`)', () => {
    it('シグネチャから JPEG、PNG、WebP を判別。', () => {
      expect(detectImageFormat(buildJpeg())).toBe('jpeg');
      expect(detectImageFormat(buildPng())).toBe('png');
      expect(detectImageFormat(buildWebp())).toBe('webp');
    });

    it('GIF、SVG、空のバイト列、RIFF の別形式は判別しない。', () => {
      expect(detectImageFormat(ascii('GIF89a'))).toBeNull();
      expect(detectImageFormat(ascii('<svg></svg>'))).toBeNull();
      expect(detectImageFormat(new Uint8Array(0))).toBeNull();
      expect(detectImageFormat(ascii('RIFF\0\0\0\0WAVEfmt '))).toBeNull();
    });
  });

  describe('アニメーションの判定 (`isAnimatedImage`)', () => {
    it('acTL を持つ PNG (APNG) をアニメーションと判定。', () => {
      expect(isAnimatedImage(buildPng({ animated: true }))).toBe(true);
    });

    it('acTL の無い PNG は静止画と判定。', () => {
      expect(isAnimatedImage(buildPng())).toBe(false);
    });

    it('IDAT より後ろの acTL は APNG の構造ではないため、静止画と判定。', () => {
      const png = buildPng();
      const iendOffset = png.length - 12;
      const lateActl = concatBytes(
        png.subarray(0, iendOffset),
        [0, 0, 0, 8],
        ascii('acTL'),
        new Uint8Array(12),
        png.subarray(iendOffset),
      );
      expect(isAnimatedImage(lateActl)).toBe(false);
    });

    it('ANIM と ANMF を持つ WebP をアニメーションと判定。', () => {
      expect(isAnimatedImage(buildWebp({ animated: true }))).toBe(true);
    });

    it('VP8X のアニメーションのフラグが無くても、ANIM と ANMF を持つ WebP はアニメーションと判定。', () => {
      expect(
        isAnimatedImage(buildWebp({ animated: true, omitAnimationFlag: true })),
      ).toBe(true);
    });

    it('VP8X のアニメーションのフラグだけが立った WebP もアニメーションと判定。', () => {
      expect(isAnimatedImage(buildWebp({ animationFlagOnly: true }))).toBe(
        true,
      );
    });

    it('静止画の WebP (拡張形式と単純な形式) と JPEG は静止画と判定。', () => {
      expect(isAnimatedImage(buildWebp())).toBe(false);
      expect(isAnimatedImage(buildWebp({ simple: true }))).toBe(false);
      expect(isAnimatedImage(buildJpeg())).toBe(false);
    });
  });

  describe('JPEG のメタデータの除去', () => {
    it('EXIF、XMP、IPTC、COM を除去し、JFIF、ICC、画素データを保持。', () => {
      const jpeg = buildJpeg({
        exif: { secret: SECRET },
        xmp: `<x:xmpmeta>${SECRET}</x:xmpmeta>`,
        iptc: SECRET,
        comment: SECRET,
        icc: true,
      });

      const result = stripImageMetadata(jpeg);

      expect(containsBytes(result, SECRET)).toBe(false);
      expect(containsBytes(result, 'Exif\0\0')).toBe(false);
      expect(containsBytes(result, 'http://ns.adobe.com/xap/1.0/')).toBe(false);
      expect(containsBytes(result, 'Photoshop 3.0')).toBe(false);
      expect(containsBytes(result, 'JFIF\0')).toBe(true);
      expect(containsBytes(result, ICC_PAYLOAD)).toBe(true);
      const entropyData = Uint8Array.from([
        0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56,
      ]);
      expect(containsBytes(result, entropyData)).toBe(true);
      expect(result.subarray(-2)).toEqual(Uint8Array.from([0xff, 0xd9]));
    });

    it('EXIF の Orientation が 6 の場合は、Orientation だけの EXIF を JFIF の直後に書き戻す。', () => {
      const jpeg = buildJpeg({ exif: { orientation: 6, secret: SECRET } });

      const result = stripImageMetadata(jpeg);
      const expectedApp1 = concatBytes(
        [0xff, 0xe1, 0x00, 34],
        ascii('Exif\0\0'),
        orientationTiff(6),
      );
      const app0Length = 2 + 16;

      expect(containsBytes(result, SECRET)).toBe(false);
      expect(
        result.subarray(2 + app0Length, 2 + app0Length + expectedApp1.length),
      ).toEqual(expectedApp1);
    });

    it('ビッグエンディアンの EXIF からも Orientation を読み、JFIF が無い場合は SOI の直後に書き戻す。', () => {
      const jpeg = buildJpeg({
        jfif: false,
        exif: { orientation: 8, secret: SECRET, byteOrder: 'MM' },
      });

      const result = stripImageMetadata(jpeg);

      expect(result.subarray(0, 4)).toEqual(
        Uint8Array.from([0xff, 0xd8, 0xff, 0xe1]),
      );
      expect(containsBytes(result, orientationTiff(8))).toBe(true);
      expect(containsBytes(result, SECRET)).toBe(false);
    });

    it.each([0, 9, 0xffff])(
      'Orientation が範囲外 (%i) の場合は EXIF を書き戻さない。',
      (orientation) => {
        const result = stripImageMetadata(
          buildJpeg({ exif: { orientation, secret: SECRET } }),
        );
        expect(result).toEqual(buildJpeg());
      },
    );

    it.each([2, 8])(
      'Orientation が範囲の端 (%i) の場合は、その値だけの EXIF を書き戻す。',
      (orientation) => {
        const result = stripImageMetadata(buildJpeg({ exif: { orientation } }));
        expect(containsBytes(result, orientationTiff(orientation))).toBe(true);
      },
    );

    it('Orientation が 1 の場合は EXIF を書き戻さない。', () => {
      const result = stripImageMetadata(
        buildJpeg({ exif: { orientation: 1 } }),
      );
      expect(containsBytes(result, 'Exif\0\0')).toBe(false);
    });

    it('MPF の APP2 と EOI より後ろの副画像を切り捨てる。', () => {
      const secondary = buildJpeg({ exif: { secret: SECRET } });
      const jpeg = buildJpeg({ mpf: true, trailing: secondary });

      const result = stripImageMetadata(jpeg);

      expect(containsBytes(result, 'MPF\0')).toBe(false);
      expect(containsBytes(result, SECRET)).toBe(false);
      expect(result.subarray(-2)).toEqual(Uint8Array.from([0xff, 0xd9]));
      expect(result).toEqual(buildJpeg());
    });

    it('複数のスキャンを持つ JPEG で、スキャンの間の XMP を除去し、DRI、リスタートマーカー、詰め物を保持。', () => {
      const head = concatBytes(
        [0xff, 0xd8],
        jpegSegment(0xdb, new Uint8Array(65).fill(1)),
        jpegSegment(0xc2, Uint8Array.from([8, 0, 16, 0, 16, 1, 1, 0x11, 0])),
        jpegSegment(0xc4, Uint8Array.from([0, 0xff, 0xd9, 0xff, 0x00])),
        jpegSegment(0xdd, Uint8Array.from([0, 4])),
        jpegSegment(0xda, Uint8Array.from([1, 1, 0, 0, 0, 0])),
        [0x11, 0xff, 0x00, 0xff, 0xd0, 0x22],
      );
      const xmpBetweenScans = jpegSegment(
        0xe1,
        concatBytes(ascii('http://ns.adobe.com/xap/1.0/\0'), ascii(SECRET)),
      );
      const tail = concatBytes(
        [0xff, 0xff],
        jpegSegment(0xc4, Uint8Array.from([1, 2, 3])),
        jpegSegment(0xda, Uint8Array.from([1, 1, 0, 1, 63, 0])),
        [0x33, 0xff, 0xd7, 0x44, 0xff, 0x00],
        [0xff, 0xd9],
      );

      const result = stripImageMetadata(
        concatBytes(head, xmpBetweenScans, tail),
      );

      expect(containsBytes(result, SECRET)).toBe(false);
      expect(result).toEqual(concatBytes(head, tail));
    });

    it('取り除くものが無い場合は、受け取った配列をそのまま返す。', () => {
      const jpeg = buildJpeg({ icc: true });
      expect(stripImageMetadata(jpeg)).toBe(jpeg);
    });

    it('EOI が無い JPEG は ImageMetadataError で失敗。', () => {
      expect(() => stripImageMetadata(buildJpeg({ omitEoi: true }))).toThrow(
        ImageMetadataError,
      );
    });

    it('セグメントの長さがデータの終わりを越える JPEG は ImageMetadataError で失敗。', () => {
      const broken = concatBytes(
        [0xff, 0xd8, 0xff, 0xe1, 0x10, 0x00],
        ascii('Exif\0\0'),
      );
      expect(() => stripImageMetadata(broken)).toThrow(ImageMetadataError);
    });
  });

  describe('PNG のメタデータの除去', () => {
    it('eXIf、tEXt、zTXt、iTXt を除去し、iCCP と画素データを保持。', () => {
      const png = buildPng({
        exif: { secret: SECRET },
        text: SECRET,
        compressedText: SECRET,
        xmp: SECRET,
        icc: true,
      });

      const result = stripImageMetadata(png);
      const types = listPngChunks(result).map((chunk) => chunk.type);

      expect(containsBytes(result, SECRET)).toBe(false);
      expect(types).toEqual(['IHDR', 'iCCP', 'IDAT', 'IEND']);
    });

    it('Orientation が 3 の場合は、正しい CRC の eXIf を IHDR の直後に書き戻す。', () => {
      const png = buildPng({ exif: { orientation: 3, secret: SECRET } });

      const result = stripImageMetadata(png);
      const chunks = listPngChunks(result);
      const exif = chunks[1];

      expect(chunks.map((chunk) => chunk.type)).toEqual([
        'IHDR',
        'eXIf',
        'IDAT',
        'IEND',
      ]);
      expect(exif.data).toEqual(orientationTiff(3));
      expect(exif.crc).toBe(crc32(concatBytes(ascii('eXIf'), exif.data)));
      expect(containsBytes(result, SECRET)).toBe(false);
    });

    it('APNG のフレームを保持したまま、メタデータを除去。', () => {
      const png = buildPng({ animated: true, text: SECRET });

      const result = stripImageMetadata(png);
      const types = listPngChunks(result).map((chunk) => chunk.type);

      expect(types).toEqual([
        'IHDR',
        'acTL',
        'fcTL',
        'IDAT',
        'fcTL',
        'fdAT',
        'IEND',
      ]);
      expect(containsBytes(result, SECRET)).toBe(false);
    });

    it('IEND より後ろのデータを切り捨てる。', () => {
      const result = stripImageMetadata(buildPng({ trailing: ascii(SECRET) }));
      expect(result).toEqual(buildPng());
    });

    it('取り除くものが無い場合は、受け取った配列をそのまま返す。', () => {
      const png = buildPng({ icc: true });
      expect(stripImageMetadata(png)).toBe(png);
    });

    it('IEND が無い PNG は ImageMetadataError で失敗。', () => {
      expect(() => stripImageMetadata(buildPng({ omitIend: true }))).toThrow(
        ImageMetadataError,
      );
    });

    it('チャンクの長さがデータの終わりを越える PNG は ImageMetadataError で失敗。', () => {
      const png = buildPng();
      const broken = png.subarray(0, png.length - 20);
      expect(() => stripImageMetadata(broken)).toThrow(ImageMetadataError);
    });

    it('先頭のチャンクが IHDR でない PNG は ImageMetadataError で失敗。', () => {
      const withoutIhdr = concatBytes(
        PNG_SIGNATURE,
        pngChunk('eXIf', buildTiff({ orientation: 6, secret: SECRET })),
        pngChunk('IDAT', ascii('idat-body')),
        pngChunk('IEND', new Uint8Array(0)),
      );
      expect(() => stripImageMetadata(withoutIhdr)).toThrow(ImageMetadataError);
    });
  });

  describe('WebP のメタデータの除去', () => {
    it('EXIF と XMP を除去し、VP8X のフラグと RIFF の大きさを合わせる。', () => {
      const webp = buildWebp({
        exif: { secret: SECRET },
        xmp: SECRET,
        icc: true,
      });

      const result = stripImageMetadata(webp);
      const { riffSize, fourCcs, flags } = inspectWebp(result);

      expect(containsBytes(result, SECRET)).toBe(false);
      expect(fourCcs).toEqual(['VP8X', 'ICCP', 'VP8 ']);
      expect(flags).toBe(VP8X_FLAGS.icc);
      expect(riffSize).toBe(result.length - 8);
    });

    it('Orientation が 6 の場合は、Orientation だけの EXIF を末尾に書き戻し、EXIF のフラグを残す。', () => {
      const webp = buildWebp({
        exif: { orientation: 6, secret: SECRET },
        exifWithHeader: true,
      });

      const result = stripImageMetadata(webp);
      const { riffSize, fourCcs, flags } = inspectWebp(result);

      expect(containsBytes(result, SECRET)).toBe(false);
      expect(fourCcs).toEqual(['VP8X', 'VP8 ', 'EXIF']);
      expect(flags).toBe(VP8X_FLAGS.exif);
      expect(containsBytes(result, orientationTiff(6))).toBe(true);
      expect(riffSize).toBe(result.length - 8);
    });

    it('アニメーション WebP のフレームとアニメーションのフラグを保持したまま、メタデータを除去。', () => {
      const webp = buildWebp({ animated: true, xmp: SECRET });

      const result = stripImageMetadata(webp);
      const { fourCcs, flags } = inspectWebp(result);

      expect(fourCcs).toEqual(['VP8X', 'ANIM', 'ANMF', 'ANMF']);
      expect(flags).toBe(VP8X_FLAGS.animation);
      expect(containsBytes(result, SECRET)).toBe(false);
    });

    it('RIFF より後ろのデータを切り捨てる。', () => {
      const result = stripImageMetadata(
        buildWebp({ simple: true, trailing: ascii(SECRET) }),
      );
      expect(result).toEqual(buildWebp({ simple: true }));
    });

    it('取り除くものが無い場合は、受け取った配列をそのまま返す。', () => {
      const webp = buildWebp({ icc: true });
      expect(stripImageMetadata(webp)).toBe(webp);
    });

    it('RIFF の大きさがデータの終わりを越える WebP は ImageMetadataError で失敗。', () => {
      const webp = buildWebp();
      expect(() =>
        stripImageMetadata(webp.subarray(0, webp.length - 4)),
      ).toThrow(ImageMetadataError);
    });

    it('RIFF の大きさが WEBP の識別子 (4 バイト) に満たない WebP は ImageMetadataError で失敗。', () => {
      for (const riffSize of [0, 3]) {
        const broken = concatBytes(
          ascii('RIFF'),
          [riffSize, 0, 0, 0],
          ascii('WEBP'),
          webpChunk('XMP ', ascii(SECRET)),
        );
        expect(() => stripImageMetadata(broken)).toThrow(ImageMetadataError);
      }
    });

    it('VP8X の無い単純な形式に EXIF がある場合は、EXIF を除去し、Orientation も書き戻さない。', () => {
      const webp = riffWebp(
        webpChunk('VP8 ', ascii('vp8-body')),
        webpChunk('EXIF', buildTiff({ orientation: 6, secret: SECRET })),
      );

      const result = stripImageMetadata(webp);

      expect(result).toEqual(buildWebp({ simple: true }));
    });

    it('RIFF の末尾で詰め物が欠けた奇数長のチャンクに、詰め物を補ってから EXIF を書き戻す。', () => {
      const vp8x = webpChunk(
        'VP8X',
        Uint8Array.from([VP8X_FLAGS.exif, 0, 0, 0, 15, 0, 0, 15, 0, 0]),
      );
      const exif = webpChunk('EXIF', buildTiff({ orientation: 6 }));
      const oddImage = webpChunk('VP8 ', ascii('abc')).subarray(0, 11);
      const webp = riffWebp(vp8x, exif, oddImage);

      const result = stripImageMetadata(webp);
      const { riffSize, fourCcs, flags } = inspectWebp(result);

      expect(fourCcs).toEqual(['VP8X', 'VP8 ', 'EXIF']);
      expect(flags).toBe(VP8X_FLAGS.exif);
      expect(riffSize).toBe(result.length - 8);
      expect(containsBytes(result, orientationTiff(6))).toBe(true);
    });
  });

  describe('壊れた EXIF の扱い', () => {
    it('IFD0 の位置が範囲外の EXIF は、Orientation を読まずに除去。', () => {
      const tiff = buildTiff({ orientation: 6 });
      new DataView(tiff.buffer).setUint32(4, 1000, true);
      const jpeg = concatBytes(
        [0xff, 0xd8],
        jpegSegment(0xe1, concatBytes(ascii('Exif\0\0'), tiff)),
        buildJpeg({ jfif: false }).subarray(2),
      );

      const result = stripImageMetadata(jpeg);

      expect(result).toEqual(buildJpeg({ jfif: false }));
    });

    it('Orientation の型が SHORT でない EXIF は、Orientation を書き戻さずに除去。', () => {
      const tiff = buildTiff({ orientation: 6 });
      new DataView(tiff.buffer).setUint16(8 + 2 + 2, 4, true);
      const png = concatBytes(
        buildPng().subarray(0, 8 + 25),
        pngChunk('eXIf', tiff),
        buildPng().subarray(8 + 25),
      );

      const result = stripImageMetadata(png);

      expect(result).toEqual(buildPng());
    });

    it('Orientation の個数が 1 でない EXIF は、Orientation を書き戻さずに除去。', () => {
      const tiff = buildTiff({ orientation: 6 });
      new DataView(tiff.buffer).setUint32(8 + 2 + 4, 2, true);
      const png = concatBytes(
        buildPng().subarray(0, 8 + 25),
        pngChunk('eXIf', tiff),
        buildPng().subarray(8 + 25),
      );

      const result = stripImageMetadata(png);

      expect(result).toEqual(buildPng());
    });
  });

  describe('VP8X の大きさが壊れた WebP', () => {
    /** データの無い VP8X の後ろに、先頭の文字がアニメーションのビット (0x02) を持つチャンクを置く。 */
    const emptyVp8xWebp = (...rest: Uint8Array[]) =>
      riffWebp(
        webpChunk('VP8X', new Uint8Array(0)),
        webpChunk('BXYZ', ascii('unknown')),
        webpChunk('VP8 ', ascii('vp8-body')),
        ...rest,
      );

    it('VP8X のデータが無い場合は、後続のチャンクをフラグとして読まず、静止画と判定。', () => {
      expect(isAnimatedImage(emptyVp8xWebp())).toBe(false);
    });

    it('VP8X のデータが 10 バイトでない WebP は ImageMetadataError で失敗。', () => {
      const webp = emptyVp8xWebp(
        webpChunk('EXIF', buildTiff({ orientation: 6, secret: SECRET })),
      );
      expect(() => stripImageMetadata(webp)).toThrow(ImageMetadataError);
    });
  });

  describe('形式を判別できない入力', () => {
    it('JPEG、PNG、WebP 以外は ImageMetadataError で失敗。', () => {
      expect(() => stripImageMetadata(ascii('not-an-image'))).toThrow(
        ImageMetadataError,
      );
      expect(() =>
        stripImageMetadata(concatBytes(ascii('....ftypheic'), buildTiff())),
      ).toThrow(ImageMetadataError);
    });
  });
});
