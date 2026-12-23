/**
 * MCP の `publish_document` の検査。
 */

import assert from 'node:assert/strict';
import test, { beforeEach, describe } from 'node:test';
import { hashPat } from '@patto-md/shared';
import { Hono } from 'hono';
import { defaultCacheStore } from '../src/lib/http/rate-limit.ts';
import type { AppEnv } from '../src/types.ts';
import {
  TEST_VALID_PAT_ALL,
  TEST_VALID_PAT_READ_ONLY,
  USER_A_ID,
  createMockR2Bucket,
  createMockD1Database,
  createTestApp,
} from './helpers/mcp-mocks.ts';

// 公開と更新の回数の制限が、テスト間で持ち越されないようにする。
beforeEach(() => {
  defaultCacheStore.clear();
});

describe('MCP publish_document ツール', () => {
  let app: Hono<AppEnv>;
  let mockDb: ReturnType<typeof createMockD1Database>;
  let mockR2: ReturnType<typeof createMockR2Bucket>;

  test('セットアップ。', async () => {
    const tokenAllHash = await hashPat(TEST_VALID_PAT_ALL);
    const tokenReadOnlyHash = await hashPat(TEST_VALID_PAT_READ_ONLY);

    mockDb = createMockD1Database([
      {
        id: 'token-write',
        user_id: USER_A_ID,
        name: 'Claude Desktop',
        token_hash: tokenAllHash,
        token_last4: '2345',
        scopes: '["documents:read","documents:write"]',
        expires_at: null,
        last_used_at: null,
        created_at: new Date().toISOString(),
      },
      {
        id: 'token-read-only',
        user_id: USER_A_ID,
        name: 'Reader',
        token_hash: tokenReadOnlyHash,
        token_last4: '2345',
        scopes: '["documents:read"]',
        expires_at: null,
        last_used_at: null,
        created_at: new Date().toISOString(),
      },
    ]);
    mockR2 = createMockR2Bucket();
    app = createTestApp(mockDb, mockR2);
  });

  test('テキストのみの Markdown を正常に公開できること。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 10,
        method: 'tools/call',
        params: {
          name: 'publish_document',
          arguments: {
            title: 'MCP テストドキュメント',
            content: '# MCP タイトル\nこれはテスト本文です。',
            description: 'MCP 要約です。',
            expiration: '7days',
            visibility: 'unlisted',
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
    const replyText = json.result.content[0].text;
    assert.strictEqual(
      replyText.includes('ドキュメントを正常に公開しました。'),
      true,
    );
    assert.strictEqual(replyText.includes('MCP テストドキュメント'), true);
    assert.strictEqual(
      replyText.includes('https://test.patto-md.com/p/'),
      true,
    );

    // D1 レコードの確認。
    assert.strictEqual(mockDb._docStore.length, 1);
    const createdDoc = mockDb._docStore[0];
    assert.strictEqual(createdDoc.title, 'MCP テストドキュメント');
    assert.strictEqual(createdDoc.owner_user_id, '123456');
    assert.strictEqual(createdDoc.owner_provider, 'github');
    assert.strictEqual(createdDoc.visibility, 'unlisted');

    // R2 本文の確認。
    const r2Content = await mockR2.get(createdDoc.content_r2_key);
    assert.notStrictEqual(r2Content, null);
    const r2Text = await r2Content!.text();
    assert.strictEqual(r2Text, '# MCP タイトル\nこれはテスト本文です。');
  });

  test('添付画像付きの Markdown を公開し、本文内パスが置換されること。', async () => {
    const sampleImageBase64 =
      Buffer.from('FakeImageDataPNG').toString('base64');

    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 11,
        method: 'tools/call',
        params: {
          name: 'publish_document',
          arguments: {
            title: '画像付きドキュメント',
            content: '# 構成図\n![構成](./images/arch.png)\n完了。',
            images: [
              {
                path: './images/arch.png',
                base64Data: sampleImageBase64,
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

    // 添付ファイルが保存されていること。
    assert.strictEqual(mockDb._attachmentStore.length, 1);
    const attachment = mockDb._attachmentStore[0];
    assert.strictEqual(attachment.file_name, 'arch.png');
    assert.strictEqual(attachment.mime_type, 'image/png');

    // R2 に画像が保存されていること。
    const imgObj = await mockR2.get(attachment.r2_key);
    assert.notStrictEqual(imgObj, null);

    // 本文内の画像パスが /api/assets/ に置換されていること。
    const doc = mockDb._docStore[mockDb._docStore.length - 1];
    const r2Text = await (await mockR2.get(doc.content_r2_key))!.text();
    assert.strictEqual(
      r2Text.includes(`/api/assets/${attachment.r2_key}`),
      true,
    );
    // 画像と本文が突き合うため、警告を添えない。
    assert.strictEqual(json.result.content[0]!.text.includes('警告'), false);
  });

  test('本文から参照されない画像と、渡されていない画像を、応答の警告で知らせる。', async () => {
    const sampleImageBase64 =
      Buffer.from('FakeImageDataPNG').toString('base64');

    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 12,
        method: 'tools/call',
        params: {
          name: 'publish_document',
          arguments: {
            title: '画像の食い違い',
            content:
              '# 図\n\n![構成](images/arch.png)\n\n[元画像](other.png)\n',
            images: [
              {
                path: 'other.png',
                base64Data: sampleImageBase64,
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
    const text = json.result.content[0]!.text;
    assert.match(
      text,
      /本文の画像の記法 \(!\[説明\]\(パス\)\) から参照されていません。.*HTML の <img> は置換しない.*: other\.png/,
    );
    assert.match(text, /images で渡されていません。.*: images\/arch\.png/);

    // 画像でないリンクのリンク先は置換しない。
    const doc = mockDb._docStore[mockDb._docStore.length - 1];
    const r2Text = await (await mockR2.get(doc.content_r2_key))!.text();
    assert.strictEqual(
      r2Text,
      '# 図\n\n![構成](images/arch.png)\n\n[元画像](other.png)\n',
    );
  });

  test('`documents:write` スコープを持たないトークンではエラーになること。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_READ_ONLY}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 12,
        method: 'tools/call',
        params: {
          name: 'publish_document',
          arguments: {
            title: 'スコープ不足テスト',
            content: '本文',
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
      json.result.content[0].text.includes('documents:write'),
      true,
    );
  });

  test('`visibility: protected` 指定時にパスコードが未指定の場合はエラーになること。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 13,
        method: 'tools/call',
        params: {
          name: 'publish_document',
          arguments: {
            title: 'パスコード未指定保護テスト',
            content: '保護本文',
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
});
