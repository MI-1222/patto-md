import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runLogin } from '../src/commands/login.ts';
import { readConfigFile } from '../src/lib/config.ts';

describe('CLI コマンド実行テスト (commands/*.ts)', () => {
  let tempDir: string;
  let tempConfigFile: string;

  const validToken = 'pmd_pat_0123456789012345678901234567890123456789012';

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'patto-cli-cmd-test-'));
    tempConfigFile = path.join(tempDir, 'config.json');

    process.env.PATTO_CONFIG_PATH = tempConfigFile;
    process.env.PATTO_API_URL = 'http://localhost:8787';
    delete process.env.PATTO_PAT;
    delete process.env.PATTO_TOKEN;
    delete process.env.PATTO_API_KEY;

    vi.restoreAllMocks();
    process.exitCode = undefined;
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
    delete process.env.PATTO_CONFIG_PATH;
    delete process.env.PATTO_API_URL;
    delete process.env.PATTO_PAT;
    delete process.env.PATTO_TOKEN;
    delete process.env.PATTO_API_KEY;
    process.exitCode = undefined;
  });

  describe('login コマンド', () => {
    it('--token オプションで渡された正当なPATを設定ファイルへ保存すること。', async () => {
      // API疎通のモック (/api/auth/me)
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          json: async () => ({
            user: {
              username: 'testuser',
              provider: 'github',
              providerUserId: '1',
              avatarUrl: null,
            },
          }),
        }),
      );

      await runLogin({ token: validToken });

      const config = await readConfigFile(tempConfigFile);
      expect(config.token).toBe(validToken);
      expect(process.exitCode).toBeUndefined();
    });

    it('--api-url と --frontend-url を指定した場合に、接続確認の成功後に設定ファイルへ保存すること。', async () => {
      delete process.env.PATTO_API_URL;
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          user: {
            username: 'testuser',
            provider: 'github',
            providerUserId: '1',
            avatarUrl: null,
          },
        }),
      });
      vi.stubGlobal('fetch', fetchMock);
      vi.spyOn(console, 'log').mockImplementation(() => {});

      await runLogin({
        token: validToken,
        apiUrl: 'https://api.example.com',
        frontendUrl: 'https://web.example.com',
      });

      expect(process.exitCode).toBeUndefined();
      expect(fetchMock).toHaveBeenCalledWith(
        'https://api.example.com/api/auth/me',
        expect.anything(),
      );
      const config = await readConfigFile(tempConfigFile);
      expect(config).toEqual({
        token: validToken,
        apiUrl: 'https://api.example.com',
        frontendUrl: 'https://web.example.com',
      });
    });

    it('接続先 API が未設定の場合に通信も保存もせずエラー終了すること。', async () => {
      delete process.env.PATTO_API_URL;
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      await runLogin({ token: validToken });

      expect(process.exitCode).toBe(1);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(errSpy).toHaveBeenCalledWith(
        expect.stringContaining('接続先 API が設定されていません。'),
      );
      expect(logSpy).not.toHaveBeenCalledWith(
        expect.stringContaining('ログインに成功'),
      );
      const config = await readConfigFile(tempConfigFile);
      expect(config.token).toBeUndefined();
    });

    it.each([
      [
        '認証に失敗した',
        () => vi.fn().mockResolvedValue({ ok: false, status: 401 }),
      ],
      ['接続に失敗した', () => vi.fn().mockRejectedValue(new Error('offline'))],
    ])(
      '接続確認で%s場合に成功と表示せず、トークンを保存せずエラー終了すること。',
      async (_label, createFetchMock) => {
        vi.stubGlobal('fetch', createFetchMock());
        const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

        await runLogin({ token: validToken });

        expect(process.exitCode).toBe(1);
        expect(logSpy).not.toHaveBeenCalledWith(
          expect.stringContaining('ログインに成功'),
        );
        const reported = errSpy.mock.calls.flat().join('\n');
        expect(reported).toContain('http://localhost:8787');
        expect(reported).toContain('接続検証に失敗');
        const config = await readConfigFile(tempConfigFile);
        expect(config.token).toBeUndefined();
      },
    );

    it('不正な形式のPATが渡された場合にエラー終了すること。', async () => {
      await runLogin({ token: 'invalid_token' });

      expect(process.exitCode).toBe(1);
      const config = await readConfigFile(tempConfigFile);
      expect(config.token).toBeUndefined();
    });

    it('非TTY環境かつ引数未指定の場合にエラー終了すること。', async () => {
      // process.stdin.isTTY を false に偽装
      const originalIsTTY = process.stdin.isTTY;
      Object.defineProperty(process.stdin, 'isTTY', {
        value: false,
        configurable: true,
      });

      try {
        await runLogin({});
        expect(process.exitCode).toBe(1);
      } finally {
        Object.defineProperty(process.stdin, 'isTTY', {
          value: originalIsTTY,
          configurable: true,
        });
      }
    });
  });
});
