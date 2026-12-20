/**
 * MCP エンドポイントのレート制限と本文の上限のテスト。
 *
 * カウンタはプロセス内で共有されるため、テストごとに別の利用者 ID を使う。
 */

import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import test, { beforeEach, describe } from 'node:test';
import {
  generatePat,
  MAX_SINGLE_FILE_SIZE,
  RATE_LIMIT_DOCUMENT_COMMIT_LIMIT,
  RATE_LIMIT_DOCUMENT_UPDATE_LIMIT,
  hashPat,
  type UserApiTokenRecord,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { hashPasscode } from '../src/lib/auth/passcode.ts';
import { defaultCacheStore } from '../src/lib/http/rate-limit.ts';
import {
  MAX_DOCUMENTS_PER_OWNER,
  MAX_STORAGE_BYTES_PER_OWNER,
} from '../src/lib/storage/storage-quota.ts';
import type { AppEnv, AuthenticatedDocument } from '../src/types.ts';

/** 固定ウィンドウの境界をまたがないように固定する現在時刻(ミリ秒)。 */
const FIXED_NOW_MS = Date.UTC(2030, 0, 1, 0, 0, 10);

// レート制限のミドルウェアは生成時の `Date.now` を保持するため、ルーターの読み込みより先に固定する。
Date.now = () => FIXED_NOW_MS;
const { mcpRouter } = await import('../src/routes/mcp.ts');

/** 保護文書の正しいパスコード。 */
const PASSCODE = 'secret-1234';

/** 1 MiB(バイト)。 */
const ONE_MIB = 1024 * 1024;

// 公開と更新の回数の制限が、テスト間で持ち越されないようにする。
beforeEach(() => {
  defaultCacheStore.clear();
});

/** ツール呼び出しの応答のうち、検証に使う部分。 */
interface ToolResponse {
  result: {
    content: Array<{ type: string; text: string }>;
    isError?: boolean;
  };
}

/** 指定した利用者の PAT と、D1 へ登録するレコードを作る。 */
async function createToken(userId: string) {
  const token = generatePat();
  const record: UserApiTokenRecord = {
    id: crypto.randomUUID(),
    user_id: userId,
    name: 'test',
    token_hash: await hashPat(token),
    token_last4: token.slice(-4),
    scopes: '["documents:read","documents:write"]',
    expires_at: null,
    last_used_at: null,
    created_at: new Date().toISOString(),
  };
  return { token, record };
}

/** 他人が所有する保護文書を作る。 */
async function createProtectedDocument(
  id: string,
): Promise<AuthenticatedDocument> {
  const now = new Date().toISOString();
  return {
    id,
    title: '保護文書',
    description: null,
    content_r2_key: `permanent/uploads/${id}/content.md`,
    status: 'published',
    expires_at: null,
    edit_token_hash: null,
    modify_token_hash: null,
    visibility: 'protected',
    passcode_hash: await hashPasscode(PASSCODE),
    owner_user_id: 'owner',
    owner_provider: 'github',
    created_at: now,
    updated_at: now,
  };
}

/** リビジョンとして退避した本文のキーかを判定する。保存した本文の数を数えるテストで除く。 */
const isRevisionKey = (key: string) => key.includes('/revisions/');

/** PAT の照合、文書の取得、公開に必要な範囲だけを持つアプリを作る。 */
function createTestApp(
  tokens: UserApiTokenRecord[],
  docs: AuthenticatedDocument[] = [],
  /** R2 に保存された本文の大きさ (バイト)。 */
  contentSize = 6,
  /** 所有者の使用量の集計が返す値。 */
  usage = { document_count: 0, total_bytes: 0 },
) {
  const putKeys: string[] = [];
  const putBodies = new Map<string, unknown>();
  const deletedKeys: string[] = [];
  const db = {
    prepare(query: string) {
      let params: unknown[] = [];
      return {
        bind(...values: unknown[]) {
          params = values;
          return this;
        },
        async first() {
          if (query.includes('document_count')) {
            return usage;
          }
          if (query.includes('user_api_tokens')) {
            return tokens.find((t) => t.token_hash === params[0]) ?? null;
          }
          return docs.find((d) => d.id === params[0]) ?? null;
        },
        async all() {
          return { results: [] };
        },
        async run() {
          return { success: true };
        },
      };
    },
    async batch() {
      return [];
    },
  };
  const bucket = {
    async put(key: string, value: unknown) {
      putKeys.push(key);
      putBodies.set(key, value);
    },
    async get() {
      return { size: contentSize, text: async () => '本文' };
    },
    async delete(key: string) {
      deletedKeys.push(key);
    },
  };

  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    c.env = {
      ...c.env,
      DB: db as unknown as D1Database,
      BUCKET: bucket as unknown as R2Bucket,
      FRONTEND_ORIGIN: 'https://test.patto-md.com',
    };
    await next();
  });
  app.route('/mcp', mcpRouter);

  return { app, putKeys, putBodies, deletedKeys };
}

