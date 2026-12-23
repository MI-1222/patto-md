import { describe, expect, it } from 'vitest';

import { formatFileSize } from '../fileSize';

describe('ファイルサイズの整形(src/lib/format/fileSize.ts)', () => {
  it.each([
    [0, '0 B'],
    [1, '1 B'],
    [1023, '1023 B'],
    [1024, '1.0 KB'],
    [1536, '1.5 KB'],
    // 1 MiB の直前は、KB の小数第 1 位への丸めにより `1024.0 KB` と示す(従来の表示を保つ)。
    [1024 * 1024 - 1, '1024.0 KB'],
    [1024 * 1024, '1.0 MB'],
    [1.25 * 1024 * 1024, '1.3 MB'],
    [25 * 1024 * 1024, '25.0 MB'],
  ])('%d バイトを `%s` に整形。', (bytes, expected) => {
    expect(formatFileSize(bytes)).toBe(expected);
  });
});
