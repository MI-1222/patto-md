import { describe, expect, it } from 'vitest';
import {
  BYTES_PER_MIB,
  MAX_SINGLE_FILE_SIZE,
  MAX_TOTAL_FILE_SIZE,
} from '../upload.ts';

describe('アップロードのサイズの定数', () => {
  it('1 MiB のバイト数を 1048576 で定義。', () => {
    expect(BYTES_PER_MIB).toBe(1_048_576);
  });

  it('単一ファイルの上限を 10 MiB、合計の上限を 30 MiB で定義。', () => {
    expect(MAX_SINGLE_FILE_SIZE).toBe(10 * 1_048_576);
    expect(MAX_TOTAL_FILE_SIZE).toBe(30 * 1_048_576);
  });
});
