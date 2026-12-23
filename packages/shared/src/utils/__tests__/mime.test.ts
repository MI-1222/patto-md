import { describe, expect, it } from 'vitest';
import { ALLOWED_IMAGE_MIME_TYPES } from '../../constants/mime.ts';
import {
  EXTENSION_IMAGE_MIME_MAP,
  extensionForImageMimeType,
  IMAGE_EXTENSION_BY_MIME_MAP,
} from '../mime.ts';

describe('extensionForImageMimeType', () => {
  it.each([
    ['image/png', 'png'],
    ['image/jpeg', 'jpg'],
    ['image/gif', 'gif'],
    ['image/webp', 'webp'],
    ['image/svg+xml', 'svg'],
  ])('%s の拡張子として `%s` を返却。', (mime, expected) => {
    expect(extensionForImageMimeType(mime)).toBe(expected);
  });

  it.each(['', 'image/bmp', 'text/markdown', 'IMAGE/PNG', 'application/pdf'])(
    '許可された画像でない `%s` は null を返却。',
    (mime) => {
      expect(extensionForImageMimeType(mime)).toBeNull();
    },
  );

  it('許可された画像MIMEタイプのすべてに、拡張子を返却。', () => {
    for (const mime of ALLOWED_IMAGE_MIME_TYPES) {
      expect(extensionForImageMimeType(mime)).not.toBeNull();
    }
  });

  it('返却した拡張子は、拡張子から引く表で同じMIMEタイプに戻る。', () => {
    for (const mime of ALLOWED_IMAGE_MIME_TYPES) {
      const extension = IMAGE_EXTENSION_BY_MIME_MAP[mime];
      expect(EXTENSION_IMAGE_MIME_MAP[extension]).toBe(mime);
    }
  });
});
