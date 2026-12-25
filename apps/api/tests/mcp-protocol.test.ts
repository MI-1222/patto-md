/**
 * MCP エンドポイントの認証、HTTP レベルの検証、ハンドシェイク、ツール一覧の検査。
 */

import assert from 'node:assert/strict';
import test, { beforeEach, describe } from 'node:test';
import { hashPat } from '@patto-md/shared';
import { Hono } from 'hono';
import { defaultCacheStore } from '../src/lib/http/rate-limit.ts';
import type { AppEnv } from '../src/types.ts';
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

describe('MCP エンドポイント認証および HTTP レベル検証', () => {
  let app: Hono<AppEnv>;

  test('テスト用データベースとアプリの初期化。', async () => {
    const tokenAllHash = await hashPat(TEST_VALID_PAT_ALL);
    const mockDb = createMockD1Database([
      {
        id: 'token-1',
        user_id: USER_A_ID,
        name: 'Claude Desktop',
        token_hash: tokenAllHash,
        token_last4: '2345',
        scopes: '["documents:read","documents:write"]',
        expires_at: null,
        last_used_at: null,
        created_at: new Date().toISOString(),
      },
    ]);
    const mockR2 = createMockR2Bucket();
    app = createTestApp(mockDb, mockR2);
  });

  test('認証ヘッダーなしの `POST` で 401 Unauthorized を返却すること。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
      }),
    });

    assert.strictEqual(res.status, 401);
    const body = (await res.json()) as { error: { message: string } };
    assert.strictEqual(body.error.message.includes('認証トークン'), true);
  });

  test('無効なトークンでの `POST` で 401 Unauthorized を返却すること。', async () => {
    const res = await app.request('/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer pmd_pat_invalidinvalidinvalidinvalidinvalid12',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
      }),
    });

    assert.strictEqual(res.status, 401);
  });

  test('`GET` リクエストに対して 405 Method Not Allowed を返却すること。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
      },
    });

    assert.strictEqual(res.status, 405);
  });
});

