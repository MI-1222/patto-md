import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runWhoami } from '../src/commands/whoami.ts';
import { writeConfigFile } from '../src/lib/config.ts';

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

  describe('whoami コマンド', () => {
    it('未ログイン時に適切な案内を出力すること。', async () => {
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      await runWhoami();

      expect(logSpy).toHaveBeenCalledWith('未ログイン状態です。');
    });

    it('接続先 API が未設定の場合に PAT を送信せずエラー終了すること。', async () => {
      delete process.env.PATTO_API_URL;
      await writeConfigFile({ token: validToken }, tempConfigFile);
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.spyOn(console, 'log').mockImplementation(() => {});

      await runWhoami();

      expect(process.exitCode).toBe(1);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(errSpy).toHaveBeenCalledWith(
        expect.stringContaining('接続先 API が設定されていません。'),
      );
    });

    it('ログイン済みの場合にマスクされたPATと接続状態を表示すること。', async () => {
      await writeConfigFile({ token: validToken }, tempConfigFile);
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
            scopes: ['documents:read', 'documents:write'],
            tokenName: 'CLI Dev Token',
          }),
        }),
      );
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      await runWhoami();

      expect(logSpy).toHaveBeenCalledWith(
        expect.stringContaining('現在のトークン: pmd_pat_...9012'),
      );
      expect(logSpy).toHaveBeenCalledWith('API認証状態: 有効(接続成功)。');
      expect(logSpy).toHaveBeenCalledWith('ユーザー名: testuser');
      expect(logSpy).toHaveBeenCalledWith('認証プロバイダ: github');
      expect(logSpy).toHaveBeenCalledWith('プロバイダユーザーID: 1');
      expect(logSpy).toHaveBeenCalledWith('トークン名: CLI Dev Token');
      expect(logSpy).toHaveBeenCalledWith(
        '認可スコープ: documents:read, documents:write',
      );
    });
  });
});
