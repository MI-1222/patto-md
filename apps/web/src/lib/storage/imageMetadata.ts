/**
 * 画像のバイト列を直接扱う、メタデータの除去とアニメーションの判定。
 *
 * 再エンコードせずに原本を公開する場合に、位置情報などを含みうるメタデータを取り除く。
 * 画素データには触れず、コンテナ構造 (JPEG のセグメント、PNG のチャンク、
 * WebP の RIFF チャンク) の単位で取捨する。
 *
 * - 取り除くもの: EXIF、XMP、IPTC、コメントとテキスト、および JPEG の EOI、PNG の IEND、
 *   WebP の RIFF のそれぞれより後ろに付いたデータ (MPF の副画像など)
 * - 構造が壊れている画像 (長さが範囲外、終端が無い、PNG の先頭が IHDR でない、
 *   RIFF の大きさが `WEBP` の識別子に満たないなど) は `ImageMetadataError` にする
 * - 残すもの: 色の再現に要る ICC プロファイル、JFIF、Adobe (APP14)、画素データ
 * - EXIF の Orientation が 2〜8 の場合は、Orientation だけを持つ最小の EXIF に置き換えて
 *   表示の向きを保つ
 */

/** 判別できる画像形式。 */
export type DetectedImageFormat = 'jpeg' | 'png' | 'webp';

/**
 * 画像の形式を判別できない、または構造を解析できない場合のエラー。
 *
 * メタデータを取り除けたことを保証できないため、呼び出し側はその画像を公開しない。
 */
export class ImageMetadataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImageMetadataError';
  }
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** 表示の向きを変える Orientation の値の範囲 (1 は回転なしのため含めない)。 */
const MIN_ROTATED_ORIENTATION = 2;
const MAX_ROTATED_ORIENTATION = 8;

/** EXIF の APP1 や WebP の EXIF チャンクの先頭に付く識別子。 */
const EXIF_HEADER = asciiBytes('Exif\0\0');

/** PNG で取り除くチャンク (EXIF とテキスト。XMP は `iTXt` に入る)。 */
const PNG_METADATA_CHUNKS = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt']);

/** WebP で取り除くチャンク。 */
const WEBP_METADATA_CHUNKS = new Set(['EXIF', 'XMP ']);

/** `VP8X` のフラグのビット。 */
const VP8X_ANIMATION_FLAG = 0x02;
const VP8X_XMP_FLAG = 0x04;
const VP8X_EXIF_FLAG = 0x08;

/** `VP8X` のデータのバイト数 (フラグ、予約、キャンバスの幅と高さ)。 */
const VP8X_DATA_SIZE = 10;

/**
 * 先頭のシグネチャから画像形式を判別する。
 *
 * @param bytes - 画像のバイト列。
 * @returns 判別した形式。JPEG、PNG、WebP 以外は `null`。
 */
