import { describe, expect, it } from 'vitest';
import { EXPIRATION_PRESETS } from '../../constants/expiration.ts';
import { serializeMarkdownDestination } from '../../markdown/replace.ts';
import { generatePlaceholderR2Key, generateR2Key } from '../asset.ts';

/** UTF-8 のバイト数を返す。 */
function byteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

describe('generatePlaceholderR2Key', () => {
  const fileNames = [
    'a.png',
    '図 1.png',
    'a (1).png',
    'a#b+c.png',
    '..png',
    '',
    '😀.png',
    'a<b>.png',
  ];

  it('発行されるキーと、本文に書くリンク先の大きさが一致。', () => {
    for (const expiration of [...EXPIRATION_PRESETS, undefined]) {
      for (const fileName of fileNames) {
        const placeholder = generatePlaceholderR2Key(fileName, expiration);
        const issued = generateR2Key(crypto.randomUUID(), fileName, expiration);
        const label = `${expiration}: ${JSON.stringify(fileName)}`;

        expect(byteLength(placeholder), label).toBe(byteLength(issued));
        expect(
          byteLength(
            serializeMarkdownDestination(`/api/assets/${placeholder}`),
          ),
          label,
        ).toBe(
          byteLength(serializeMarkdownDestination(`/api/assets/${issued}`)),
        );
      }
    }
  });
});