describe('MCP プロトコル・ハンドシェイクおよびツール一覧検証', () => {
  let app: Hono<AppEnv>;

  test('セットアップと初期化。', async () => {
    const tokenAllHash = await hashPat(TEST_VALID_PAT_ALL);
    const mockDb = createMockD1Database([
      {
        id: 'token-1',
        user_id: USER_A_ID,
        name: 'Cursor IDE',
        token_hash: tokenAllHash,
        token_last4: '2345',
        scopes: '["documents:read","documents:write"]',
        expires_at: null,
        last_used_at: null,
        created_at: new Date().toISOString(),
      },
    ]);
    const mockR2 = createMockR2Bucket();
    app = createTestApp(mockDb, mockR2);
  });

  test('`initialize` リクエストで 200 とサーバーケイパビリティが返却されること。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'test-client', version: '1.0' },
        },
      }),
    });

    assert.strictEqual(res.status, 200);
    const json = (await res.json()) as {
      result: { serverInfo: { name: string }; protocolVersion: string };
    };
    assert.strictEqual(json.result.serverInfo.name, 'patto-md');
  });

  test('`initialize` の応答に、運用規律の指示が含まれること。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'test-client', version: '1.0' },
        },
      }),
    });

    const json = (await res.json()) as { result: { instructions?: string } };
    const instructions = json.result.instructions ?? '';
    assert.match(instructions, /原則として有効期限付き/);
    assert.match(instructions, /無期限の文書を update_document で更新する前に/);
    assert.match(instructions, /delete_document は元に戻せません/);
    assert.match(instructions, /原本は、patto-md ではなく、ローカルの Git/);
    assert.match(
      instructions,
      /猶予の期間\(7 日\)内に限り、所有者とフォルダの所有者が取得できます/,
    );
    assert.match(instructions, /削除は、期限に関係なく/);
    assert.match(
      instructions,
      /フォルダは、人間が必要と認めた場合に manage_folder で作成/,
    );
    assert.match(
      instructions,
      /manage_folder でできるのは、作成\(parentId で子フォルダも作れます\)と、名前と説明の変更だけ/,
    );
    assert.match(
      instructions,
      /作成と変更の前に、名前、説明、公開範囲\(public にすると、中の全体公開の文書が公開文書の一覧に載り/,
    );
    assert.match(instructions, /更新案の元にした取得の「更新日時」/);
    assert.match(instructions, /expectedUpdatedAt に指定/);
    assert.match(instructions, /手元の原稿から更新する場合/);
    assert.match(
      instructions,
      /指定しない更新は、取得の後の更新を検知せず、上書き/,
    );
    assert.match(
      instructions,
      /人間が内容を承認して無期限にした後に、元の文書を削除/,
    );
    assert.match(
      instructions,
      /画像を images で渡し直して公開してから、元を削除/,
    );
    assert.match(instructions, /無期限で公開し直します/);
    assert.match(
      instructions,
      /他の利用者のフォルダの ID は、その利用者から受け取ります/,
    );
    assert.match(instructions, /期限の延長は、MCP にはありません/);
  });

  test('`tools/list` の全ツールのアノテーションの返却に成功。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    });

    const json = (await res.json()) as {
      result: { tools: Array<{ name: string; annotations?: object }> };
    };
    const readOnly = { readOnlyHint: true };
    const destructive = { readOnlyHint: false, destructiveHint: true };
    assert.deepStrictEqual(
      Object.fromEntries(
        json.result.tools.map((tool) => [tool.name, tool.annotations]),
      ),
      {
        publish_document: { readOnlyHint: false, destructiveHint: false },
        update_document: destructive,
        get_document: readOnly,
        list_documents: readOnly,
        list_folders: readOnly,
        list_tags: readOnly,
        manage_folder: destructive,
        delete_document: destructive,
        remove_folder_tag: destructive,
        whoami: readOnly,
      },
    );
  });

  test('`tools/list` の説明に、運用規律が含まれること。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    });

    const json = (await res.json()) as {
      result: { tools: Array<{ name: string; description: string }> };
    };
    const descriptionOf = (name: string) =>
      json.result.tools.find((tool) => tool.name === name)?.description ?? '';
    assert.match(descriptionOf('publish_document'), /原則として有効期限付き/);
    assert.match(
      descriptionOf('publish_document'),
      /無期限\(never\)は、人間が/,
    );
    assert.match(
      descriptionOf('update_document'),
      /人間に確認するか、更新案を下書きとして提示/,
    );
    assert.match(
      descriptionOf('update_document'),
      /更新案の元にした取得の「更新日時」を expectedUpdatedAt に指定/,
    );
    assert.match(
      descriptionOf('update_document'),
      /拒否されたら、取得し直して他の更新を反映し/,
    );
    assert.match(descriptionOf('update_document'), /自分が所有する文書のみ/);
    assert.match(
      descriptionOf('update_document'),
      /同時編集中の文書は、本文を更新できず/,
    );
    assert.match(descriptionOf('manage_folder'), /公開範囲の既定が unlisted/);
    assert.match(
      descriptionOf('manage_folder'),
      /公開範囲の変更、パスコード保護、投稿の受け付け、URL\(slug\)と別名の変更、移動、削除はできません/,
    );
    assert.match(
      descriptionOf('manage_folder'),
      /名前、説明、公開範囲\(public にすると、中の全体公開の文書が公開文書の一覧に載り、MCP からは戻せません\)を人間に確認/,
    );
    assert.match(descriptionOf('delete_document'), /元に戻せません/);
    assert.match(descriptionOf('delete_document'), /confirm に true/);
  });

  test('`tools/list` リクエストで `publish_document`, `update_document`, `get_document`, `list_documents`, `list_folders`, `manage_folder`, `delete_document`, `whoami` が返却されること。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/list',
      }),
    });

    assert.strictEqual(res.status, 200);
    const json = (await res.json()) as {
      result: { tools: Array<{ name: string; description: string }> };
    };

    const toolNames = json.result.tools.map((t) => t.name);
    assert.strictEqual(toolNames.includes('publish_document'), true);
    assert.strictEqual(toolNames.includes('update_document'), true);
    assert.strictEqual(toolNames.includes('get_document'), true);
    assert.strictEqual(toolNames.includes('list_documents'), true);
    assert.strictEqual(toolNames.includes('list_folders'), true);
    assert.strictEqual(toolNames.includes('manage_folder'), true);
    assert.strictEqual(toolNames.includes('remove_folder_tag'), true);
    assert.strictEqual(toolNames.includes('delete_document'), true);
    assert.strictEqual(toolNames.includes('whoami'), true);
  });

  test('`whoami` ツールを呼び出してユーザーID、トークン名、権限が返却されること。', async () => {
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_VALID_PAT_ALL}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'whoami',
          arguments: {},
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
    assert.strictEqual(text.includes(USER_A_ID), true);
    assert.match(text, /^トークン名: Cursor IDE$/m);
    assert.strictEqual(text.includes('documents:read'), true);
    assert.strictEqual(text.includes('documents:write'), true);
    assert.match(text, /^権限: /m);
  });
});