export function detectImageFormat(
  bytes: Uint8Array,
): DetectedImageFormat | null {
  if (bytes.length >= 3 && startsWith(bytes, [0xff, 0xd8, 0xff])) {
    return 'jpeg';
  }
  if (startsWith(bytes, PNG_SIGNATURE)) {
    return 'png';
  }
  if (
    bytes.length >= 12 &&
    readFourCc(bytes, 0) === 'RIFF' &&
    readFourCc(bytes, 8) === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

/**
 * アニメーション画像 (APNG、アニメーション WebP) かを判定する。
 *
 * - APNG: 最初の `IDAT` より前に `acTL` がある
 * - WebP: `VP8X` のアニメーションのフラグが立っている、または `ANIM`、`ANMF` がある
 *
 * GIF は拡張子と MIME で判定するため、ここでは扱わない。構造を解析できない場合は
 * `false` を返し、判定を除去の側 (`stripImageMetadata`) のエラーに委ねる。
 *
 * @param bytes - 画像のバイト列。
 * @returns アニメーション画像なら `true`。
 */
export function isAnimatedImage(bytes: Uint8Array): boolean {
  const format = detectImageFormat(bytes);

  if (format === 'png') {
    let offset = PNG_SIGNATURE.length;
    while (offset + 8 <= bytes.length) {
      const length = readUint32(bytes, offset, false);
      const type = readFourCc(bytes, offset + 4);
      if (type === 'acTL') return true;
      if (type === 'IDAT' || type === 'IEND') return false;
      offset += 12 + length;
    }
    return false;
  }

  if (format === 'webp') {
    const end = Math.min(bytes.length, 8 + readUint32(bytes, 4, true));
    let offset = 12;
    while (offset + 8 <= end) {
      const fourCc = readFourCc(bytes, offset);
      const size = readUint32(bytes, offset + 4, true);
      if (fourCc === 'VP8X' && size >= 1 && offset + 8 < end) {
        if ((bytes[offset + 8] & VP8X_ANIMATION_FLAG) !== 0) return true;
      }
      if (fourCc === 'ANIM' || fourCc === 'ANMF') return true;
      offset += 8 + size + (size % 2);
    }
  }

  return false;
}

/**
 * 画像のバイト列から、位置情報などを含みうるメタデータを取り除く。
 *
 * 画素データは変えない。EXIF の Orientation が 2〜8 の場合は、Orientation だけを持つ
 * 最小の EXIF を書き戻す。取り除くものが無い場合は、受け取った配列をそのまま返す。
 *
 * @param bytes - 画像のバイト列 (JPEG、PNG、WebP)。
 * @returns メタデータを取り除いたバイト列。変更が無ければ `bytes` と同じ参照。
 * @throws {ImageMetadataError} 形式を判別できない場合、または構造が壊れている場合。
 */
export function stripImageMetadata(
  bytes: Uint8Array<ArrayBuffer>,
): Uint8Array<ArrayBuffer> {
  switch (detectImageFormat(bytes)) {
    case 'jpeg':
      return stripJpegMetadata(bytes);
    case 'png':
      return stripPngMetadata(bytes);
    case 'webp':
      return stripWebpMetadata(bytes);
    default:
      throw new ImageMetadataError(
        '画像の形式を判別できません (対応形式: JPEG、PNG、WebP)。',
      );
  }
}

/**
 * JPEG のメタデータを取り除く。
 *
 * セグメントは許可リストで残す (APP0、ICC_PROFILE の APP2、APP14 とその他の非 APP の
 * セグメント)。APP1 (EXIF、XMP)、APP13 (IPTC)、MPF などのその他の APPn、COM は取り除き、
 * EOI より後ろは切り捨てる。
 */
function stripJpegMetadata(
  bytes: Uint8Array<ArrayBuffer>,
): Uint8Array<ArrayBuffer> {
  const kept: Uint8Array[] = [bytes.subarray(0, 2)];
  let orientation: number | null = null;
  let removed = false;
  let offset = 2;
  let insertExifAt = 1;

  while (true) {
    if (offset >= bytes.length || bytes[offset] !== 0xff) {
      throw new ImageMetadataError('JPEG のセグメントの構造が壊れています。');
    }
    // マーカーの前の詰め物 (連続する 0xFF) を読み飛ばす。
    let markerOffset = offset;
    while (
      markerOffset + 1 < bytes.length &&
      bytes[markerOffset + 1] === 0xff
    ) {
      markerOffset++;
    }
    if (markerOffset + 1 >= bytes.length) {
      throw new ImageMetadataError('JPEG の終端 (EOI) がありません。');
    }
    const marker = bytes[markerOffset + 1];

    if (marker === 0xd9) {
      kept.push(bytes.subarray(offset, markerOffset + 2));
      if (markerOffset + 2 < bytes.length) removed = true;
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      kept.push(bytes.subarray(offset, markerOffset + 2));
      offset = markerOffset + 2;
      continue;
    }
    if (marker === 0x00 || marker === 0xd8) {
      throw new ImageMetadataError('JPEG のセグメントの構造が壊れています。');
    }

    if (markerOffset + 4 > bytes.length) {
      throw new ImageMetadataError('JPEG のセグメントの構造が壊れています。');
    }
    const length = (bytes[markerOffset + 2] << 8) | bytes[markerOffset + 3];
    const segmentEnd = markerOffset + 2 + length;
    if (length < 2 || segmentEnd > bytes.length) {
      throw new ImageMetadataError('JPEG のセグメントの長さが不正です。');
    }
    const payload = bytes.subarray(markerOffset + 4, segmentEnd);

    if (marker === 0xda) {
      const scanEnd = findEntropyCodedDataEnd(bytes, segmentEnd);
      kept.push(bytes.subarray(offset, scanEnd));
      offset = scanEnd;
      continue;
    }

    if (isRemovableJpegSegment(marker, payload)) {
      if (marker === 0xe1 && startsWith(payload, EXIF_HEADER)) {
        orientation ??= readTiffOrientation(
          payload.subarray(EXIF_HEADER.length),
        );
      }
      removed = true;
    } else {
      kept.push(bytes.subarray(offset, segmentEnd));
      if (marker === 0xe0 && kept.length === 2) {
        insertExifAt = 2;
      }
    }
    offset = segmentEnd;
  }

  if (!removed) {
    return bytes;
  }
  if (orientation !== null && isRotatedOrientation(orientation)) {
    const payload = concat([EXIF_HEADER, buildOrientationTiff(orientation)]);
    const length = payload.length + 2;
    kept.splice(
      insertExifAt,
      0,
      concat([
        Uint8Array.from([0xff, 0xe1, length >> 8, length & 0xff]),
        payload,
      ]),
    );
  }
  return concat(kept);
}

/** JPEG のセグメントが取り除く対象かを判定する。 */
function isRemovableJpegSegment(marker: number, payload: Uint8Array): boolean {
  if (marker === 0xfe) {
    return true;
  }
  if (marker < 0xe0 || marker > 0xef) {
    return false;
  }
  if (marker === 0xe0 || marker === 0xee) {
    return false;
  }
  if (marker === 0xe2) {
    return !startsWith(payload, asciiBytes('ICC_PROFILE\0'));
  }
  return true;
}

/**
 * SOS の後ろのエントロピー符号化データの終わり (次のマーカーの位置) を探す。
 *
 * `FF 00` (バイトスタッフィング)、`FF D0`〜`FF D7` (リスタートマーカー)、連続する `FF` は
 * データの一部として読み飛ばす。
 */
function findEntropyCodedDataEnd(bytes: Uint8Array, start: number): number {
  let offset = start;
  while (offset + 1 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset++;
      continue;
    }
    const next = bytes[offset + 1];
    if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) {
      offset += 2;
      continue;
    }
    if (next === 0xff) {
      offset++;
      continue;
    }
    return offset;
  }
  throw new ImageMetadataError('JPEG の終端 (EOI) がありません。');
}

