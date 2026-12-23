import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { generateR2Key, type ExpirationPreset } from '@patto-md/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runLogin } from '../src/commands/login.ts';
import { runLogout } from '../src/commands/logout.ts';
import { runPublish } from '../src/commands/publish.ts';
import { runWhoami } from '../src/commands/whoami.ts';
import { readConfigFile, writeConfigFile } from '../src/lib/config.ts';

describe('CLI コマンド実行テスト (commands/*.ts)', () => {
  let tempDir: string;
  let tempConfigFile: string;
  let markdownFile: string;

  const validToken = 'pmd_pat_0123456789012345678901234567890123456789012';

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'patto-cli-cmd-test-'));
    tempConfigFile = path.join(tempDir, 'config.json');
    markdownFile = path.join(tempDir, 'sample.md');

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

  describe('publish コマンド', () => {
    it('トークンが未設定の場合にエラー終了すること。', async () => {
      await fs.writeFile(markdownFile, '# サンプル\n\n本文。');
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      await runPublish(markdownFile);

      expect(process.exitCode).toBe(1);
      expect(errSpy).toHaveBeenCalledWith(
        expect.stringContaining(
          'パーソナルアクセストークン(PAT)が設定されていません。',
        ),
      );
    });

    it('接続先 API が未設定の場合に PAT も本文も送信せずエラー終了すること。', async () => {
      delete process.env.PATTO_API_URL;
      await writeConfigFile({ token: validToken }, tempConfigFile);
      await fs.writeFile(markdownFile, '# サンプル\n\n本文。');
      const fetchMock = vi.fn().mockRejectedValue(new Error('unreachable'));
      vi.stubGlobal('fetch', fetchMock);
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.spyOn(console, 'log').mockImplementation(() => {});

      await runPublish(markdownFile, { copy: false });

      expect(process.exitCode).toBe(1);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(errSpy).toHaveBeenCalledWith(
        expect.stringContaining('接続先 API が設定されていません。'),
      );
    });

    it('存在しないファイルパスが指定された場合にエラー終了すること。', async () => {
      await writeConfigFile({ token: validToken }, tempConfigFile);
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      await runPublish(path.join(tempDir, 'non_existent.md'));

      expect(process.exitCode).toBe(1);
      expect(errSpy).toHaveBeenCalledWith(
        expect.stringContaining('Markdownファイルの読み込みに失敗しました'),
      );
    });

    it('参照画像が存在しない場合にエラー終了し、--allow-missing 指定時はスキップして公開できること。', async () => {
      await writeConfigFile({ token: validToken }, tempConfigFile);
      await fs.writeFile(
        markdownFile,
        '# タイトル\n\n![欠落画像](./missing.png)',
      );

      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      // 1. allowMissing なし -> エラー終了
      await runPublish(markdownFile);
      expect(process.exitCode).toBe(1);
      expect(errSpy).toHaveBeenCalled();

      process.exitCode = undefined;

      // 2. allowMissing あり -> 正常終了
      const fetchMock = vi
        .fn()
        .mockImplementation((url: string, init?: RequestInit) => {
          if (url.includes('/api/upload/sign')) {
            return Promise.resolve({
              ok: true,
              json: async () => ({
                files: [
                  {
                    fileId: 'file-md',
                    r2Key: 'exp-7d/file-md.md',
                    uploadUrl: 'https://r2.example.com/put-md',
                  },
                ],
              }),
            });
          }
          if (init?.method === 'PUT') {
            return Promise.resolve({ ok: true });
          }
          if (url.includes('/api/documents')) {
            return Promise.resolve({
              ok: true,
              json: async () => ({
                id: 'slug12345678',
                url: '/p/slug12345678',
                title: 'タイトル',
                createdAt: new Date().toISOString(),
              }),
            });
          }
          return Promise.resolve({ ok: false, status: 404 });
        });
      vi.stubGlobal('fetch', fetchMock);

      await runPublish(markdownFile, { allowMissing: true, copy: false });
      expect(process.exitCode).toBeUndefined();
    });

    it('Markdown のディレクトリ外の画像は送信せずにエラー終了し、--root の指定方法を案内すること。', async () => {
      await writeConfigFile({ token: validToken }, tempConfigFile);
      const docsDir = path.join(tempDir, 'docs');
      await fs.mkdir(docsDir);
      await fs.writeFile(path.join(tempDir, 'outside.png'), 'outside-content');
      const nestedMarkdownFile = path.join(docsDir, 'sample.md');
      await fs.writeFile(nestedMarkdownFile, '![画像](../outside.png)');

      const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 500 });
      vi.stubGlobal('fetch', fetchMock);
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.spyOn(console, 'log').mockImplementation(() => {});

      await runPublish(nestedMarkdownFile, { copy: false });

      expect(process.exitCode).toBe(1);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(errSpy).toHaveBeenCalledWith(
        expect.stringContaining('--root <dir>'),
      );

      // --root を指定すると検査を通り、署名の要求まで進むこと。
      await runPublish(nestedMarkdownFile, { root: tempDir, copy: false });

      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/api/upload/sign'),
        expect.anything(),
      );
    });

    it.each([
      ['存在しないパス', './no-such-directory'],
      ['ファイル', 'sample.md'],
      ['数値に変換された指定', 0],
      ['複数の指定', ['a', 'b']],
    ])('--root が%sの場合に送信せずにエラー終了すること。', async (_, root) => {
      await writeConfigFile({ token: validToken }, tempConfigFile);
      await fs.writeFile(markdownFile, '# サンプル\n\n本文。');

      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      await runPublish(markdownFile, {
        root: (root === 'sample.md' ? markdownFile : root) as string,
        copy: false,
      });

      expect(process.exitCode).toBe(1);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(errSpy).toHaveBeenCalledWith(
        expect.stringContaining('--root には存在するディレクトリ'),
      );
    });

    it.each([
      ['拡張子の無いファイル', 'id_ed25519', 1],
      ['.md の後に拡張子が続くファイル', 'secret.md.bak', 1],
      ['.mdx のファイル', 'page.mdx', 1],
      ['名前の末尾が md のファイル', 'secretmd', 1],
      ['拡張子の無いファイル (多段のリンク)', 'id_ed25519', 2],
    ])(
      '%sを指すシンボリックリンクは、送信せずにエラー終了すること。',
      async (_, fileName, depth) => {
        await writeConfigFile({ token: validToken }, tempConfigFile);
        let linkTarget = path.join(tempDir, fileName);
        await fs.writeFile(linkTarget, 'secret-content');
        if (depth === 2) {
          // 途中のリンクは .md の名前にして、最終的な実体で判定することを確かめる。
          const middleLink = path.join(tempDir, 'middle.md');
          await fs.symlink(linkTarget, middleLink);
          linkTarget = middleLink;
        }
        await fs.symlink(linkTarget, markdownFile);

        const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 500 });
        vi.stubGlobal('fetch', fetchMock);
        const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(console, 'log').mockImplementation(() => {});

        await runPublish(markdownFile, { copy: false });

        expect(process.exitCode).toBe(1);
        expect(fetchMock).not.toHaveBeenCalled();
        expect(errSpy).toHaveBeenCalledWith(
          expect.stringContaining('シンボリックリンクの参照先が'),
        );
      },
    );

    it.each([
      ['.md を指すシンボリックリンク', 'note.md', true],
      ['大文字の .MARKDOWN を指すシンボリックリンク', 'NOTE.MARKDOWN', true],
      ['拡張子が .md でない通常のファイル', 'note.txt', false],
    ])('%sは署名の要求まで進むこと。', async (_, fileName, useSymlink) => {
      await writeConfigFile({ token: validToken }, tempConfigFile);
      // 参照先は、リンクを置くディレクトリの外にする。
      const notesDir = path.join(tempDir, 'notes');
      const docsDir = path.join(tempDir, 'docs');
      await fs.mkdir(notesDir);
      await fs.mkdir(docsDir);
      const sourceFile = path.join(notesDir, fileName);
      const linkFile = path.join(docsDir, 'sample.md');
      await fs.writeFile(sourceFile, '# ノート\n\n本文。');
      if (useSymlink) {
        await fs.symlink(sourceFile, linkFile);
      }

      const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 500 });
      vi.stubGlobal('fetch', fetchMock);
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.spyOn(console, 'log').mockImplementation(() => {});

      await runPublish(useSymlink ? linkFile : sourceFile, { copy: false });

      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/api/upload/sign'),
        expect.anything(),
      );
    });

    it('Markdownおよび画像が揃っている場合に一連のダイレクトアップロードとコミットが成功すること。', async () => {
      await writeConfigFile({ token: validToken }, tempConfigFile);

      const imgPath = path.join(tempDir, 'figure.png');
      await fs.writeFile(imgPath, Buffer.from('fake-image-bytes'));
      await fs.writeFile(
        markdownFile,
        '# タイトル\n\n![図1](./figure.png)\n\n本文テキスト。',
      );

      const fetchCalls: Array<{
        url: string;
        method: string;
        headers?: HeadersInit;
        body?: BodyInit | null;
      }> = [];

      vi.stubGlobal(
        'fetch',
        vi.fn().mockImplementation((url: string, init?: RequestInit) => {
          fetchCalls.push({
            url,
            method: init?.method || 'GET',
            headers: init?.headers,
            body: init?.body,
          });

          if (url.includes('/api/upload/sign')) {
            return Promise.resolve({
              ok: true,
              json: async () => ({
                files: [
                  {
                    fileId: 'f-md',
                    r2Key: 'exp-7d/content.md',
                    uploadUrl: 'https://r2.example.com/put-md',
                  },
                  {
                    fileId: 'f-img',
                    r2Key: 'exp-7d/figure.png',
                    uploadUrl: 'https://r2.example.com/put-img',
                  },
                ],
              }),
            });
          }

          if (init?.method === 'PUT') {
            return Promise.resolve({ ok: true });
          }

          if (url.includes('/api/documents')) {
            return Promise.resolve({
              ok: true,
              json: async () => ({
                id: 'slugabcdef12',
                url: '/p/slugabcdef12',
                title: 'タイトル',
                createdAt: new Date().toISOString(),
              }),
            });
          }

          return Promise.resolve({ ok: false, status: 404 });
        }),
      );

      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      await runPublish(markdownFile, {
        expiration: '7days',
        visibility: 'unlisted',
        copy: false,
      });

      expect(process.exitCode).toBeUndefined();

      // 署名要求の確認
      const signCall = fetchCalls.find((c) =>
        c.url.includes('/api/upload/sign'),
      );
      expect(signCall).toBeDefined();
      const signHeaders = signCall?.headers as
        Record<string, string> | undefined;
      expect(signHeaders?.Authorization).toBe(`Bearer ${validToken}`);

      // 画像PUTの確認 (Content-Type のみで Authorization がないこと)
      const imgPutCall = fetchCalls.find(
        (c) => c.url === 'https://r2.example.com/put-img',
      );
      expect(imgPutCall).toBeDefined();
      expect(imgPutCall?.headers).toEqual({
        'Content-Type': 'image/png',
        'If-None-Match': '*',
      });

      // Markdown PUTの確認 (置換後のURLが含まれていること)
      const mdPutCall = fetchCalls.find(
        (c) => c.url === 'https://r2.example.com/put-md',
      );
      expect(mdPutCall).toBeDefined();
      const uploadedMd = Buffer.from(
        (mdPutCall?.body as Buffer) || '',
      ).toString('utf-8');
      expect(uploadedMd).toContain('![図1](/api/assets/exp-7d/figure.png)');

      // コミット要求の確認
      const commitCall = fetchCalls.find((c) =>
        c.url.includes('/api/documents'),
      );
      expect(commitCall).toBeDefined();
      const commitPayload = JSON.parse(String(commitCall?.body || '{}'));
      expect(commitPayload.title).toBe('タイトル');
      expect(commitPayload.contentR2Key).toBe('exp-7d/content.md');
      expect(commitPayload.attachments).toHaveLength(1);
      expect(commitPayload.attachments[0].r2Key).toBe('exp-7d/figure.png');

      // 結果表示の確認
      expect(logSpy).toHaveBeenCalledWith(
        expect.stringContaining('URL: http://localhost:4321/p/slugabcdef12'),
      );
    });

    it('本文の署名は、画像の URL を置換した後の大きさで申告。', async () => {
      await writeConfigFile({ token: validToken }, tempConfigFile);

      await fs.writeFile(path.join(tempDir, '図 1.png'), Buffer.from('png'));
      await fs.writeFile(path.join(tempDir, 'b.png'), Buffer.from('png'));
      await fs.writeFile(
        markdownFile,
        '# 図の一覧\n\n![図](<./図 1.png>)\n\n![b](b.png "title")\n\n![再掲](<図 1.png>)\n',
      );

      /** 署名で申告した本文の大きさ。 */
      let declaredMarkdownSize: number | undefined;
      /** PUT した本体。キーは URL。 */
      const uploadedBodies = new Map<string, Buffer>();

      vi.stubGlobal(
        'fetch',
        vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
          if (url.includes('/api/upload/sign')) {
            const body = JSON.parse(String(init?.body)) as {
              files: { name: string; size: number; type: string }[];
              expiration?: ExpirationPreset;
            };
            const files = body.files.map((f, i) => {
              const fileId = crypto.randomUUID();
              if (f.type === 'text/markdown') {
                declaredMarkdownSize = f.size;
              }
              return {
                fileId,
                fileName: f.name,
                // API と同じ規則でキーを作る。
                r2Key: generateR2Key(fileId, f.name, body.expiration),
                uploadUrl: `https://r2.example.com/put-${i}`,
              };
            });
            return Response.json({ files });
          }
          if (init?.method === 'PUT') {
            uploadedBodies.set(url, init.body as Buffer);
            return new Response(null, { status: 200 });
          }
          if (url.includes('/api/documents')) {
            return Response.json({
              id: 'slugabcdef12',
              url: '/p/slugabcdef12',
              title: '図の一覧',
              createdAt: new Date().toISOString(),
            });
          }
          return new Response(null, { status: 404 });
        }),
      );
      vi.spyOn(console, 'log').mockImplementation(() => {});

      await runPublish(markdownFile, { expiration: 'never', copy: false });

      expect(process.exitCode).toBeUndefined();
      // 本文は署名の要求の先頭に置く。
      const uploaded = uploadedBodies.get('https://r2.example.com/put-0')!;
      expect(uploaded.toString('utf-8')).toContain(
        '/api/assets/permanent/uploads/',
      );
      expect(declaredMarkdownSize).toBe(uploaded.byteLength);
    });

    it('同一画像が複数箇所・表記ゆれで参照されている場合に重複排除して1回のみアップロードすること。', async () => {
      await writeConfigFile({ token: validToken }, tempConfigFile);

      const imgPath = path.join(tempDir, 'dup.png');
      await fs.writeFile(imgPath, Buffer.from('fake-dup-bytes'));
      await fs.writeFile(
        markdownFile,
        '# 重複テスト\n\n![参照1](./dup.png)\n\n<img src="dup.png" />\n\n![参照3](dup.png)',
      );

      const fetchCalls: Array<{
        url: string;
        method: string;
        body?: BodyInit | null;
      }> = [];

      vi.stubGlobal(
        'fetch',
        vi.fn().mockImplementation((url: string, init?: RequestInit) => {
          fetchCalls.push({
            url,
            method: init?.method || 'GET',
            body: init?.body,
          });

          if (url.includes('/api/upload/sign')) {
            return Promise.resolve({
              ok: true,
              json: async () => ({
                files: [
                  {
                    fileId: 'f-md',
                    r2Key: 'exp-7d/content.md',
                    uploadUrl: 'https://r2.example.com/put-md',
                  },
                  {
                    fileId: 'f-img-dup',
                    r2Key: 'exp-7d/dup.png',
                    uploadUrl: 'https://r2.example.com/put-dup',
                  },
                ],
              }),
            });
          }

          if (init?.method === 'PUT') {
            return Promise.resolve({ ok: true });
          }

          if (url.includes('/api/documents')) {
            return Promise.resolve({
              ok: true,
              json: async () => ({
                id: 'slugdup123',
                url: '/p/slugdup123',
                title: '重複テスト',
                createdAt: new Date().toISOString(),
              }),
            });
          }

          return Promise.resolve({ ok: false, status: 404 });
        }),
      );

      vi.spyOn(console, 'log').mockImplementation(() => {});
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      await runPublish(markdownFile, { copy: false });

      expect(process.exitCode).toBeUndefined();

      // 署名リクエストの確認: Markdown 1件 + 画像 1件 のみ (合計2件)
      const signCall = fetchCalls.find((c) =>
        c.url.includes('/api/upload/sign'),
      );
      expect(signCall).toBeDefined();
      const signBody = JSON.parse(String(signCall?.body || '{}'));
      expect(signBody.files).toHaveLength(2);
      expect(signBody.files[1].name).toBe('dup.png');

      // 画像PUTの回数確認: 1回のみ実行されたこと
      const imgPuts = fetchCalls.filter(
        (c) => c.url === 'https://r2.example.com/put-dup' && c.method === 'PUT',
      );
      expect(imgPuts).toHaveLength(1);

      // 本文置換の確認: Markdown 内の ./dup.png と dup.png の双方が置換されていること
      const mdPutCall = fetchCalls.find(
        (c) => c.url === 'https://r2.example.com/put-md',
      );
      expect(mdPutCall).toBeDefined();
      const uploadedMd = Buffer.from(
        (mdPutCall?.body as Buffer) || '',
      ).toString('utf-8');
      expect(uploadedMd).toContain('![参照1](/api/assets/exp-7d/dup.png)');
      expect(uploadedMd).toContain('![参照3](/api/assets/exp-7d/dup.png)');
      // 閲覧ページは生の HTML を描画しないため、<img> は置換せず、警告する。
      expect(uploadedMd).toContain('<img src="dup.png" />');
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining(
          '5 行目: <img src="dup.png" /> (HTMLの画像は表示されません)',
        ),
      );

      // コミット情報の確認: attachments が1件のみであること
      const commitCall = fetchCalls.find((c) =>
        c.url.includes('/api/documents'),
      );
      expect(commitCall).toBeDefined();
      const commitPayload = JSON.parse(String(commitCall?.body || '{}'));
      expect(commitPayload.attachments).toHaveLength(1);
      expect(commitPayload.attachments[0].r2Key).toBe('exp-7d/dup.png');
    });

    it('--passcode 指定時に visibility が未指定の場合は自動的に protected としてコミットすること。', async () => {
      await writeConfigFile({ token: validToken }, tempConfigFile);
      await fs.writeFile(markdownFile, '# 暗号化\n\nパスコード保護テキスト。');

      let committedPayload: Record<string, unknown> | undefined;
      vi.stubGlobal(
        'fetch',
        vi.fn().mockImplementation((url: string, init?: RequestInit) => {
          if (url.includes('/api/upload/sign')) {
            return Promise.resolve({
              ok: true,
              json: async () => ({
                files: [
                  {
                    fileId: 'f-md',
                    r2Key: 'exp-7d/content.md',
                    uploadUrl: 'https://r2.example.com/put-md',
                  },
                ],
              }),
            });
          }
          if (init?.method === 'PUT') {
            return Promise.resolve({ ok: true });
          }
          if (url.includes('/api/documents')) {
            committedPayload = JSON.parse(String(init?.body || '{}'));
            return Promise.resolve({
              ok: true,
              json: async () => ({
                id: 'slugpass1234',
                url: '/p/slugpass1234',
                title: '暗号化',
                createdAt: new Date().toISOString(),
              }),
            });
          }
          return Promise.resolve({ ok: false, status: 404 });
        }),
      );

      await runPublish(markdownFile, {
        passcode: 'secret123',
        copy: false,
      });

      expect(process.exitCode).toBeUndefined();
      expect(committedPayload).toBeDefined();
      expect(committedPayload?.visibility).toBe('protected');
      expect(committedPayload?.passcode).toBe('secret123');
    });

    describe('投稿先 (--folder, --tag)', () => {
      /** 署名、アップロード、フォルダの解決、コミットを受ける fetch のモックを作る。 */
      function mockPublishApi(options: { folderStatus?: number } = {}) {
        const state: {
          commitPayload?: Record<string, unknown>;
          urls: string[];
        } = { urls: [] };
        vi.stubGlobal(
          'fetch',
          vi.fn().mockImplementation((url: string, init?: RequestInit) => {
            state.urls.push(url);
            if (url.includes('/api/folders/')) {
              if (options.folderStatus && options.folderStatus !== 200) {
                return Promise.resolve({
                  ok: false,
                  status: options.folderStatus,
                });
              }
              return Promise.resolve({
                ok: true,
                status: 200,
                json: async () => ({
                  id: 'folder-id-1',
                  slug: 'team-notes',
                  requestedSlug: 'old-name',
                  isAlias: true,
                }),
              });
            }
            if (url.includes('/api/upload/sign')) {
              return Promise.resolve({
                ok: true,
                json: async () => ({
                  files: [
                    {
                      fileId: 'f-md',
                      r2Key: 'exp-7d/content.md',
                      uploadUrl: 'https://r2.example.com/put-md',
                    },
                  ],
                }),
              });
            }
            if (init?.method === 'PUT') {
              return Promise.resolve({ ok: true });
            }
            if (url.includes('/api/documents')) {
              state.commitPayload = JSON.parse(String(init?.body || '{}'));
              return Promise.resolve({
                ok: true,
                json: async () => ({
                  id: 'slugfolder12',
                  url: '/p/slugfolder12',
                  title: 'ノート',
                  createdAt: new Date().toISOString(),
                }),
              });
            }
            return Promise.resolve({ ok: false, status: 404 });
          }),
        );
        return state;
      }

      it('フォルダの slug を ID に解決し、タグとともにコミットへ載せること。', async () => {
        await writeConfigFile({ token: validToken }, tempConfigFile);
        await fs.writeFile(markdownFile, '# ノート\n\n本文。');
        const state = mockPublishApi();
        const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

        await runPublish(markdownFile, {
          folder: 'https://patto.example/f/Old-Name',
          tag: ['設計', '運用,メモ'],
          copy: false,
        });

        expect(process.exitCode).toBeUndefined();
        expect(state.urls).toContain(
          'http://localhost:8787/api/folders/old-name/resolve',
        );
        expect(state.commitPayload?.folderId).toBe('folder-id-1');
        expect(state.commitPayload?.tags).toEqual(['設計', '運用', 'メモ']);
        const output = logSpy.mock.calls
          .map((call) => call.join(' '))
          .join('\n');
        // 別名で指定しても、正規の slug を表示する。
        expect(output).toContain('フォルダ: team-notes');
        expect(output).toContain('タグ: 設計, 運用, メモ');
      });

      it('指定が無い場合は、folderId と tags をコミットに含めず、フォルダを解決しないこと。', async () => {
        await writeConfigFile({ token: validToken }, tempConfigFile);
        await fs.writeFile(markdownFile, '# ノート\n\n本文。');
        const state = mockPublishApi();
        vi.spyOn(console, 'log').mockImplementation(() => {});

        await runPublish(markdownFile, { copy: false });

        expect(process.exitCode).toBeUndefined();
        expect(state.commitPayload).toBeDefined();
        expect('folderId' in (state.commitPayload ?? {})).toBe(false);
        expect('tags' in (state.commitPayload ?? {})).toBe(false);
        expect(state.urls.some((url) => url.includes('/api/folders/'))).toBe(
          false,
        );
      });

      it('フォルダが存在しない場合は、署名もアップロードもせずエラー終了すること。', async () => {
        await writeConfigFile({ token: validToken }, tempConfigFile);
        await fs.writeFile(markdownFile, '# ノート\n\n本文。');
        const state = mockPublishApi({ folderStatus: 404 });
        const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(console, 'log').mockImplementation(() => {});

        await runPublish(markdownFile, {
          folder: 'missing-folder',
          copy: false,
        });

        expect(process.exitCode).toBe(1);
        expect(errSpy).toHaveBeenCalledWith(
          expect.stringContaining('フォルダが見つかりません: missing-folder'),
        );
        expect(state.urls.some((url) => url.includes('/api/upload/sign'))).toBe(
          false,
        );
        expect(state.commitPayload).toBeUndefined();
      });

      it('フォルダの解決に失敗した場合は、サーバーの文言を示し、署名もアップロードもしないこと。', async () => {
        await writeConfigFile({ token: validToken }, tempConfigFile);
        await fs.writeFile(markdownFile, '# ノート\n\n本文。');
        const state: { urls: string[] } = { urls: [] };
        vi.stubGlobal(
          'fetch',
          vi.fn().mockImplementation((url: string) => {
            state.urls.push(url);
            return Promise.resolve({
              ok: false,
              status: 429,
              json: async () => ({ error: { message: '回数の上限です。' } }),
            });
          }),
        );
        const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

        await runPublish(markdownFile, { folder: 'team-notes', copy: false });

        expect(process.exitCode).toBe(1);
        expect(errSpy).toHaveBeenCalledWith(
          expect.stringContaining('回数の上限です。'),
        );
        expect(state.urls.some((url) => url.includes('/api/upload/sign'))).toBe(
          false,
        );
      });

      it.each([
        ['接続に失敗', 'reject', 'フォルダの解決APIへの接続に失敗しました'],
        ['応答が JSON ではない', 'not-json', '応答を解釈できませんでした'],
        ['id の無い応答', 'no-id', '応答を解釈できませんでした'],
        ['id が空の応答', 'empty-id', '応答を解釈できませんでした'],
      ])(
        'フォルダの解決で%sした場合は、理由を示してエラー終了し、署名を要求しないこと。',
        async (_, mode, expectedMessage) => {
          await writeConfigFile({ token: validToken }, tempConfigFile);
          await fs.writeFile(markdownFile, '# ノート\n\n本文。');
          const urls: string[] = [];
          vi.stubGlobal(
            'fetch',
            vi.fn().mockImplementation((url: string) => {
              urls.push(url);
              if (mode === 'reject')
                return Promise.reject(new Error('offline'));
              return Promise.resolve({
                ok: true,
                status: 200,
                json: async () => {
                  if (mode === 'not-json') throw new Error('bad json');
                  return mode === 'empty-id'
                    ? {
                        id: '',
                        slug: 'team-notes',
                        requestedSlug: 'x',
                        isAlias: false,
                      }
                    : { slug: 'team-notes' };
                },
              });
            }),
          );
          const errSpy = vi
            .spyOn(console, 'error')
            .mockImplementation(() => {});

          await runPublish(markdownFile, {
            folder: 'team-notes',
            copy: false,
          });

          expect(process.exitCode).toBe(1);
          expect(errSpy).toHaveBeenCalledTimes(1);
          expect(errSpy).toHaveBeenCalledWith(
            expect.stringContaining(expectedMessage),
          );
          expect(urls.some((url) => url.includes('/api/upload/sign'))).toBe(
            false,
          );
        },
      );

      it('登録で投稿を断られた場合は、サーバーの文言を示してエラー終了すること。', async () => {
        await writeConfigFile({ token: validToken }, tempConfigFile);
        await fs.writeFile(markdownFile, '# ノート\n\n本文。');
        vi.stubGlobal(
          'fetch',
          vi.fn().mockImplementation((url: string, init?: RequestInit) => {
            if (url.includes('/api/folders/')) {
              return Promise.resolve({
                ok: true,
                status: 200,
                json: async () => ({
                  id: 'folder-id-1',
                  slug: 'team-notes',
                  requestedSlug: 'team-notes',
                  isAlias: false,
                }),
              });
            }
            if (url.includes('/api/upload/sign')) {
              return Promise.resolve({
                ok: true,
                json: async () => ({
                  files: [
                    {
                      fileId: 'f-md',
                      r2Key: 'exp-7d/content.md',
                      uploadUrl: 'https://r2.example.com/put-md',
                    },
                  ],
                }),
              });
            }
            if (init?.method === 'PUT') return Promise.resolve({ ok: true });
            return Promise.resolve({
              ok: false,
              status: 403,
              json: async () => ({
                error: { message: 'このフォルダは投稿を受け付けていません。' },
              }),
            });
          }),
        );
        vi.spyOn(console, 'log').mockImplementation(() => {});
        const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

        await runPublish(markdownFile, { folder: 'team-notes', copy: false });

        expect(process.exitCode).toBe(1);
        expect(errSpy).toHaveBeenCalledWith(
          'このフォルダは投稿を受け付けていません。',
        );
      });

      it('--passcode で保護した文書をフォルダへ投稿した場合も、一覧に出ない旨を案内すること。', async () => {
        await writeConfigFile({ token: validToken }, tempConfigFile);
        await fs.writeFile(markdownFile, '# ノート\n\n本文。');
        mockPublishApi();
        const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

        await runPublish(markdownFile, {
          folder: 'team-notes',
          passcode: 'secret123',
          copy: false,
        });

        const output = logSpy.mock.calls
          .map((call) => call.join(' '))
          .join('\n');
        expect(process.exitCode).toBeUndefined();
        expect(output).toContain('公開範囲が protected のため');
      });

      it('--folder を複数指定した場合は、通信せずエラー終了すること。', async () => {
        await writeConfigFile({ token: validToken }, tempConfigFile);
        await fs.writeFile(markdownFile, '# ノート\n\n本文。');
        const fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);
        const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

        await runPublish(markdownFile, {
          folder: ['a-folder', 'b-folder'],
          copy: false,
        });

        expect(process.exitCode).toBe(1);
        expect(errSpy).toHaveBeenCalledWith(
          expect.stringContaining('--folder'),
        );
        expect(fetchMock).not.toHaveBeenCalled();
      });

      it('公開範囲が unlisted の既定のままフォルダへ投稿した場合は、一覧に出ない旨を案内すること。', async () => {
        await writeConfigFile({ token: validToken }, tempConfigFile);
        await fs.writeFile(markdownFile, '# ノート\n\n本文。');
        mockPublishApi();
        const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

        await runPublish(markdownFile, { folder: 'team-notes', copy: false });
        const unlisted = logSpy.mock.calls
          .map((call) => call.join(' '))
          .join('\n');
        expect(unlisted).toContain('一覧に表示されません');

        logSpy.mockClear();
        mockPublishApi();
        await runPublish(markdownFile, {
          folder: 'team-notes',
          visibility: 'public',
          copy: false,
        });
        const published = logSpy.mock.calls
          .map((call) => call.join(' '))
          .join('\n');
        expect(published).not.toContain('一覧に表示されません');
      });

      it('パスコード付き(protected)でフォルダへ投稿した場合は、併用できない --visibility public を案内しないこと。', async () => {
        await writeConfigFile({ token: validToken }, tempConfigFile);
        await fs.writeFile(markdownFile, '# ノート\n\n本文。');
        mockPublishApi();
        const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

        await runPublish(markdownFile, {
          folder: 'team-notes',
          passcode: 'abcd1234',
          copy: false,
        });
        const output = logSpy.mock.calls
          .map((call) => call.join(' '))
          .join('\n');
        expect(output).toContain('一覧に表示されません');
        expect(output).toContain('パスコードを付けない場合は');
      });

      it('不正な --folder と --tag は、通信せずエラー終了すること。', async () => {
        await writeConfigFile({ token: validToken }, tempConfigFile);
        await fs.writeFile(markdownFile, '# ノート\n\n本文。');
        const fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);
        const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

        await runPublish(markdownFile, { folder: 'a b', copy: false });
        expect(process.exitCode).toBe(1);
        expect(errSpy).toHaveBeenLastCalledWith(
          expect.stringContaining('--folder'),
        );

        process.exitCode = undefined;
        await runPublish(markdownFile, { tag: '-古い', copy: false });
        expect(process.exitCode).toBe(1);
        expect(errSpy).toHaveBeenLastCalledWith(
          expect.stringContaining('--tag'),
        );
        expect(fetchMock).not.toHaveBeenCalled();
      });
    });

    it('--passcode と --visibility public が矛盾して指定された場合にエラー終了すること。', async () => {
      await writeConfigFile({ token: validToken }, tempConfigFile);
      await fs.writeFile(markdownFile, '# 矛盾\n\nテキスト。');

      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      await runPublish(markdownFile, {
        passcode: 'secret123',
        visibility: 'public',
      });

      expect(process.exitCode).toBe(1);
      expect(errSpy).toHaveBeenCalledWith(
        expect.stringContaining(
          "--passcode 指定時は公開範囲(--visibility)を 'protected' に設定する必要があります",
        ),
      );
    });

    it('--passcode の文字数が不足している場合や超過している場合にエラー終了すること。', async () => {
      await writeConfigFile({ token: validToken }, tempConfigFile);
      await fs.writeFile(markdownFile, '# 不足\n\nテキスト。');

      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      // 1. 7文字 (不足)
      await runPublish(markdownFile, {
        passcode: '1234567',
      });

      expect(process.exitCode).toBe(1);
      expect(errSpy).toHaveBeenCalledWith(
        expect.stringContaining(
          'パスコードは8文字以上32文字以下で指定してください。',
        ),
      );

      process.exitCode = undefined;

      // 2. 33文字 (超過)
      const overPasscode = 'p'.repeat(33);
      await runPublish(markdownFile, {
        passcode: overPasscode,
      });

      expect(process.exitCode).toBe(1);
      expect(errSpy).toHaveBeenCalledWith(
        expect.stringContaining(
          'パスコードは8文字以上32文字以下で指定してください。',
        ),
      );

      process.exitCode = undefined;

      // 3. 空文字
      await runPublish(markdownFile, {
        passcode: '   ',
      });

      expect(process.exitCode).toBe(1);
      expect(errSpy).toHaveBeenCalledWith(
        expect.stringContaining(
          'パスコードは8文字以上32文字以下で指定してください。',
        ),
      );
    });

    it('--visibility protected 指定時に --passcode が未指定の場合にエラー終了すること。', async () => {
      await writeConfigFile({ token: validToken }, tempConfigFile);
      await fs.writeFile(markdownFile, '# 未指定\n\nテキスト。');

      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      await runPublish(markdownFile, {
        visibility: 'protected',
      });

      expect(process.exitCode).toBe(1);
      expect(errSpy).toHaveBeenCalledWith(
        expect.stringContaining(
          "公開範囲(--visibility)に 'protected' を指定する場合は、--passcode で暗証番号",
        ),
      );
    });
    it('--title オプションが100文字を超えている場合にエラー終了すること。', async () => {
      await writeConfigFile({ token: validToken }, tempConfigFile);
      await fs.writeFile(markdownFile, '# 見出し\n\n本文。');

      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const over100Title = 'a'.repeat(101);
      await runPublish(markdownFile, {
        title: over100Title,
      });

      expect(process.exitCode).toBe(1);
      expect(errSpy).toHaveBeenCalledWith(
        expect.stringContaining('タイトルは100文字以内で指定してください。'),
      );
    });

    it('本文見出しが100文字を超えている場合に警告を出力して安全に100文字に切り詰めてコミットすること。', async () => {
      await writeConfigFile({ token: validToken }, tempConfigFile);

      const over100Heading = 'あ'.repeat(120);
      await fs.writeFile(markdownFile, `# ${over100Heading}\n\n本文。`);

      let committedPayload: Record<string, unknown> | undefined;
      vi.stubGlobal(
        'fetch',
        vi.fn().mockImplementation((url: string, init?: RequestInit) => {
          if (url.includes('/api/upload/sign')) {
            return Promise.resolve({
              ok: true,
              json: async () => ({
                files: [
                  {
                    fileId: 'f-md',
                    r2Key: 'exp-7d/content.md',
                    uploadUrl: 'https://r2.example.com/put-md',
                  },
                ],
              }),
            });
          }
          if (init?.method === 'PUT') {
            return Promise.resolve({ ok: true });
          }
          if (url.includes('/api/documents')) {
            committedPayload = JSON.parse(String(init?.body || '{}'));
            return Promise.resolve({
              ok: true,
              json: async () => ({
                id: 'slugtrunc123',
                url: '/p/slugtrunc123',
                title: String(committedPayload?.title || ''),
                createdAt: new Date().toISOString(),
              }),
            });
          }
          return Promise.resolve({ ok: false, status: 404 });
        }),
      );

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.spyOn(console, 'log').mockImplementation(() => {});

      await runPublish(markdownFile, { copy: false });

      expect(process.exitCode).toBeUndefined();
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining(
          '警告: 本文見出しから抽出したタイトルが100文字を超えているため切り詰めます。',
        ),
      );
      expect(committedPayload?.title).toBe('あ'.repeat(100));
    });
  });
});
