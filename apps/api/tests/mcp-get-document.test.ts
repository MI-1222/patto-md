/**
 * MCP の `get_document` の検査。
 */

import assert from 'node:assert/strict';
import test, { beforeEach, describe } from 'node:test';
import { hashPat } from '@patto-md/shared';
import { Hono } from 'hono';
import { hashPasscode } from '../src/lib/auth/passcode.ts';
import { defaultCacheStore } from '../src/lib/http/rate-limit.ts';
import type { AppEnv } from '../src/types.ts';
import {
  TEST_VALID_PAT_ALL,
  TEST_VALID_PAT_USER_B,
  USER_A_ID,
  USER_B_ID,
  createMockR2Bucket,
  createMockD1Database,
  createTestApp,
} from './helpers/mcp-mocks.ts';

// 公開と更新の回数の制限が、テスト間で持ち越されないようにする。
beforeEach(() => {
  defaultCacheStore.clear();
});

describe('MCP get_document ツール', () => {
  let app: Hono<AppEnv>;
  let mockDb: ReturnType<typeof createMockD1Database>;
  let mockR2: ReturnType<typeof createMockR2Bucket>;

  const DOC_PUBLIC_ID = 'slugPublic01';
  const DOC_PROTECTED_ID = 'slugProtect1';
  const DOC_SUSPENDED_ID = 'slugSuspend1';

  test('セットアップ。', async () => {
    const tokenAllHash = await hashPat(TEST_VALID_PAT_ALL);
    const tokenUserBHash = await hashPat(TEST_VALID_PAT_USER_B);
    const passcodeHash = await hashPasscode('secretPass123');

    mockDb = createMockD1Database(
      [
        {
          id: 'token-a',
          user_id: USER_A_ID,
          name: 'User A PAT',
          token_hash: tokenAllHash,
          token_last4: '2345',
          scopes: '["documents:read","documents:write"]',
          expires_at: null,
          last_used_at: null,
          created_at: new Date().toISOString(),
        },
        {
          id: 'token-b',
          user_id: USER_B_ID,
          name: 'User B PAT',
          token_hash: tokenUserBHash,
          token_last4: '6789',
          scopes: '["documents:read","documents:write"]',
          expires_at: null,
          last_used_at: null,
          created_at: new Date().toISOString(),
        },
      ],
      [
        {
          id: DOC_PUBLIC_ID,
          title: '公開ドキュメント',
          description: '公開要約',
          content_r2_key: 'exp-7d/uploads/uuid-pub/content.md',
          status: 'published',
          expires_at: null,
          edit_token_hash: null,
          modify_token_hash: null,
          visibility: 'public',
          passcode_hash: null,
          owner_user_id: '123456',
          owner_provider: 'github',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        {
          id: DOC_PROTECTED_ID,
          title: '保護ドキュメント',
          description: '保護要約',
          content_r2_key: 'exp-7d/uploads/uuid-prot/content.md',
          status: 'published',
          expires_at: null,
          edit_token_hash: null,
          modify_token_hash: null,
          visibility: 'protected',
          passcode_hash: passcodeHash,
          owner_user_id: '123456',
          owner_provider: 'github',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        {
          id: DOC_SUSPENDED_ID,
          title: '凍結ドキュメント',
          description: '凍結要約',
          content_r2_key: 'exp-7d/uploads/uuid-susp/content.md',
          status: 'suspended',
          expires_at: null,
          edit_token_hash: null,
          modify_token_hash: null,
          visibility: 'public',
          passcode_hash: null,
          owner_user_id: '123456',
          owner_provider: 'github',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      ],
    );

    mockR2 = createMockR2Bucket();
    await mockR2.put(
      'exp-7d/uploads/uuid-pub/content.md',
      '# 公開ドキュメント本文\n内容です。',
    );
    await mockR2.put(
      'exp-7d/uploads/uuid-prot/content.md',
      '# 保護ドキュメント機密本文\n秘密情報です。',
    );

    app = createTestApp(mockDb, mockR2);
  });

  test('公開ドキュメントを正常に取得できること。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 20,
        method: 'tools/call',
        params: {
          name: 'get_document',
          arguments: {
            id: DOC_PUBLIC_ID,
          },
        },
      }),
    });

    assert.strictEqual(res.status, 200);
    const json = (await res.json()) as {
      result: {
        content: Array<{ type: string; text: string }>;
        isError?: boolean;
      };
    };

    assert.strictEqual(json.result.isError, undefined);
    const text = json.result.content[0].text;
    assert.strictEqual(text.includes('# 公開ドキュメント'), true);
    assert.strictEqual(text.includes('公開ドキュメント本文'), true);
  });

  test('保護ドキュメントを所有者本人がパスコードなしで取得できること(バイパス)。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`, // User A は所有者
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 21,
        method: 'tools/call',
        params: {
          name: 'get_document',
          arguments: {
            id: DOC_PROTECTED_ID,
          },
        },
      }),
    });

    assert.strictEqual(res.status, 200);
    const json = (await res.json()) as {
      result: {
        content: Array<{ type: string; text: string }>;
        isError?: boolean;
      };
    };
    assert.strictEqual(json.result.isError, undefined);
    assert.strictEqual(
      json.result.content[0].text.includes('秘密情報です。'),
      true,
    );
  });

  test('第三者がパスコード未指定で保護ドキュメントを取得しようとした場合エラーになること。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_USER_B}`, // User B は第三者
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 22,
        method: 'tools/call',
        params: {
          name: 'get_document',
          arguments: {
            id: DOC_PROTECTED_ID,
          },
        },
      }),
    });

    assert.strictEqual(res.status, 200);
    const json = (await res.json()) as {
      result: {
        content: Array<{ type: string; text: string }>;
        isError?: boolean;
      };
    };
    assert.strictEqual(json.result.isError, true);
    assert.strictEqual(
      json.result.content[0].text.includes('パスコードで保護'),
      true,
    );
  });

  test('第三者が正しいパスコードを指定して保護ドキュメントを取得できること。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_USER_B}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 23,
        method: 'tools/call',
        params: {
          name: 'get_document',
          arguments: {
            id: DOC_PROTECTED_ID,
            passcode: 'secretPass123',
          },
        },
      }),
    });

    assert.strictEqual(res.status, 200);
    const json = (await res.json()) as {
      result: {
        content: Array<{ type: string; text: string }>;
        isError?: boolean;
      };
    };
    assert.strictEqual(json.result.isError, undefined);
    assert.strictEqual(
      json.result.content[0].text.includes('秘密情報です。'),
      true,
    );
  });

  describe('有効期限を過ぎた文書の猶予の期間', () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const DOC_GRACE_ID = 'slugGrace001';
    const DOC_PURGED_ID = 'slugPurged01';

    /** 指定の PAT で get_document を呼び、結果を返す。 */
    const callGetDocument = async (pat: string, id: string) => {
      const res = await app.request('/api/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${pat}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 50,
          method: 'tools/call',
          params: { name: 'get_document', arguments: { id } },
        }),
      });
      assert.strictEqual(res.status, 200);
      return (await res.json()) as {
        result: {
          content: Array<{ type: string; text: string }>;
          isError?: boolean;
        };
      };
    };

    test('セットアップ。', async () => {
      for (const [id, expiredDaysAgo] of [
        [DOC_GRACE_ID, 1],
        [DOC_PURGED_ID, 30],
      ] as const) {
        mockDb._docStore.push({
          id,
          title: '期限切れの文書',
          description: null,
          content_r2_key: `exp-7d/uploads/uuid-${id}/content.md`,
          status: 'published',
          expires_at: new Date(
            Date.now() - expiredDaysAgo * DAY_MS,
          ).toISOString(),
          edit_token_hash: null,
          modify_token_hash: null,
          visibility: 'public',
          passcode_hash: null,
          owner_user_id: '123456',
          owner_provider: 'github',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });
        await mockR2.put(
          `exp-7d/uploads/uuid-${id}/content.md`,
          '# 期限切れの本文',
        );
      }
    });

    test('猶予の期間内の文書は、所有者の PAT で取得でき、猶予の案内を含む。', async () => {
      const json = await callGetDocument(TEST_VALID_PAT_ALL, DOC_GRACE_ID);
      assert.notStrictEqual(json.result.isError, true);
      const text = json.result.content[0].text;
      assert.strictEqual(text.includes('期限切れの本文'), true);
      assert.strictEqual(text.includes('猶予期間'), true);
    });

    test('有効期限内の文書の応答は、猶予の案内を含まない。', async () => {
      const json = await callGetDocument(TEST_VALID_PAT_ALL, DOC_PUBLIC_ID);
      assert.notStrictEqual(json.result.isError, true);
      assert.strictEqual(
        json.result.content[0].text.includes('猶予期間'),
        false,
      );
    });

    test('フォルダのオーナーの PAT は、所属する猶予内の文書を取得でき、他人がオーナーのフォルダでは取得できない。', async () => {
      mockDb._folderStore.push(
        {
          id: 'folder-grace',
          slug: 'slug-folder-grace',
          title: 'フォルダ folder-grace',
          visibility: 'public',
          passcode_hash: null,
          owner_user_id: '999999',
          owner_provider: 'github',
        },
        {
          id: 'folder-grace-other',
          slug: 'slug-folder-grace-other',
          title: 'フォルダ folder-grace-other',
          visibility: 'public',
          passcode_hash: null,
          owner_user_id: '777777',
          owner_provider: 'github',
        },
      );
      const docInFolder = mockDb._docStore.find((d) => d.id === DOC_GRACE_ID);
      assert.ok(docInFolder);
      try {
        docInFolder.folder_id = 'folder-grace';
        const owned = await callGetDocument(
          TEST_VALID_PAT_USER_B,
          DOC_GRACE_ID,
        );
        assert.notStrictEqual(owned.result.isError, true);
        assert.strictEqual(
          owned.result.content[0].text.includes('猶予期間'),
          true,
        );

        docInFolder.folder_id = 'folder-grace-other';
        const foreign = await callGetDocument(
          TEST_VALID_PAT_USER_B,
          DOC_GRACE_ID,
        );
        assert.strictEqual(foreign.result.isError, true);
      } finally {
        docInFolder.folder_id = null;
      }
    });

    test('猶予の期間内の文書は、所有者でない PAT では有効期限切れの扱い。', async () => {
      const json = await callGetDocument(TEST_VALID_PAT_USER_B, DOC_GRACE_ID);
      assert.strictEqual(json.result.isError, true);
      assert.strictEqual(
        json.result.content[0].text.includes('有効期限切れ'),
        true,
      );
    });

    test('猶予の期間も過ぎた文書は、所有者の PAT でも有効期限切れの扱い。', async () => {
      const json = await callGetDocument(TEST_VALID_PAT_ALL, DOC_PURGED_ID);
      assert.strictEqual(json.result.isError, true);
      assert.strictEqual(
        json.result.content[0].text.includes('有効期限切れ'),
        true,
      );
    });
  });

  describe('パスコード保護のフォルダの文書', () => {
    const DOC_IN_FOLDER_ID = 'slugInFldr01';
    const DOC_IN_PUBLIC_FOLDER_ID = 'slugInPubF01';
    const DOC_IN_B_FOLDER_ID = 'slugInBFldr1';

    /** 指定の利用者の PAT で get_document を呼ぶ。 */
    const callGetDocument = async (
      pat: string,
      args: Record<string, unknown>,
    ) => {
      const res = await app.request('/api/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${pat}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 40,
          method: 'tools/call',
          params: { name: 'get_document', arguments: args },
        }),
      });
      assert.strictEqual(res.status, 200);
      return (await res.json()) as {
        result: {
          content: Array<{ type: string; text: string }>;
          isError?: boolean;
        };
      };
    };

    test('セットアップ。', async () => {
      const folderPasscodeHash = await hashPasscode('folderPass123');
      mockDb._folderStore.push(
        {
          id: 'folder-protected',
          slug: 'slug-folder-protected',
          title: 'フォルダ folder-protected',
          visibility: 'protected',
          effective_visibility: 'protected',
          access_root_id: 'folder-protected',
          passcode_hash: folderPasscodeHash,
          owner_user_id: '555555',
          owner_provider: 'github',
        },
        {
          id: 'folder-owned-by-b',
          slug: 'slug-folder-owned-by-b',
          title: 'フォルダ folder-owned-by-b',
          visibility: 'protected',
          effective_visibility: 'protected',
          access_root_id: 'folder-owned-by-b',
          passcode_hash: folderPasscodeHash,
          owner_user_id: '999999',
          owner_provider: 'github',
        },
        {
          id: 'folder-public',
          slug: 'slug-folder-public',
          title: 'フォルダ folder-public',
          visibility: 'public',
          effective_visibility: 'public',
          access_root_id: null,
          passcode_hash: null,
          owner_user_id: '555555',
          owner_provider: 'github',
        },
      );
      for (const [id, folderId, key] of [
        [
          DOC_IN_FOLDER_ID,
          'folder-protected',
          'exp-7d/uploads/uuid-fld/content.md',
        ],
        [
          DOC_IN_PUBLIC_FOLDER_ID,
          'folder-public',
          'exp-7d/uploads/uuid-pfld/content.md',
        ],
        [
          DOC_IN_B_FOLDER_ID,
          'folder-owned-by-b',
          'exp-7d/uploads/uuid-bfld/content.md',
        ],
      ] as const) {
        mockDb._docStore.push({
          id,
          title: 'フォルダの文書',
          description: null,
          content_r2_key: key,
          status: 'published',
          expires_at: null,
          edit_token_hash: null,
          modify_token_hash: null,
          visibility: 'public',
          passcode_hash: null,
          owner_user_id: '123456',
          owner_provider: 'github',
          folder_id: folderId,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });
        await mockR2.put(key, '# フォルダ内の本文\n内部情報です。');
      }
    });

    test('文書の所有者は、フォルダのパスコードなしで取得できること。', async () => {
      const json = await callGetDocument(TEST_VALID_PAT_ALL, {
        id: DOC_IN_FOLDER_ID,
      });
      assert.strictEqual(json.result.isError, undefined);
      assert.ok(json.result.content[0].text.includes('内部情報です。'));
    });

    test('第三者は、フォルダのパスコードが無いと取得できないこと。', async () => {
      const json = await callGetDocument(TEST_VALID_PAT_USER_B, {
        id: DOC_IN_FOLDER_ID,
      });
      assert.strictEqual(json.result.isError, true);
      assert.ok(json.result.content[0].text.includes('フォルダ'));
      assert.ok(!json.result.content[0].text.includes('内部情報です。'));
    });

    test('第三者は、誤ったパスコードでは取得できず、正しいフォルダのパスコードで取得できること。', async () => {
      const wrong = await callGetDocument(TEST_VALID_PAT_USER_B, {
        id: DOC_IN_FOLDER_ID,
        passcode: 'wrong-pass',
      });
      assert.strictEqual(wrong.result.isError, true);
      assert.ok(!wrong.result.content[0].text.includes('内部情報です。'));

      const right = await callGetDocument(TEST_VALID_PAT_USER_B, {
        id: DOC_IN_FOLDER_ID,
        passcode: 'folderPass123',
      });
      assert.strictEqual(right.result.isError, undefined);
      assert.ok(right.result.content[0].text.includes('内部情報です。'));
    });

    test('フォルダの所有者は、文書の所有者でなくても、パスコードなしで取得できること。', async () => {
      const json = await callGetDocument(TEST_VALID_PAT_USER_B, {
        id: DOC_IN_B_FOLDER_ID,
      });
      assert.strictEqual(json.result.isError, undefined);
      assert.ok(json.result.content[0].text.includes('内部情報です。'));
    });

    test('公開のフォルダの文書は、パスコードなしで取得できること。', async () => {
      const json = await callGetDocument(TEST_VALID_PAT_USER_B, {
        id: DOC_IN_PUBLIC_FOLDER_ID,
      });
      assert.strictEqual(json.result.isError, undefined);
    });
  });

  test('凍結ドキュメントの取得が拒絶されること。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 24,
        method: 'tools/call',
        params: {
          name: 'get_document',
          arguments: {
            id: DOC_SUSPENDED_ID,
          },
        },
      }),
    });

    assert.strictEqual(res.status, 200);
    const json = (await res.json()) as {
      result: {
        content: Array<{ type: string; text: string }>;
        isError?: boolean;
      };
    };
    assert.strictEqual(json.result.isError, true);
    assert.strictEqual(json.result.content[0].text.includes('凍結'), true);
  });
});