/**
 * PNG のメタデータを取り除く。
 *
 * `eXIf`、`tEXt`、`zTXt`、`iTXt` を取り除き、IEND より後ろは切り捨てる。
 * Orientation を書き戻す場合は、`IHDR` の直後に `eXIf` を置く。
 */
function stripPngMetadata(
  bytes: Uint8Array<ArrayBuffer>,
): Uint8Array<ArrayBuffer> {
  const kept: Uint8Array[] = [bytes.subarray(0, PNG_SIGNATURE.length)];
  let orientation: number | null = null;
  let removed = false;
  let offset = PNG_SIGNATURE.length;
  let reachedEnd = false;

  while (offset + 12 <= bytes.length) {
    const length = readUint32(bytes, offset, false);
    const type = readFourCc(bytes, offset + 4);
    const chunkEnd = offset + 12 + length;
    if (chunkEnd > bytes.length) {
      throw new ImageMetadataError('PNG のチャンクの長さが不正です。');
    }
    // 仕様上、先頭のチャンクは IHDR に限られる。Orientation はその直後へ書き戻す。
    if (offset === PNG_SIGNATURE.length && type !== 'IHDR') {
      throw new ImageMetadataError(
        'PNG の先頭のチャンクが IHDR ではありません。',
      );
    }

    if (PNG_METADATA_CHUNKS.has(type)) {
      if (type === 'eXIf') {
        orientation ??= readTiffOrientation(
          bytes.subarray(offset + 8, offset + 8 + length),
        );
      }
      removed = true;
    } else {
      kept.push(bytes.subarray(offset, chunkEnd));
    }
    offset = chunkEnd;

    if (type === 'IEND') {
      reachedEnd = true;
      break;
    }
  }

  if (!reachedEnd) {
    throw new ImageMetadataError('PNG の終端 (IEND) がありません。');
  }
  if (offset < bytes.length) {
    removed = true;
  }
  if (!removed) {
    return bytes;
  }
  if (orientation !== null && isRotatedOrientation(orientation)) {
    kept.splice(2, 0, buildPngChunk('eXIf', buildOrientationTiff(orientation)));
  }
  return concat(kept);
}

