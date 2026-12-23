/**
 * MCP の `update_document` の失敗時の本文の保持と、パスコード、添付の上限、参照の検査。
 */

import assert from 'node:assert/strict';
import test, { beforeEach, describe } from 'node:test';
import {
  hashPat,
  MAX_ATTACHMENTS_PER_DOCUMENT,
  MAX_SINGLE_FILE_SIZE,
  MAX_TOTAL_FILE_SIZE,
} from '@patto-md/shared';
import { hashPasscode, verifyPasscode } from '../src/lib/auth/passcode.ts';
import { defaultCacheStore } from '../src/lib/http/rate-limit.ts';
import {
  TEST_VALID_PAT_ALL,
  USER_A_ID,
  createMockR2Bucket,
  createMockD1Database,
  createTestApp,
} from './helpers/mcp-mocks.ts';

// 公開と更新の回数の制限が、テスト間で持ち越されないようにする。
beforeEach(() => {
  defaultCacheStore.clear();
});

describe('MCP update_document の失敗時に公開中の本文を保つ', () => {
  const DOC_ID = 'slugKeepBody';
  const OLD_CONTENT_KEY = 'exp-7d/uploads/uuid-keep/content.md';
  const OLD_CONTENT = '# 公開中の本文';
  const IMAGE = {
    path: './images/new.png',
    base64Data: Buffer.from('New Image Bytes', 'utf-8').toString('base64'),
    mimeType: 'image/png',
  };

  /** パスコードの無い限定公開の文書を 1 件持つアプリを作る。 */
  async function setup() {
    const mockDb = createMockD1Database(
      [
        {
          id: 'token-keep',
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
          id: DOC_ID,
          title: '公開中',
          description: null,
          content_r2_key: OLD_CONTENT_KEY,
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
    const mockR2 = createMockR2Bucket();
    await mockR2.put(OLD_CONTENT_KEY, OLD_CONTENT);
    mockR2._putKeys.length = 0;
    const app = createTestApp(mockDb, mockR2);

    /** `update_document` を呼び、結果の本文とエラーの有無を返す。 */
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
            arguments: { id: DOC_ID, ...args },
          },
        }),
      });
      const json = (await res.json()) as {
        result: { content: Array<{ text: string }>; isError?: boolean };
      };
      return {
        isError: json.result.isError === true,
        text: json.result.content[0].text,
      };
    };

    const doc = () => mockDb._docStore.find((d) => d.id === DOC_ID)!;
    return { mockDb, mockR2, update, doc };
  }

  /** R2 と D1 が更新前の状態のままであることを検査する。 */
  async function assertUnchanged({
    mockDb,
    mockR2,
    doc,
  }: Awaited<ReturnType<typeof setup>>) {
    assert.deepEqual([...mockR2._store.keys()], [OLD_CONTENT_KEY]);
    assert.equal(
      await (await mockR2.get(OLD_CONTENT_KEY))!.text(),
      OLD_CONTENT,
    );
    assert.equal(doc().content_r2_key, OLD_CONTENT_KEY);
    assert.equal(doc().visibility, 'unlisted');
    assert.equal(mockDb._attachmentStore.length, 0);
  }

  test('パスコードの無い文書を protected にする更新は、画像と本文を保存せずに拒否。', async () => {
    const context = await setup();

    const result = await context.update({
      content: '# 保護する本文\n![新図](./images/new.png)',
      visibility: 'protected',
      images: [IMAGE],
    });

    assert.equal(result.isError, true, result.text);
    assert.match(result.text, /パスコードの指定が必須/);
    // 保存してから削除するのではなく、保存より前に拒否する。
    assert.deepEqual(context.mockR2._putKeys, []);
    await assertUnchanged(context);
  });

  test('本文の保存に失敗した場合は、公開中の本文を変えず、保存した画像を削除。', async () => {
    const context = await setup();
    context.mockR2._failures.put = (key) => key.endsWith('/content.md');

    const result = await context.update({
      content: '# 新しい本文\n![新図](./images/new.png)',
      images: [IMAGE],
    });

    assert.equal(result.isError, true, result.text);
    assert.match(result.text, /Markdown 本文の更新に失敗/);
    await assertUnchanged(context);
  });

  test('D1 の更新に失敗した場合は、公開中の本文を変えず、保存した本文と画像を削除。', async () => {
    const context = await setup();
    context.mockDb._state.batchError = new Error('D1 の障害');

    const result = await context.update({
      content: '# 新しい本文\n![新図](./images/new.png)',
      images: [IMAGE],
    });

    assert.equal(result.isError, true, result.text);
    assert.match(result.text, /ドキュメント情報の更新に失敗/);
    await assertUnchanged(context);
  });

  test('更新に成功した場合は、本文を同じ接頭辞の新しいキーへ保存して切り替え、旧キーを削除。', async () => {
    const { mockR2, update, doc } = await setup();

    const result = await update({ content: '# 新しい本文' });

    assert.equal(result.isError, false, result.text);
    const newKey = doc().content_r2_key;
    assert.notEqual(newKey, OLD_CONTENT_KEY);
    assert.match(newKey, /^exp-7d\/uploads\/[^/]+\/content\.md$/);
    assert.equal(await (await mockR2.get(newKey))!.text(), '# 新しい本文');
    assert.equal(await mockR2.get(OLD_CONTENT_KEY), null);
  });

  test('旧本文のキーを他の文書が参照している場合は、旧キーを削除しない。', async () => {
    const { mockDb, mockR2, update, doc } = await setup();
    mockDb._docStore.push({
      ...doc(),
      id: 'slugSharesKey',
      owner_user_id: '999999',
    });

    const result = await update({ content: '# 新しい本文' });

    assert.equal(result.isError, false, result.text);
    assert.notEqual(doc().content_r2_key, OLD_CONTENT_KEY);
    assert.equal(
      await (await mockR2.get(OLD_CONTENT_KEY))!.text(),
      OLD_CONTENT,
    );
  });

  test('旧本文の削除に失敗しても、切り替えた更新は成功を返す。', async () => {
    const { mockR2, update, doc } = await setup();
    mockR2._failures.delete = (key) => key === OLD_CONTENT_KEY;

    const result = await update({ content: '# 新しい本文' });

    assert.equal(result.isError, false, result.text);
    assert.match(result.text, /正常に更新しました/);
    const newKey = doc().content_r2_key;
    assert.notEqual(newKey, OLD_CONTENT_KEY);
    assert.equal(await (await mockR2.get(newKey))!.text(), '# 新しい本文');
  });

  test('読み取った後に別の操作が文書を確定した場合は、更新を中止し、保存した本文と画像を削除。', async () => {
    const { mockDb, mockR2, update, doc } = await setup();
    // 新しい本文が参照しない既存の添付。中止した更新は、この行も削除しない。
    mockDb._attachmentStore.push({
      id: 'att-existing',
      document_id: DOC_ID,
      file_name: 'old.png',
      file_size: 1,
      mime_type: 'image/png',
      r2_key: 'exp-7d/uploads/uuid-keep/old.png',
      created_at: new Date().toISOString(),
    });
    const renewedKey = 'permanent/uploads/uuid-renewed/content.md';
    // 有効期限の延長が、本文を別の接頭辞のキーへ移して確定した状態を再現する。
    mockDb._state.beforeBatch = () => {
      Object.assign(doc(), {
        content_r2_key: renewedKey,
        expires_at: null,
        updated_at: new Date(Date.now() + 1000).toISOString(),
      });
      mockR2._store.set(renewedKey, { body: OLD_CONTENT });
      mockR2._store.delete(OLD_CONTENT_KEY);
    };

    const result = await update({
      content: '# 新しい本文\n![新図](./images/new.png)',
      images: [IMAGE],
    });

    assert.equal(result.isError, true, result.text);
    assert.match(result.text, /競合/);
    assert.equal(doc().content_r2_key, renewedKey);
    assert.deepEqual([...mockR2._store.keys()], [renewedKey]);
    assert.deepEqual(
      mockDb._attachmentStore.map((attachment) => attachment.id),
      ['att-existing'],
    );
  });

  test('D1 が確定した後に例外を返した場合は、読み直して確定を確かめ、成功を返す。', async () => {
    const { mockDb, mockR2, update, doc } = await setup();
    mockDb._state.batchErrorAfterCommit = new Error('確定後の切断');

    const result = await update({ content: '# 新しい本文' });

    assert.equal(result.isError, false, result.text);
    const newKey = doc().content_r2_key;
    assert.notEqual(newKey, OLD_CONTENT_KEY);
    assert.equal(await (await mockR2.get(newKey))!.text(), '# 新しい本文');
  });

  test('D1 の例外の後に読み直しも失敗した場合は、保存した本文を削除せずにエラーを返す。', async () => {
    const { mockDb, mockR2, update, doc } = await setup();
    mockDb._state.batchErrorAfterCommit = new Error('確定後の切断');
    mockDb._state.beforeBatch = () => {
      mockDb._state.documentReadError = new Error('読み直しの失敗');
    };

    const result = await update({
      content: '# 新しい本文\n![新図](./images/new.png)',
      images: [IMAGE],
    });

    assert.equal(result.isError, true, result.text);
    const newKey = doc().content_r2_key;
    assert.notEqual(newKey, OLD_CONTENT_KEY);
    assert.match(await (await mockR2.get(newKey))!.text(), /^# 新しい本文\n/);
    // 確定したかが分からないため、旧本文も画像も削除しない。
    assert.equal(
      await (await mockR2.get(OLD_CONTENT_KEY))!.text(),
      OLD_CONTENT,
    );
    const [image] = mockDb._attachmentStore;
    assert.notEqual(await mockR2.get(image.r2_key), null);
  });

  test('D1 の例外の後に別の操作が確定していた場合は、その操作が参照する画像を削除しない。', async () => {
    const { mockDb, mockR2, update, doc } = await setup();
    const editedKey = 'exp-7d/uploads/uuid-edited/content.md';
    mockDb._state.batchErrorAfterCommit = new Error('確定後の切断');
    // この更新の確定の直後に、Web の編集が本文を差し替え、添付はそのまま引き継いだ状態を再現する。
    mockDb._state.afterBatch = () => {
      doc().content_r2_key = editedKey;
    };

    const result = await update({
      content: '# 新しい本文\n![新図](./images/new.png)',
      images: [IMAGE],
    });

    assert.equal(result.isError, true, result.text);
    const [image] = mockDb._attachmentStore;
    assert.notEqual(await mockR2.get(image.r2_key), null);
    // どの文書も参照しない新しい本文は削除する。
    const storedContentKeys = mockR2._putKeys.filter((key) =>
      key.endsWith('/content.md'),
    );
    assert.equal(storedContentKeys.length, 1);
    assert.equal(await mockR2.get(storedContentKeys[0]), null);
  });
});