/** JSON-RPC の本文を送信する。 */
function send(app: Hono<AppEnv>, token: string, body: string) {
  return app.request('/mcp', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body,
  });
}

/** ツール呼び出しの JSON-RPC メッセージを作る。 */
function toolCall(name: string, args: Record<string, unknown>) {
  return {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name, arguments: args },
  };
}

/** ツールを 1 回呼び出し、応答の本文を返す。 */
async function callTool(
  app: Hono<AppEnv>,
  token: string,
  name: string,
  args: Record<string, unknown>,
) {
  const res = await send(app, token, JSON.stringify(toolCall(name, args)));
  assert.equal(res.status, 200);
  const { result } = (await res.json()) as ToolResponse;
  return {
    isError: result.isError === true,
    text: result.content[0]?.text ?? '',
  };
}

describe('MCP の JSON-RPC バッチ', () => {
  test('配列の本文は 400 で拒否し、パスコードを照合しないこと。', async () => {
    const { token, record } = await createToken('github:batch');
    const doc = await createProtectedDocument('BATCHdoc0001');
    const { app } = createTestApp([record], [doc]);

    const call = toolCall('get_document', { id: doc.id, passcode: PASSCODE });
    for (const body of [
      JSON.stringify([call, { ...call, id: 2 }]),
      `\uFEFF \n${JSON.stringify([call])}`,
      '[]',
    ]) {
      const res = await send(app, token, body);

      assert.equal(res.status, 400);
      const json = (await res.json()) as { error: { code: number } };
      assert.equal(json.error.code, -32600);
    }

    // バッチ内の呼び出しが実行されていれば、照合の枠が減って 5 回は通らない。
    for (let i = 0; i < 5; i++) {
      const result = await callTool(app, token, 'get_document', {
        id: doc.id,
        passcode: PASSCODE,
      });
      assert.equal(result.isError, false);
    }
  });

  test('上限を超える大きさの本文は 413 のままであること。', async () => {
    const { token, record } = await createToken('github:huge');
    const { app } = createTestApp([record]);

    const res = await send(app, token, 'x'.repeat(4 * ONE_MIB + 1));

    assert.equal(res.status, 413);
  });

  test('JSON として解釈できない本文は 400 のままであること。', async () => {
    const { token, record } = await createToken('github:broken');
    const { app } = createTestApp([record]);

    const res = await send(app, token, '{');

    assert.equal(res.status, 400);
    const json = (await res.json()) as { error: { code: number } };
    assert.equal(json.error.code, -32700);
  });
});

describe('MCP get_document の本文の読み込み', () => {
  test('上限を超える本文は読み込まず、キーを含まない文言のエラーを返すこと。', async (t) => {
    t.mock.method(console, 'error', () => {});
    const { token, record } = await createToken('github:oversized');
    const doc = await createProtectedDocument('HUGEdoc00001');
    const { app } = createTestApp([record], [doc], MAX_SINGLE_FILE_SIZE + 1);

    const result = await callTool(app, token, 'get_document', {
      id: doc.id,
      passcode: PASSCODE,
    });

    assert.equal(result.isError, true);
    assert.equal(result.text, 'ドキュメントの本文の読み込みに失敗しました。');
  });
});

describe('MCP get_document のパスコード照合の制限', () => {
  test('6 回目は正しい値でも拒否し、PAT を替えても同じ枠で数えること。', async () => {
    const first = await createToken('github:guess');
    const second = await createToken('github:guess');
    const other = await createToken('github:another');
    const doc = await createProtectedDocument('GUESSdoc0001');
    const otherDoc = await createProtectedDocument('GUESSdoc0002');
    const { app } = createTestApp(
      [first.record, second.record, other.record],
      [doc, otherDoc],
    );
    const get = (token: string, id: string, passcode: string) =>
      callTool(app, token, 'get_document', { id, passcode });

    for (let i = 0; i < 5; i++) {
      const result = await get(first.token, doc.id, 'wrong-pass');
      assert.match(result.text, /パスコードが正しくありません/);
    }

    for (const token of [first.token, second.token]) {
      const limited = await get(token, doc.id, PASSCODE);
      assert.equal(limited.isError, true);
      assert.match(limited.text, /上限を超えました/);
    }

    assert.equal(
      (await get(first.token, otherDoc.id, PASSCODE)).isError,
      false,
    );
    assert.equal((await get(other.token, doc.id, PASSCODE)).isError, false);
  });
});