/**
 * WebP のメタデータを取り除く。
 *
 * 拡張形式 (`VP8X`) の `EXIF` と `XMP ` を取り除き、`VP8X` のフラグと RIFF の大きさを
 * 合わせる。RIFF より後ろは切り捨てる。Orientation を書き戻す場合は、末尾に `EXIF` を置く。
 */
function stripWebpMetadata(
  bytes: Uint8Array<ArrayBuffer>,
): Uint8Array<ArrayBuffer> {
  const riffEnd = 8 + readUint32(bytes, 4, true);
  // RIFF の大きさは、少なくとも識別子 `WEBP` の 4 バイトを含む。
  if (riffEnd < 12 || riffEnd > bytes.length) {
    throw new ImageMetadataError('WebP の RIFF の大きさが不正です。');
  }

  const chunks: { fourCc: string; bytes: Uint8Array }[] = [];
  let orientation: number | null = null;
  let removed = riffEnd < bytes.length;
  let offset = 12;

  while (offset < riffEnd) {
    if (offset + 8 > riffEnd) {
      throw new ImageMetadataError('WebP のチャンクの構造が壊れています。');
    }
    const fourCc = readFourCc(bytes, offset);
    const size = readUint32(bytes, offset + 4, true);
    const chunkEnd = offset + 8 + size + (size % 2);
    if (offset + 8 + size > riffEnd) {
      throw new ImageMetadataError('WebP のチャンクの長さが不正です。');
    }
    // 仕様上、VP8X のデータは 10 バイトに固定される。フラグを書き換えるため検査する。
    if (fourCc === 'VP8X' && size !== VP8X_DATA_SIZE) {
      throw new ImageMetadataError('WebP の VP8X チャンクの長さが不正です。');
    }

    if (WEBP_METADATA_CHUNKS.has(fourCc)) {
      if (fourCc === 'EXIF') {
        const data = bytes.subarray(offset + 8, offset + 8 + size);
        orientation ??= readTiffOrientation(
          startsWith(data, EXIF_HEADER)
            ? data.subarray(EXIF_HEADER.length)
            : data,
        );
      }
      removed = true;
    } else {
      // RIFF の末尾で詰め物が欠けたチャンクは、後ろにチャンクを足せるよう詰め物を補う。
      chunks.push({
        fourCc,
        bytes:
          chunkEnd <= riffEnd
            ? bytes.subarray(offset, chunkEnd)
            : concat([bytes.subarray(offset, riffEnd), new Uint8Array(1)]),
      });
    }
    offset = chunkEnd;
  }

  if (!removed) {
    return bytes;
  }

  const orientationToWrite =
    orientation !== null && isRotatedOrientation(orientation)
      ? orientation
      : null;
  const vp8x = chunks.find((chunk) => chunk.fourCc === 'VP8X');
  if (vp8x && vp8x.bytes.length > 8) {
    const header = Uint8Array.from(vp8x.bytes);
    header[8] &= ~(VP8X_XMP_FLAG | VP8X_EXIF_FLAG);
    if (orientationToWrite !== null) {
      header[8] |= VP8X_EXIF_FLAG;
    }
    vp8x.bytes = header;
  }

  const body = chunks.map((chunk) => chunk.bytes);
  if (vp8x && orientationToWrite !== null) {
    body.push(buildWebpChunk('EXIF', buildOrientationTiff(orientationToWrite)));
  }

  const riffBody = concat([asciiBytes('WEBP'), ...body]);
  const header = new Uint8Array(8);
  header.set(asciiBytes('RIFF'), 0);
  writeUint32(header, 4, riffBody.length, true);
  return concat([header, riffBody]);
}

/**
 * TIFF 構造 (EXIF の本体) の IFD0 から Orientation を読む。
 *
 * @param tiff - バイト順の印 (`II` または `MM`) から始まるバイト列。
 * @returns Orientation の値。読めない場合は `null`。
 */
