import assert from 'node:assert/strict';
import test, { afterEach, describe, mock } from 'node:test';
import {
  generateCapabilityToken,
  generatePat,
  hashPat,
  hashToken,
} from '@patto-md/shared';
import type { Hono } from 'hono';
import {
  headR2Object,
  createPresignedPutUrl,
  generateR2Key,
  getR2AssetResponse,
  getR2Text,
  isValidR2Key,
  resolveR2FallbackCredentials,
  sanitizeFileName,
} from '../src/lib/storage/r2.ts';
import { sanitizeMcpFileName } from '../src/lib/mcp/mcp.ts';
import { assetsRouter } from '../src/routes/assets.ts';
import { documentsRouter } from '../src/routes/documents/index.ts';
import { mcpRouter } from '../src/routes/mcp.ts';
import type { AppEnv } from '../src/types.ts';

/** バインディングに該当が無い状態の R2。S3 互換 API へのフォールバックを起こす。 */
const emptyBucket = {
  head: async () => null,
  get: async () => null,
} as unknown as R2Bucket;

/** ダミーの S3 互換 API の資格情報。 */
const creds = {
  accountId: 'dummyaccount',
  accessKeyId: 'dummy',
  secretAccessKey: 'dummy',
  bucketName: 'patto-md-r2',
};

/** 通信を差し替え、S3 互換 API へ送る URL を記録する。外部へは送らない。 */
function recordRequests(): URL[] {
  const sent: URL[] = [];
  mock.method(globalThis, 'fetch', async (input: Request) => {
    sent.push(new URL(input.url));
    return new Response(null, { status: 404 });
  });
  return sent;
}

/** S3 互換 API へフォールバックする関数の一覧。 */
const fallbacks = [
  ['headR2Object', headR2Object],
  ['getR2Text', getR2Text],
  ['getR2AssetResponse', getR2AssetResponse],
] as const;

describe('S3 互換 API の URL の組み立て', () => {
  afterEach(() => {
    mock.restoreAll();
  });

  for (const [name, fallback] of fallbacks) {
    test(`${name}: キーをオブジェクトのパスに保って送信。`, async () => {
      for (const key of [
        'exp-7d/uploads/x/.\t./.\t./.\t.',
        'exp-7d/uploads/x/%2e%2e/%2e%2e/%2e%2e',
        'exp-7d/uploads/x/%2e%2e/%2e%2e/%2e%2e/%2e%2e/other-bucket',
        'exp-7d/uploads/x/a?list-type=2',
        'exp-7d/uploads/x/図 (2)&=;.png',
      ]) {
        const sent = recordRequests();

        await fallback(emptyBucket, key, creds);

        assert.strictEqual(sent.length, 1, JSON.stringify(key));
        assert.strictEqual(
          decodeURIComponent(sent[0].pathname),
          `/patto-md-r2/${key}`,
          JSON.stringify(key),
        );
        assert.strictEqual(sent[0].search, '', JSON.stringify(key));
        assert.strictEqual(sent[0].hash, '', JSON.stringify(key));
        mock.restoreAll();
      }
    });
  }
});