describe('MCP get_document の照合回数に数える対象', () => {
  test('成功した照合を数え、パスコード未指定の呼び出しは数えないこと。', async () => {
    const { token, record } = await createToken('github:count');
    const doc = await createProtectedDocument('COUNTdoc0001');
    const { app } = createTestApp([record], [doc]);
    const get = (passcode?: string) =>
      callTool(app, token, 'get_document', { id: doc.id, passcode });

    for (let i = 0; i < 6; i++) {
      assert.match((await get()).text, /パスコードを指定してください/);
    }
    for (let i = 0; i < 5; i++) {
      assert.equal((await get(PASSCODE)).isError, false);
    }
    assert.match((await get(PASSCODE)).text, /上限を超えました/);
  });

  test('所有者の取得は照合せず、制限しないこと。', async () => {
    const { token, record } = await createToken('github:owner');
    const doc = await createProtectedDocument('OWNERdoc0001');
    const { app } = createTestApp([record], [doc]);

    for (let i = 0; i < 6; i++) {
      const result = await callTool(app, token, 'get_document', {
        id: doc.id,
        passcode: 'wrong-pass',
      });
      assert.equal(result.isError, false);
    }
  });
});

describe('MCP 全体のレート制限', () => {
  test('利用者ごとに 60 回まで受け付け、61 回目は 429 にすること。', async () => {
    const first = await createToken('github:flood');
    const second = await createToken('github:flood');
    const other = await createToken('github:calm');
    const { app } = createTestApp([first.record, second.record, other.record]);
    const body = JSON.stringify(toolCall('whoami', {}));

    for (let i = 0; i < 60; i++) {
      assert.equal((await send(app, first.token, body)).status, 200);
    }

    const limited = await send(app, second.token, body);
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get('Retry-After'), '50');

    assert.equal((await send(app, other.token, body)).status, 200);
  });
});

describe('MCP の本文の上限', () => {
  /** UTF-8 で 3 バイトの文字を使い、文字数ではなくバイト数で判定することを確かめる。 */
  const exactLimit = `${'あ'.repeat(Math.floor(ONE_MIB / 3))}${'a'.repeat(ONE_MIB % 3)}`;
  const overLimit = `${exactLimit}a`;

  test('publish_document は 1 MiB まで受け付け、超過は保存しないこと。', async () => {
    const { token, record } = await createToken('github:publish');
    const { app, putKeys } = createTestApp([record]);
    const publish = (content: string) =>
      callTool(app, token, 'publish_document', { title: 't', content });

    const rejected = await publish(overLimit);
    assert.equal(rejected.isError, true);
    assert.match(rejected.text, /本文は最大1MiBまでです/);
    // 置換後の検査も同じ語句を返すため、入力の検査で拒否したことを確かめる。
    assert.doesNotMatch(rejected.text, /置換した後/);
    assert.equal(putKeys.length, 0);

    assert.equal((await publish(exactLimit)).isError, false);
    assert.equal(putKeys.length, 1);
  });

  test('update_document は 1 MiB まで受け付け、超過は保存しないこと。', async () => {
    const { token, record } = await createToken('github:owner');
    const doc = await createProtectedDocument('UPDATEdoc001');
    const { app, putKeys } = createTestApp([record], [doc]);

    const rejected = await callTool(app, token, 'update_document', {
      id: doc.id,
      content: overLimit,
    });

    assert.equal(rejected.isError, true);
    assert.match(rejected.text, /本文は最大1MiBまでです/);
    // 置換後の検査も同じ語句を返すため、入力の検査で拒否したことを確かめる。
    assert.doesNotMatch(rejected.text, /置換した後/);
    assert.equal(putKeys.length, 0);

    const accepted = await callTool(app, token, 'update_document', {
      id: doc.id,
      content: exactLimit,
    });
    assert.equal(accepted.isError, false);
    assert.equal(putKeys.filter((key) => !isRevisionKey(key)).length, 1);
  });
});

