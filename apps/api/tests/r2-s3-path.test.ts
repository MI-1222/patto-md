import assert from 'node:assert/strict';
import test, { afterEach, describe, mock } from 'node:test';
import {
  checkR2ObjectExists,
  createPresignedPutUrl,
  generateR2Key,
  getR2AssetResponse,
  getR2Text,
  isValidR2Key,
  sanitizeFileName,
} from '../src/lib/r2.ts';
import { assetsRouter } from '../src/routes/assets.ts';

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
  ['checkR2ObjectExists', checkR2ObjectExists],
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

describe('署名付き PUT と読み取りの整合', () => {
  afterEach(() => {
    mock.restoreAll();
  });

  // 保存先は署名付き PUT の URL で決まる。読み取りが別の位置を指すと、保存済みの実体を失う。
  test('生成するキーは、保存先と同じ位置を読み取り。', async () => {
    for (const fileName of ['C#memo.md', 'a+b.md', '図 (1)&=;.md']) {
      const key = generateR2Key('uuid', fileName);
      const put = new URL(
        await createPresignedPutUrl({ ...creds, r2Key: key }),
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