describe('S3 互換 API へのフォールバックの有効範囲', () => {
  afterEach(() => {
    mock.restoreAll();
  });

  const slug = 'AbCdEf123456';
  const contentKey = 'exp-7d/uploads/x/content.md';
  const editToken = generateCapabilityToken('edit');
  const pat = generatePat();

  /** 文書と PAT を返すだけの D1。書き込みは捨てる。 */
  async function createDb(): Promise<D1Database> {
    const doc = {
      id: slug,
      title: 'タイトル',
      content_r2_key: contentKey,
      status: 'published',
      expires_at: null,
      edit_token_hash: await hashToken(editToken),
      modify_token_hash: null,
      owner_user_id: null,
      owner_provider: null,
      visibility: 'public',
      passcode_hash: null,
      created_at: '2026-10-30T00:00:00.000Z',
      updated_at: '2026-10-30T00:00:00.000Z',
    };
    const token = {
      id: 'token',
      user_id: 'github:1',
      name: 'PAT',
      token_hash: await hashPat(pat),
      token_last4: '0000',
      scopes: '["documents:read","documents:write"]',
      expires_at: null,
      last_used_at: null,
      created_at: '2026-10-30T00:00:00.000Z',
    };
    return {
      prepare: (query: string) => {
        const statement = {
          bind: () => statement,
          first: async () =>
            query.includes('user_api_tokens') ? token : { ...doc },
          all: async () => ({ results: [] }),
          run: async () => ({ success: true, meta: { changes: 1 } }),
        };
        return statement;
      },
      batch: async () => [],
    } as unknown as D1Database;
  }

  /** JSON の本文を持つリクエストの指定を組み立てる。 */
  function jsonRequest(method: string, token: string, body: unknown) {
    return {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    };
  }

  const document = { title: 'タイトル', contentR2Key: contentKey };

  /** R2 を読み取るエンドポイントの一覧。 */
  const routes: Array<[string, Hono<AppEnv>, string, RequestInit]> = [
    ['アセットの配信', assetsRouter, `/${contentKey}`, {}],
    ['文書の取得', documentsRouter, `/${slug}`, {}],
    [
      '文書の登録',
      documentsRouter,
      '/',
      jsonRequest('POST', '', { ...document, expiration: '7days' }),
    ],
    [
      '文書の更新',
      documentsRouter,
      `/${slug}`,
      jsonRequest('PUT', editToken, document),
    ],
    [
      '文書の再公開',
      documentsRouter,
      `/${slug}/renew`,
      jsonRequest('POST', editToken, { expiration: '7days' }),
    ],
    [
      'MCP の get_document',
      mcpRouter,
      '/',
      jsonRequest('POST', pat, {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'get_document', arguments: { id: slug } },
      }),
    ],
  ];

  // 本番も署名用の資格情報を持つため、資格情報の有無では開発環境を判別できない。
  for (const [name, router, path, init] of routes) {
    test(`${name}: 開発環境だけ S3 互換 API へ問い合わせ。`, async () => {
      mock.method(console, 'warn', () => {});
      mock.method(console, 'error', () => {});

      for (const environment of ['development', 'production']) {
        const sent = recordRequests();

        await router.request(path, init, {
          DB: await createDb(),
          BUCKET: emptyBucket,
          ENVIRONMENT: environment,
          CLOUDFLARE_ACCOUNT_ID: creds.accountId,
          R2_ACCESS_KEY_ID: creds.accessKeyId,
          R2_SECRET_ACCESS_KEY: creds.secretAccessKey,
        });

        assert.strictEqual(
          sent.length > 0,
          environment === 'development',
          environment,
        );
        mock.restoreAll();
        mock.method(console, 'warn', () => {});
        mock.method(console, 'error', () => {});
      }
    });
  }

  test('指定漏れや綴り違いの `ENVIRONMENT` では、資格情報を返さない。', () => {
    for (const environment of [undefined, '', 'prod', 'Development']) {
      assert.strictEqual(
        resolveR2FallbackCredentials({
          ENVIRONMENT: environment,
          CLOUDFLARE_ACCOUNT_ID: creds.accountId,
          R2_ACCESS_KEY_ID: creds.accessKeyId,
          R2_SECRET_ACCESS_KEY: creds.secretAccessKey,
        }),
        undefined,
        String(environment),
      );
    }
  });
});

describe('署名付き PUT と読み取りの整合', () => {
  afterEach(() => {
    mock.restoreAll();
  });

  // 保存先は署名付き PUT の URL で決まる。読み取りが別の位置を指すと、保存済みの実体を失う。
  test('記号を含む保存済みのキーは、保存先と同じ位置を読み取り。', async () => {
    for (const fileName of ['C#memo.md', 'a+b.md', '図_(1)&=;.md']) {
      const key = `exp-7d/uploads/uuid/${fileName}`;
      const put = new URL(
        await createPresignedPutUrl({
          ...creds,
          r2Key: key,
          contentType: 'text/markdown',
        }),
      );
      const sent = recordRequests();

      await getR2Text(emptyBucket, key, creds);

      assert.strictEqual(
        decodeURIComponent(sent[0].pathname),
        decodeURIComponent(put.pathname),
        fileName,
      );
      // 署名は `+` と `%2B` を区別するため、表記も一致させる。
      assert.strictEqual(
        sent[0].pathname.includes('%2B'),
        put.pathname.includes('%2B'),
        fileName,
      );
      mock.restoreAll();
    }
  });

  test('ASCII の記号と制御文字だけを置換し、キー全体を保存先に指定。', async () => {
    for (const [fileName, expected] of [
      ['図 #1.png', '図__1.png'],
      ['My-Photo_09.PNG', 'My-Photo_09.PNG'],
      ['a+b.png', 'a_b.png'],
      ['memo(1)&.md', 'memo_1__.md'],
      ['a\u0001b\u007f\u009fc.png', 'a_b__c.png'],
    ]) {
      const key = generateR2Key('uuid', fileName);
      const put = new URL(
        await createPresignedPutUrl({
          ...creds,
          r2Key: key,
          contentType: 'text/markdown',
        }),
      );

      assert.strictEqual(
        decodeURIComponent(put.pathname),
        `/patto-md-r2/${key}`,
        JSON.stringify(fileName),
      );
      assert.strictEqual(key, `exp-7d/uploads/uuid/${expected}`);
    }
  });
});