describe('MCP の画像パスを置換した後の本文の上限', () => {
  /** 削除の漏れを検出できるように、画像は 2 件にする。 */
  const images = ['a', 'b'].map((path) => ({
    path,
    base64Data: 'AAAA',
    mimeType: 'image/png',
  }));

  /** 本文として保存されたキーかを判定する。 */
  const isContentKey = (key: string) => key.endsWith('/content.md');

  /**
   * 画像を添えて呼び出し、置換後の大きさが上限ちょうどと 1 バイト超過になる本文で検査する。
   *
   * 置換で増えるバイト数は、保存先の接頭辞で変わるため、短い本文を 1 回保存して測る。
   *
   * @param retiredKeys - 成功した呼び出しが削除するキー。更新では切り替えた旧本文のキー。
   */
  async function assertReplacedLimit(
    { putKeys, putBodies, deletedKeys }: ReturnType<typeof createTestApp>,
    call: (content: string) => ReturnType<typeof callTool>,
    retiredKeys: string[],
  ) {
    const probe = '![](a)';
    assert.equal((await call(probe)).isError, false);
    const stored = String(putBodies.get(putKeys.find(isContentKey) ?? ''));
    const growth = Buffer.byteLength(stored) - Buffer.byteLength(probe);
    assert.ok(growth > 0);

    // UTF-8 で 3 バイトの文字を使い、文字数ではなくバイト数で判定することを確かめる。
    const rest = ONE_MIB - growth - Buffer.byteLength(probe);
    const exactLimit = `${probe}${'あ'.repeat(Math.floor(rest / 3))}${'a'.repeat(rest % 3)}`;

    // 更新の probe は旧本文を削除するため、削除の記録も空にする。
    putKeys.length = 0;
    deletedKeys.length = 0;
    const rejected = await call(`${exactLimit}a`);
    assert.equal(rejected.isError, true);
    assert.match(rejected.text, /置換した後の本文は最大1MiBまでです/);
    assert.equal(putKeys.filter(isContentKey).length, 0);
    assert.equal(putKeys.length, images.length);
    assert.deepEqual(deletedKeys, putKeys);

    putKeys.length = 0;
    deletedKeys.length = 0;
    assert.equal((await call(exactLimit)).isError, false);
    const accepted = putBodies.get(putKeys.find(isContentKey) ?? '');
    assert.equal(Buffer.byteLength(String(accepted)), ONE_MIB);
    assert.deepEqual(deletedKeys, retiredKeys);
  }

  test('publish_document は超過した本文を保存せず、画像を削除すること。', async () => {
    const { token, record } = await createToken('github:replaced-publish');
    const context = createTestApp([record]);

    await assertReplacedLimit(
      context,
      (content) =>
        callTool(context.app, token, 'publish_document', {
          title: 't',
          content,
          images,
        }),
      [],
    );
  });

  test('update_document は超過した本文を保存せず、画像を削除すること。', async () => {
    const { token, record } = await createToken('github:owner');
    const doc = await createProtectedDocument('REPLACEdoc01');
    const context = createTestApp([record], [doc]);

    await assertReplacedLimit(
      context,
      (content) =>
        callTool(context.app, token, 'update_document', {
          id: doc.id,
          content,
          images,
        }),
      [doc.content_r2_key],
    );
  });
});

