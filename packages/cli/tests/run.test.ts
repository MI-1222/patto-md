import { beforeEach, describe, expect, it, vi } from 'vitest';
import { run } from '../src/index.ts';
import { runPublish } from '../src/commands/publish.ts';

vi.mock('../src/commands/publish.ts', () => ({
  runPublish: vi.fn(async () => {}),
}));

describe('CLI の実行 (run)', () => {
  beforeEach(() => {
    vi.mocked(runPublish).mockClear();
  });

  it('数値に読める --folder と --tag を、書かれたとおりの文字列で publish へ渡す。', async () => {
    await run([
      'node',
      'patto-md',
      'publish',
      'doc.md',
      '--folder',
      '00123',
      '--tag',
      '007',
      '--tag',
      '1e3',
    ]);

    expect(runPublish).toHaveBeenCalledTimes(1);
    const options = vi.mocked(runPublish).mock.calls[0][1];
    expect(options?.folder).toBe('00123');
    expect(options?.tag).toEqual(['007', '1e3']);
  });

  it('publish を省略した形式でも、同じ文字列で渡す。', async () => {
    await run(['node', 'patto-md', 'doc.md', '-f=007', '--tag=0x1F']);

    const options = vi.mocked(runPublish).mock.calls[0][1];
    expect(options?.folder).toBe('007');
    expect(options?.tag).toBe('0x1F');
  });

  it.each([
    ['短い形', ['-t', '2026', '-p', '00001234']],
    ['長い形', ['--title', '2026', '--passcode=00001234']],
  ])(
    '数値に読めるタイトルとパスコードを、%sでも書かれたとおりの文字列で渡す。',
    async (_name, args) => {
      await run(['node', 'patto-md', 'doc.md', ...args]);

      const options = vi.mocked(runPublish).mock.calls[0][1];
      expect(options?.title).toBe('2026');
      expect(options?.passcode).toBe('00001234');
    },
  );

  it.each(['-t', '-p'])(
    '値の無い %s は、これまでどおり解析器のエラーにする。',
    async (flag) => {
      await expect(run(['node', 'patto-md', 'doc.md', flag])).rejects.toThrow(
        'value is missing',
      );
      expect(runPublish).not.toHaveBeenCalled();
    },
  );

  it('他のオプションの値は、これまでどおり解析の結果を使う。', async () => {
    await run(['node', 'patto-md', 'publish', 'doc.md', '--title', 'メモ']);

    const options = vi.mocked(runPublish).mock.calls[0][1];
    expect(options?.title).toBe('メモ');
    expect('folder' in (options ?? {})).toBe(false);
    expect('tag' in (options ?? {})).toBe(false);
  });
});