describe('対にならないサロゲートを含むファイル名', () => {
  // 対にならないサロゲートは、URL では U+FFFD になり、キーと保存先がずれる。
  test('対にならないものだけを置換し、キー全体を保存先に指定。', async () => {
    for (const [fileName, expected] of [
      ['a\ud800b.png', 'a_b.png'],
      ['a\udc00b.png', 'a_b.png'],
      ['a\udc00\ud800b.png', 'a__b.png'],
      ['\ud800', 'file'],
      ['図\u{1f600}.png', '図\u{1f600}.png'],
    ]) {
      const key = generateR2Key('uuid', fileName);
      const put = new URL(
        await createPresignedPutUrl({
          ...creds,
          r2Key: key,
          contentType: 'text/markdown',
        }),
      );

      assert.strictEqual(
        decodeURIComponent(put.pathname),
        `/patto-md-r2/${key}`,
        JSON.stringify(fileName),
      );
      assert.strictEqual(key, `exp-7d/uploads/uuid/${expected}`);
    }
  });
});

describe('ドットだけになるファイル名', () => {
  test('`sanitizeFileName` は代替の名前に置換。', () => {
    for (const fileName of ['_.', '_..', '?.', '_...']) {
      assert.strictEqual(sanitizeFileName(fileName), 'file', fileName);
      assert.strictEqual(
        isValidR2Key(generateR2Key('uuid', fileName)),
        true,
        fileName,
      );
    }
  });
});

describe('連続するドットを含むファイル名', () => {
  // `isValidR2Key` は `..` を含むキーを拒否するため、生成する側で残さない。
  test('ドットを 1 つにまとめ、検証を通るキーを生成。', () => {
    for (const [fileName, expected] of [
      ['a..b.png', 'a.b.png'],
      ['v1...final....md', 'v1.final.md'],
    ]) {
      for (const safeName of [
        sanitizeFileName(fileName),
        sanitizeMcpFileName(fileName),
      ]) {
        assert.strictEqual(safeName, expected, fileName);
        assert.strictEqual(
          isValidR2Key(`exp-7d/uploads/uuid/${safeName}`),
          true,
          fileName,
        );
      }
    }
  });
});

describe('パスを遡りうるキーの拒否', () => {
  afterEach(() => {
    mock.restoreAll();
  });

  test('配信エンドポイントは、S3 互換 API へ送らずに拒否。', async () => {
    const sent = recordRequests();

    for (const path of [
      'exp-7d/uploads/x/.%09./.%09./.%09.',
      'exp-7d/uploads/x/%252e%252e/%252e%252e/%252e%252e',
      'exp-7d/uploads/x/.%09./.%09./.%09./%3Flist-type=2',
    ]) {
      const res = await assetsRouter.request(
        `/${path}`,
        {},
        {
          BUCKET: emptyBucket,
          ENVIRONMENT: 'development',
          CLOUDFLARE_ACCOUNT_ID: creds.accountId,
          R2_ACCESS_KEY_ID: creds.accessKeyId,
          R2_SECRET_ACCESS_KEY: creds.secretAccessKey,
        },
      );

      assert.strictEqual(res.status, 400, path);
    }

    assert.strictEqual(sent.length, 0);
  });

  test('ドットの区間を持つキーは、直接の呼び出しでも送信しない。', async () => {
    mock.method(console, 'warn', () => {});
    for (const [name, fallback] of fallbacks) {
      for (const key of [
        'exp-7d/uploads/x/../../..',
        'exp-7d/uploads/x/./b',
        'exp-7d/uploads/x/..#b',
      ]) {
        const sent = recordRequests();

        await fallback(emptyBucket, key, creds);

        assert.strictEqual(sent.length, 0, `${name}: ${key}`);
      }
    }
  });

  test('`isValidR2Key` は、URL で意味の変わる文字と `.` の区間を拒否。', () => {
    for (const key of [
      'exp-7d/uploads/a/.\t./b',
      'exp-7d/uploads/a/%2e%2e/b',
      'exp-7d/uploads/a/b?c',
      'exp-7d/uploads/a/./b',
      'exp-7d/uploads/a/.',
      'exp-7d/uploads/a\r/b',
    ]) {
      assert.strictEqual(isValidR2Key(key), false, JSON.stringify(key));
    }
  });

  test('`isValidR2Key` は、ファイル名に現れる記号と非 ASCII 文字を許可。', () => {
    for (const key of [
      'exp-7d/uploads/a/図_#1+(2)&=,;@$.png',
      'permanent/uploads/a/.hidden.d/b.min.js',
      'temp/uploads/a/content.md',
    ]) {
      assert.strictEqual(isValidR2Key(key), true, key);
    }
  });
});