function readTiffOrientation(tiff: Uint8Array): number | null {
  if (tiff.length < 8) return null;
  let littleEndian: boolean;
  if (tiff[0] === 0x49 && tiff[1] === 0x49) {
    littleEndian = true;
  } else if (tiff[0] === 0x4d && tiff[1] === 0x4d) {
    littleEndian = false;
  } else {
    return null;
  }
  if (readUint16(tiff, 2, littleEndian) !== 42) return null;

  const ifdOffset = readUint32(tiff, 4, littleEndian);
  // IFD0 は 8 バイトの TIFF ヘッダーより後ろにある。
  if (ifdOffset < 8 || ifdOffset + 2 > tiff.length) return null;
  const entryCount = readUint16(tiff, ifdOffset, littleEndian);

  for (let index = 0; index < entryCount; index++) {
    const entry = ifdOffset + 2 + index * 12;
    if (entry + 12 > tiff.length) return null;
    if (readUint16(tiff, entry, littleEndian) !== 0x0112) continue;
    // Orientation は SHORT 型の値 1 個で、値はエントリの中に直接入る。
    if (readUint16(tiff, entry + 2, littleEndian) !== 3) return null;
    if (readUint32(tiff, entry + 4, littleEndian) !== 1) return null;
    return readUint16(tiff, entry + 8, littleEndian);
  }
  return null;
}

/**
 * Orientation だけを IFD0 に持つ、最小の TIFF 構造 (ビッグエンディアン) を作る。
 *
 * @param orientation - Orientation の値 (2〜8)。
 * @returns 26 バイトの TIFF 構造。
 */
function buildOrientationTiff(orientation: number): Uint8Array {
  const tiff = new Uint8Array(26);
  tiff.set(asciiBytes('MM'), 0);
  writeUint16(tiff, 2, 42);
  writeUint32(tiff, 4, 8, false);
  writeUint16(tiff, 8, 1);
  writeUint16(tiff, 10, 0x0112);
  writeUint16(tiff, 12, 3);
  writeUint32(tiff, 14, 1, false);
  writeUint16(tiff, 18, orientation);
  writeUint32(tiff, 22, 0, false);
  return tiff;
}

/** 表示の向きを変える Orientation かを判定する。 */
function isRotatedOrientation(orientation: number): boolean {
  return (
    orientation >= MIN_ROTATED_ORIENTATION &&
    orientation <= MAX_ROTATED_ORIENTATION
  );
}

/** PNG のチャンク (長さ、種別、データ、CRC) を作る。 */
function buildPngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  writeUint32(chunk, 0, data.length, false);
  chunk.set(asciiBytes(type), 4);
  chunk.set(data, 8);
  writeUint32(
    chunk,
    8 + data.length,
    crc32(chunk.subarray(4, 8 + data.length)),
    false,
  );
  return chunk;
}

/** WebP のチャンクを作る。奇数長のデータには詰め物を 1 バイト付ける。 */
function buildWebpChunk(fourCc: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(8 + data.length + (data.length % 2));
  chunk.set(asciiBytes(fourCc), 0);
  writeUint32(chunk, 4, data.length, true);
  chunk.set(data, 8);
  return chunk;
}

let crcTable: Uint32Array | null = null;

/** PNG のチャンクの CRC-32 を計算する。 */
function crc32(data: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) {
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const byte of data) {
    crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function asciiBytes(text: string): Uint8Array {
  return Uint8Array.from(text, (char) => char.charCodeAt(0));
}

function startsWith(bytes: Uint8Array, prefix: ArrayLike<number>): boolean {
  if (bytes.length < prefix.length) return false;
  for (let index = 0; index < prefix.length; index++) {
    if (bytes[index] !== prefix[index]) return false;
  }
  return true;
}

function readFourCc(bytes: Uint8Array, offset: number): string {
  if (offset + 4 > bytes.length) return '';
  return String.fromCharCode(
    bytes[offset],
    bytes[offset + 1],
    bytes[offset + 2],
    bytes[offset + 3],
  );
}

function readUint16(
  bytes: Uint8Array,
  offset: number,
  littleEndian: boolean,
): number {
  if (offset + 2 > bytes.length) return 0;
  return littleEndian
    ? bytes[offset] | (bytes[offset + 1] << 8)
    : (bytes[offset] << 8) | bytes[offset + 1];
}

function readUint32(
  bytes: Uint8Array,
  offset: number,
  littleEndian: boolean,
): number {
  if (offset + 4 > bytes.length) return 0;
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 4);
  return view.getUint32(0, littleEndian);
}

function writeUint16(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = (value >> 8) & 0xff;
  bytes[offset + 1] = value & 0xff;
}

function writeUint32(
  bytes: Uint8Array,
  offset: number,
  value: number,
  littleEndian: boolean,
): void {
  new DataView(bytes.buffer, bytes.byteOffset + offset, 4).setUint32(
    0,
    value,
    littleEndian,
  );
}

function concat(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const result = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}