describe('MCP の無期限の公開', () => {
  // PAT の利用者 ID を解釈できないと、所有者の無い無期限の文書ができてしまう。
  test('利用者を特定できない PAT による無期限の publish_document は、保存せずに失敗。', async () => {
    const { token, record } = await createToken('broken');
    const { app, putKeys } = createTestApp([record]);

    const rejected = await callTool(app, token, 'publish_document', {
      title: 't',
      content: '本文',
      expiration: 'never',
    });

    assert.equal(rejected.isError, true);
    assert.match(rejected.text, /ログインが必要/);
    assert.equal(putKeys.length, 0);
  });

  test('利用者を特定できる PAT による無期限の publish_document は成功。', async () => {
    const { token, record } = await createToken('github:publish');
    const { app, putKeys } = createTestApp([record]);

    const accepted = await callTool(app, token, 'publish_document', {
      title: 't',
      content: '本文',
      expiration: 'never',
    });

    assert.equal(accepted.isError, false);
    assert.match(putKeys[0], /^permanent\/uploads\//);
  });
});

describe('MCP の保存の上限', () => {
  test('文書数が上限の利用者の publish_document は、保存せずに失敗。', async () => {
    const { token, record } = await createToken('github:publish');
    const { app, putKeys } = createTestApp([record], [], 6, {
      document_count: MAX_DOCUMENTS_PER_OWNER,
      total_bytes: 0,
    });

    const rejected = await callTool(app, token, 'publish_document', {
      title: 't',
      content: '本文',
    });

    assert.equal(rejected.isError, true);
    assert.match(rejected.text, /文書数の上限/);
    assert.equal(putKeys.length, 0);
  });

  test('文書数が上限の利用者の publish_document は、保存した画像を削除して失敗。', async () => {
    const { token, record } = await createToken('github:quota-images');
    const { app, putKeys, deletedKeys } = createTestApp([record], [], 6, {
      document_count: MAX_DOCUMENTS_PER_OWNER,
      total_bytes: 0,
    });

    const rejected = await callTool(app, token, 'publish_document', {
      title: 't',
      content: '![](a)',
      images: [{ path: 'a', base64Data: 'AAAA', mimeType: 'image/png' }],
    });

    assert.equal(rejected.isError, true);
    assert.equal(putKeys.length, 1);
    assert.ok(!putKeys[0].endsWith('/content.md'));
    assert.deepEqual(deletedKeys, putKeys);
  });

  test('保存容量を超える update_document は、本文を保存せずに失敗。', async () => {
    const { token, record } = await createToken('github:owner');
    const doc = await createProtectedDocument('QUOTAdoc0001');
    const content = '本文';
    const { app, putKeys } = createTestApp([record], [doc], 6, {
      document_count: 0,
      total_bytes: MAX_STORAGE_BYTES_PER_OWNER - Buffer.byteLength(content) + 1,
    });

    const rejected = await callTool(app, token, 'update_document', {
      id: doc.id,
      content,
    });

    assert.equal(rejected.isError, true);
    assert.match(rejected.text, /保存容量の上限/);
    assert.equal(putKeys.length, 0);
  });

  test('履歴を保存する文書の update_document は、置き換える版の大きさも数えて、上限を超える場合に失敗。', async () => {
    const { token, record } = await createToken('github:owner');
    const doc = {
      ...(await createProtectedDocument('QUOTAdoc0003')),
      revisions_enabled: 1,
      content_size: 10,
    };
    const content = '本文';
    const { app, putKeys } = createTestApp([record], [doc], 6, {
      document_count: 0,
      total_bytes:
        MAX_STORAGE_BYTES_PER_OWNER - Buffer.byteLength(content) - 10 + 1,
    });

    const rejected = await callTool(app, token, 'update_document', {
      id: doc.id,
      content,
    });

    assert.equal(rejected.isError, true);
    assert.match(rejected.text, /保存容量の上限/);
    assert.equal(putKeys.length, 0);
  });

  test('OGP 画像を持つ文書の update_document は、引き続き使う画像の大きさも数えて、上限を超える場合に失敗。', async () => {
    const { token, record } = await createToken('github:owner');
    const doc = {
      ...(await createProtectedDocument('QUOTAdoc0004')),
      visibility: 'public' as const,
      passcode_hash: null,
      ogp_image_key: 'exp-7d/uploads/quota-ogp/og.png',
      ogp_image_size: 100,
    };
    const content = '本文';
    const { app, putKeys } = createTestApp([record], [doc], 6, {
      document_count: 0,
      total_bytes:
        MAX_STORAGE_BYTES_PER_OWNER - Buffer.byteLength(content) - 100 + 1,
    });

    const rejected = await callTool(app, token, 'update_document', {
      id: doc.id,
      content,
    });

    assert.equal(rejected.isError, true);
    assert.match(rejected.text, /保存容量の上限/);
    assert.equal(putKeys.length, 0);
  });

  test('OGP 画像を外す update_document は、外す画像の大きさを数えず、上限ちょうどで成功。', async () => {
    const { token, record } = await createToken('github:owner');
    const doc = {
      ...(await createProtectedDocument('QUOTAdoc0005')),
      visibility: 'public' as const,
      passcode_hash: null,
      ogp_image_key: 'exp-7d/uploads/quota-ogp-drop/og.png',
      ogp_image_size: 100,
    };
    const content = '本文';
    const { app } = createTestApp([record], [doc], 6, {
      document_count: 0,
      total_bytes: MAX_STORAGE_BYTES_PER_OWNER - Buffer.byteLength(content),
    });

    const accepted = await callTool(app, token, 'update_document', {
      id: doc.id,
      title: '別の題名',
      content,
    });

    assert.equal(accepted.isError, false);
  });

  test('上限ちょうどの update_document は成功。', async () => {
    const { token, record } = await createToken('github:owner');
    const doc = await createProtectedDocument('QUOTAdoc0002');
    const content = '本文';
    const { app, putKeys } = createTestApp([record], [doc], 6, {
      document_count: 0,
      total_bytes: MAX_STORAGE_BYTES_PER_OWNER - Buffer.byteLength(content),
    });

    const accepted = await callTool(app, token, 'update_document', {
      id: doc.id,
      content,
    });

    assert.equal(accepted.isError, false);
    assert.equal(putKeys.filter((key) => !isRevisionKey(key)).length, 1);
  });
});

describe('MCP の公開と更新の回数の制限', () => {
  test('publish_document は、REST の公開と同じ回数を超えた要求を、保存せずに拒否。', async () => {
    const { token, record } = await createToken('github:publish-limit');
    const { app, putKeys } = createTestApp([record]);

    for (let count = 0; count < RATE_LIMIT_DOCUMENT_COMMIT_LIMIT; count++) {
      const accepted = await callTool(app, token, 'publish_document', {
        title: 't',
        content: '本文',
      });
      assert.equal(accepted.isError, false, `${count + 1} 回目`);
    }
    const savedBefore = putKeys.length;

    const rejected = await callTool(app, token, 'publish_document', {
      title: 't',
      content: '本文',
    });

    assert.equal(rejected.isError, true);
    assert.match(rejected.text, /上限を超えました/);
    assert.equal(putKeys.length, savedBefore);
  });

  test('update_document は、REST の更新と同じ回数を超えた要求を、保存せずに拒否。', async () => {
    const { token, record } = await createToken('github:owner');
    const doc = await createProtectedDocument('LIMITdoc0001');
    const { app, putKeys } = createTestApp([record], [doc]);
    const update = () =>
      callTool(app, token, 'update_document', { id: doc.id, content: '本文' });

    for (let count = 0; count < RATE_LIMIT_DOCUMENT_UPDATE_LIMIT; count++) {
      assert.equal((await update()).isError, false, `${count + 1} 回目`);
    }
    const savedBefore = putKeys.length;

    const rejected = await update();

    assert.equal(rejected.isError, true);
    assert.match(rejected.text, /上限を超えました/);
    assert.equal(putKeys.length, savedBefore);
  });

  test('公開と更新、利用者は、別々に数える。', async () => {
    const first = await createToken('github:separate-a');
    const second = await createToken('github:separate-b');
    const { app } = createTestApp([first.record, second.record]);
    const publish = (token: string) =>
      callTool(app, token, 'publish_document', { title: 't', content: '本文' });

    for (let count = 0; count < RATE_LIMIT_DOCUMENT_COMMIT_LIMIT + 1; count++) {
      await publish(first.token);
    }

    assert.equal((await publish(second.token)).isError, false);
    // 公開の枠を使い切っても、更新の枠は別である。更新は文書が無いため失敗するが、制限では拒否されない。
    const update = await callTool(app, first.token, 'update_document', {
      id: 'ABSENTdoc001',
      content: '本文',
    });
    assert.doesNotMatch(update.text, /上限を超えました/);
  });
});

describe('MCP の同時編集中の更新', () => {
  test('同時編集中の update_document は、本文を保存せずに拒否。', async () => {
    const { token, record } = await createToken('github:owner');
    const doc = {
      ...(await createProtectedDocument('COLLABdoc001')),
      collab_until: '2099-01-01T00:00:00.000Z',
    };
    const { app, putKeys } = createTestApp([record], [doc]);

    const rejected = await callTool(app, token, 'update_document', {
      id: doc.id,
      content: '本文',
    });

    assert.equal(rejected.isError, true);
    assert.match(rejected.text, /同時編集中/);
    assert.equal(putKeys.length, 0);
  });

  test('同時編集の期限が過ぎた文書の update_document は、拒否しない。', async () => {
    const { token, record } = await createToken('github:owner');
    const doc = {
      ...(await createProtectedDocument('COLLABdoc002')),
      collab_until: '2020-01-01T00:00:00.000Z',
    };
    const { app } = createTestApp([record], [doc]);

    const result = await callTool(app, token, 'update_document', {
      id: doc.id,
      content: '本文',
    });

    assert.doesNotMatch(result.text, /同時編集中/);
  });
});
