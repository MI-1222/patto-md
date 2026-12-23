import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runLogout } from '../src/commands/logout.ts';
import { readConfigFile, writeConfigFile } from '../src/lib/config.ts';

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

  describe('logout コマンド', () => {
    it('設定ファイルに保存されていたトークンを消去すること。', async () => {
      await writeConfigFile(
        { token: validToken, apiUrl: 'http://localhost:8787' },
        tempConfigFile,
      );

      await runLogout();

      const config = await readConfigFile(tempConfigFile);
      expect(config.token).toBeUndefined();
      expect(config.apiUrl).toBe('http://localhost:8787');
    });
  });
});