describe('MCP update_document のパスコード、添付の上限と参照', () => {
  const DOC_ID = 'slugLimits01';
  const CONTENT_KEY = 'exp-7d/uploads/uuid-limits/content.md';
  const IMAGE = {
    path: './images/new.png',
    base64Data: Buffer.from('New Image Bytes', 'utf-8').toString('base64'),
    mimeType: 'image/png',
  };

  /** 文書を 1 件持つアプリを作る。 */
  async function setup(
    options: { visibility?: 'unlisted' | 'protected'; passcode?: string } = {},
  ) {
    const { visibility = 'unlisted', passcode } = options;
    const mockDb = createMockD1Database(
      [
        {
          id: 'token-limits',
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
          id: DOC_ID,
          title: '上限の検査',
          description: null,
          content_r2_key: CONTENT_KEY,
          status: 'published',
          expires_at: null,
          edit_token_hash: null,
          modify_token_hash: null,
          visibility,
          passcode_hash: passcode ? await hashPasscode(passcode) : null,
          owner_user_id: '123456',
          owner_provider: 'github',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      ],
    );
    const mockR2 = createMockR2Bucket();
    await mockR2.put(CONTENT_KEY, '# 本文');
    mockR2._putKeys.length = 0;
    const app = createTestApp(mockDb, mockR2);

    /** 既存の添付を登録し、本文から参照するための記法を返す。 */
    const addAttachments = (count: number, fileSize: number) => {
      const markdown: string[] = [];
      for (let index = 0; index < count; index++) {
        const key = `exp-7d/uploads/att-${index}/a.png`;
        mockDb._attachmentStore.push({
          id: `att-${index}`,
          document_id: DOC_ID,
          file_name: 'a.png',
          file_size: fileSize,
          mime_type: 'image/png',
          r2_key: key,
          created_at: new Date().toISOString(),
        });
        markdown.push(`![図](/api/assets/${key})`);
      }
      return markdown.join('\n');
    };

    /** `update_document` を呼び、結果の本文とエラーの有無を返す。 */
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
            arguments: { id: DOC_ID, ...args },
          },
        }),
      });
      const json = (await res.json()) as {
        result: { content: Array<{ text: string }>; isError?: boolean };
      };
      return {
        isError: json.result.isError === true,
        text: json.result.content[0].text,
      };
    };

    const doc = () => mockDb._docStore.find((d) => d.id === DOC_ID)!;
    return { mockDb, mockR2, addAttachments, update, doc };
  }

  test('visibility を省いて passcode だけを指定すると、保護文書のパスコードを変える。', async () => {
    const { update, doc } = await setup({
      visibility: 'protected',
      passcode: 'old-pass-1',
    });

    const result = await update({ content: '# 更新', passcode: 'new-pass-2' });

    assert.equal(result.isError, false, result.text);
    assert.equal(doc().visibility, 'protected');
    assert.equal(
      await verifyPasscode('new-pass-2', doc().passcode_hash!),
      true,
    );
    assert.equal(
      await verifyPasscode('old-pass-1', doc().passcode_hash!),
      false,
    );
  });

  test('保護でない文書に passcode だけを指定しても、パスコードを設定しない。', async () => {
    const { update, doc } = await setup();

    const result = await update({ content: '# 更新', passcode: 'new-pass-2' });

    assert.equal(result.isError, false, result.text);
    assert.equal(doc().visibility, 'unlisted');
    assert.equal(doc().passcode_hash, null);
  });

  test('更新後の添付が件数の上限を超える場合は、画像を保存せずに拒否。', async () => {
    const { mockDb, mockR2, addAttachments, update } = await setup();
    const kept = addAttachments(MAX_ATTACHMENTS_PER_DOCUMENT, 1);

    const result = await update({
      content: `${kept}\n![新図](./images/new.png)`,
      images: [IMAGE],
    });

    assert.equal(result.isError, true, result.text);
    assert.match(result.text, new RegExp(`${MAX_ATTACHMENTS_PER_DOCUMENT} 件`));
    assert.deepEqual([...mockR2._store.keys()], [CONTENT_KEY]);
    assert.equal(mockDb._attachmentStore.length, MAX_ATTACHMENTS_PER_DOCUMENT);
  });

  test('更新後の添付が合計サイズの上限を超える場合は、画像を保存せずに拒否。', async () => {
    const { mockDb, mockR2, addAttachments, update } = await setup();
    const count = MAX_TOTAL_FILE_SIZE / MAX_SINGLE_FILE_SIZE;
    const kept = addAttachments(count, MAX_SINGLE_FILE_SIZE);

    const result = await update({
      content: `${kept}\n![新図](./images/new.png)`,
      images: [IMAGE],
    });

    assert.equal(result.isError, true, result.text);
    assert.match(result.text, /合計サイズ/);
    assert.deepEqual([...mockR2._store.keys()], [CONTENT_KEY]);
    assert.equal(mockDb._attachmentStore.length, count);
  });

  test('エンコードした URL で参照する添付の行は、更新で削除しない。', async () => {
    const { mockDb, update } = await setup();
    const key = 'exp-7d/uploads/uuid-encoded/図 1.png';
    mockDb._attachmentStore.push({
      id: 'att-encoded',
      document_id: DOC_ID,
      file_name: '図 1.png',
      file_size: 1,
      mime_type: 'image/png',
      r2_key: key,
      created_at: new Date().toISOString(),
    });

    const result = await update({
      content: `![図](/api/assets/${encodeURI(key)})`,
    });

    assert.equal(result.isError, false, result.text);
    assert.deepEqual(
      mockDb._attachmentStore.map((attachment) => attachment.id),
      ['att-encoded'],
    );
  });

  test('本文が参照しなくなる添付は数えず、上限ちょうどまで追加できる。', async () => {
    const { addAttachments, update, mockDb } = await setup();
    addAttachments(MAX_ATTACHMENTS_PER_DOCUMENT, 1);

    const result = await update({
      content: '![新図](./images/new.png)',
      images: [IMAGE],
    });

    assert.equal(result.isError, false, result.text);
    assert.equal(mockDb._attachmentStore.length, 1);
  });
});
