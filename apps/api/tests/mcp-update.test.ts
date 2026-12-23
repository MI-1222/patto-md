/**
 * MCP の `update_document` の更新と、OGP 画像の検査。
 */

import assert from 'node:assert/strict';
import test, { beforeEach, describe } from 'node:test';
import { hashPat } from '@patto-md/shared';
import { Hono } from 'hono';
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

describe('MCP update_document ツール', () => {
  let app: Hono<AppEnv>;
  let mockDb: ReturnType<typeof createMockD1Database>;
  let mockR2: ReturnType<typeof createMockR2Bucket>;

  const TARGET_DOC_ID = 'slugUpdate01';

  test('セットアップ。', async () => {
    const tokenAllHash = await hashPat(TEST_VALID_PAT_ALL);
    const tokenUserBHash = await hashPat(TEST_VALID_PAT_USER_B);

    mockDb = createMockD1Database(
      [
        {
          id: 'token-a',
          user_id: USER_A_ID,
          name: 'User A',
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
          name: 'User B',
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
          id: TARGET_DOC_ID,
          title: '更新前タイトル',
          description: '更新前概要',
          content_r2_key: 'exp-7d/uploads/uuid-up/content.md',
          status: 'published',
          expires_at: null,
          edit_token_hash: null,
          modify_token_hash: null,
          visibility: 'unlisted',
          passcode_hash: null,
          owner_user_id: '123456',
          owner_provider: 'github',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      ],
    );

    mockR2 = createMockR2Bucket();
    await mockR2.put('exp-7d/uploads/uuid-up/content.md', '# 旧本文');

    app = createTestApp(mockDb, mockR2);
  });

  test('所有者本人が本文とタイトルを正常に更新できること。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 30,
        method: 'tools/call',
        params: {
          name: 'update_document',
          arguments: {
            id: TARGET_DOC_ID,
            title: '更新後タイトル',
            content: '# 更新後本文\n新しくなりました。',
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
      json.result.content[0].text.includes('正常に更新しました'),
      true,
    );

    // D1 タイトルが更新されていること。
    const doc = mockDb._docStore.find((d) => d.id === TARGET_DOC_ID);
    assert.strictEqual(doc?.title, '更新後タイトル');

    // D1 が指す R2 の本文が書き換わっていること。
    const r2Text = await (await mockR2.get(doc!.content_r2_key))!.text();
    assert.strictEqual(r2Text, '# 更新後本文\n新しくなりました。');
  });

  test('本文更新により参照されなくなった古い添付ファイルレコードが削除され、継続参照されるレコードは保持されること。', async () => {
    // 既存の添付レコードを2件登録 (1件は継続参照、1件は本文から削除)
    mockDb._attachmentStore.push(
      {
        id: 'att-kept',
        document_id: TARGET_DOC_ID,
        file_name: 'kept.png',
        file_size: 1024,
        mime_type: 'image/png',
        r2_key: 'exp-7d/uploads/uuid-up/kept.png',
        created_at: new Date().toISOString(),
      },
      {
        id: 'att-removed',
        document_id: TARGET_DOC_ID,
        file_name: 'removed.png',
        file_size: 2048,
        mime_type: 'image/png',
        r2_key: 'exp-7d/uploads/uuid-up/removed.png',
        created_at: new Date().toISOString(),
      },
    );

    // kept.png のみを含み、removed.png を含まない本文で更新
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 301,
        method: 'tools/call',
        params: {
          name: 'update_document',
          arguments: {
            id: TARGET_DOC_ID,
            content:
              '# 更新ドキュメント\n\n![継続画像](/api/assets/exp-7d/uploads/uuid-up/kept.png)',
          },
        },
      }),
    });

    assert.strictEqual(res.status, 200);

    // 添付ファイルテーブルの検証
    const remainingAttIds = mockDb._attachmentStore
      .filter((a) => a.document_id === TARGET_DOC_ID)
      .map((a) => a.id);

    assert.strictEqual(remainingAttIds.includes('att-kept'), true);
    assert.strictEqual(remainingAttIds.includes('att-removed'), false);
  });

  test('有効期限を過ぎた文書と、有効期限の日時が不正な文書は、所有者でも更新できないこと。', async () => {
    const cases = [
      {
        id: 'slugUpdExp01',
        expiresAt: new Date(Date.now() - 1000).toISOString(),
      },
      { id: 'slugUpdExp02', expiresAt: 'invalid-date' },
    ];
    for (const { id, expiresAt } of cases) {
      mockDb._docStore.push({
        id,
        title: '期限切れの文書',
        description: null,
        content_r2_key: `exp-7d/uploads/uuid-${id}/content.md`,
        status: 'published',
        expires_at: expiresAt,
        edit_token_hash: null,
        modify_token_hash: null,
        visibility: 'unlisted',
        passcode_hash: null,
        owner_user_id: '123456',
        owner_provider: 'github',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
      await mockR2.put(`exp-7d/uploads/uuid-${id}/content.md`, '# 旧本文');

      const res = await app.request('/api/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 32,
          method: 'tools/call',
          params: {
            name: 'update_document',
            arguments: { id, title: '更新後タイトル', content: '# 更新後本文' },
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
      assert.strictEqual(json.result.isError, true, `${id} を更新できた。`);
      assert.match(json.result.content[0].text, /有効期限切れ/);
      assert.strictEqual(
        mockDb._docStore.find((d) => d.id === id)?.title,
        '期限切れの文書',
      );
    }
  });

  test('他人の PAT で更新しようとした場合に IDOR 防御により拒絶されること。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_USER_B}`, // User B は所有者ではない
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 31,
        method: 'tools/call',
        params: {
          name: 'update_document',
          arguments: {
            id: TARGET_DOC_ID,
            content: '# 不正改ざん本文',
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
      json.result.content[0].text.includes('所有者が一致しません'),
      true,
    );
  });

  test('`visibility: protected` への変更時にパスコードが未指定の場合はエラーになること。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 32,
        method: 'tools/call',
        params: {
          name: 'update_document',
          arguments: {
            id: TARGET_DOC_ID,
            content: '# 更新本文',
            visibility: 'protected',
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
      json.result.content[0].text.includes('パスコード'),
      true,
    );
  });

  test('`update_document` で新規画像を追加し、順次保存と Markdown 内パス置換が正常に行われること。', async () => {
    const newImageBase64 = Buffer.from('New Image Bytes', 'utf-8').toString(
      'base64',
    );

    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 33,
        method: 'tools/call',
        params: {
          name: 'update_document',
          arguments: {
            id: TARGET_DOC_ID,
            content: '# 更新本文\n![新図](./images/diagram.png)',
            images: [
              {
                path: './images/diagram.png',
                base64Data: newImageBase64,
                mimeType: 'image/png',
              },
            ],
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

    // 新規画像が D1 attachments に登録されていること
    const newAtt = mockDb._attachmentStore.find(
      (a) => a.file_name === 'diagram.png',
    );
    assert.notStrictEqual(newAtt, undefined);
    assert.strictEqual(newAtt?.mime_type, 'image/png');

    // R2 に新規画像が保存されていること
    const imgObj = await mockR2.get(newAtt!.r2_key);
    assert.notStrictEqual(imgObj, null);

    // D1 が指す R2 の本文内の画像パスが置換されていること
    const doc = mockDb._docStore.find((d) => d.id === TARGET_DOC_ID);
    const r2Text = await (await mockR2.get(doc!.content_r2_key))!.text();
    assert.strictEqual(r2Text.includes(`/api/assets/${newAtt!.r2_key}`), true);
  });
});

describe('MCP update_document ツールと OGP 画像', () => {
  const OGP_KEY = 'exp-7d/uploads/uuid-ogp/og.png';
  const CONTENT_KEY = 'exp-7d/uploads/uuid-ogp-doc/content.md';

  /** OGP 画像を持つ文書と、実体を載せた MCP のアプリを作る。 */
  async function setup() {
    const mockDb = createMockD1Database(
      [
        {
          id: 'token-a',
          user_id: USER_A_ID,
          name: 'User A',
          token_hash: await hashPat(TEST_VALID_PAT_ALL),
          token_last4: '2345',
          scopes: '["documents:read","documents:write"]',
          expires_at: null,
          last_used_at: null,
          created_at: new Date().toISOString(),
        },
      ],
      [
        {
          id: 'slugOgp00001',
          title: '更新前タイトル',
          description: '更新前概要',
          content_r2_key: CONTENT_KEY,
          status: 'published',
          expires_at: null,
          edit_token_hash: null,
          modify_token_hash: null,
          visibility: 'unlisted',
          passcode_hash: null,
          owner_user_id: '123456',
          owner_provider: 'github',
          ogp_image_key: OGP_KEY,
          ogp_image_size: 4321,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      ],
    );
    const mockR2 = createMockR2Bucket();
    await mockR2.put(CONTENT_KEY, '# 旧本文');
    await mockR2.put(OGP_KEY, 'PNG');
    const app = createTestApp(mockDb, mockR2);

    const update = async (args: Record<string, unknown>) => {
      const res = await app.request('/api/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'update_document',
            arguments: { id: 'slugOgp00001', ...args },
          },
        }),
      });
      const json = (await res.json()) as {
        result: { isError?: boolean; content: Array<{ text: string }> };
      };
      assert.notEqual(json.result.isError, true, json.result.content[0].text);
    };
    const ogpColumns = () => {
      const doc = mockDb._docStore.find((d) => d.id === 'slugOgp00001');
      return { key: doc?.ogp_image_key, size: doc?.ogp_image_size };
    };
    return { update, ogpColumns, mockR2, mockDb, app };
  }

  for (const [name, args] of [
    ['題名を変える', { title: '別の題名' }],
    ['説明を変える', { description: '別の概要' }],
    ['説明を空にする', { description: '' }],
    [
      'パスコード保護に切り替える',
      { visibility: 'protected', passcode: 'abcd1234' },
    ],
  ] as const) {
    test(`${name}更新は、OGP 画像を外して実体を削除。`, async () => {
      const { update, ogpColumns, mockR2 } = await setup();

      await update({ content: '# 新本文', ...args });

      assert.deepEqual(ogpColumns(), { key: null, size: 0 });
      assert.equal(mockR2._store.has(OGP_KEY), false);
    });
  }

  test('更新が競合して中止された場合は、OGP 画像の列も実体も変えない。', async () => {
    const { app, mockDb, mockR2, ogpColumns } = await setup();
    mockDb._state.beforeBatch = () => {
      const doc = mockDb._docStore.find((d) => d.id === 'slugOgp00001');
      if (doc) {
        doc.updated_at = '2030-01-01T00:00:00.000Z';
      }
    };

    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'update_document',
          arguments: { id: 'slugOgp00001', title: '別の題名', content: '# 新' },
        },
      }),
    });
    const json = (await res.json()) as { result: { isError?: boolean } };

    assert.equal(json.result.isError, true);
    assert.deepEqual(ogpColumns(), { key: OGP_KEY, size: 4321 });
    assert.equal(mockR2._store.has(OGP_KEY), true);
  });

  for (const [name, args] of [
    ['本文だけ', {}],
    [
      '同じ題名と同じ説明を指定',
      { title: '更新前タイトル', description: '更新前概要' },
    ],
    ['公開範囲を公開に変える', { visibility: 'public' }],
  ] as const) {
    test(`${name}の更新は、OGP 画像を保つ。`, async () => {
      const { update, ogpColumns, mockR2 } = await setup();

      await update({ content: '# 新本文', ...args });

      assert.deepEqual(ogpColumns(), { key: OGP_KEY, size: 4321 });
      assert.equal(mockR2._store.has(OGP_KEY), true);
    });
  }
});
