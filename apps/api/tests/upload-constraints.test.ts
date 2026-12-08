import assert from 'node:assert/strict';
import test, { afterEach, describe, mock } from 'node:test';
import {
  MAX_SINGLE_FILE_SIZE,
  TURNSTILE_TOKEN_HEADER,
  type UploadSignResponse,
} from '@patto-md/shared';
import { AwsV4Signer } from 'aws4fetch';
import { Hono } from 'hono';
import { headR2Object } from '../src/lib/r2.ts';
import { documentsRouter } from '../src/routes/documents.ts';
import { uploadRouter } from '../src/routes/upload.ts';
import type { AppEnv } from '../src/types.ts';

/** ダミーの署名用資格情報。 */
const signingEnv = {
  CLOUDFLARE_ACCOUNT_ID: 'dummyaccount',
  R2_ACCESS_KEY_ID: 'dummy',
  R2_SECRET_ACCESS_KEY: 'dummy',
  R2_BUCKET_NAME: 'patto-md-r2',
};

/**
 * 指定のヘッダーを付けた PUT として署名を計算し直し、URL の署名と一致するかを返す。
 * 一致しなければ、R2 は同じヘッダーの PUT を拒否する。
 */
async function acceptsPut(
  uploadUrl: string,
  headers: Record<string, string>,
): Promise<boolean> {
  const url = new URL(uploadUrl);
  const signature = url.searchParams.get('X-Amz-Signature');
  const datetime = url.searchParams.get('X-Amz-Date') ?? undefined;
  const signedHeaders = url.searchParams.get('X-Amz-SignedHeaders') ?? '';
  url.searchParams.delete('X-Amz-Signature');

  const signer = new AwsV4Signer({
    method: 'PUT',
    url: url.toString(),
    // R2 は、署名の対象に挙がったヘッダーだけを要求から取り出して照合する。
    headers: Object.fromEntries(
      Object.entries(headers).filter(([name]) =>
        signedHeaders.split(';').includes(name),
      ),
    ),
    accessKeyId: signingEnv.R2_ACCESS_KEY_ID,
    secretAccessKey: signingEnv.R2_SECRET_ACCESS_KEY,
    service: 's3',
    region: 'auto',
    datetime,
    signQuery: true,
    allHeaders: true,
  });
  const signed = await signer.sign();

  return signed.url.searchParams.get('X-Amz-Signature') === signature;
}

/** 署名発行 API を呼び、ファイルごとの署名付き URL を返す。 */
async function signFiles(
  files: Array<{ name: string; size: number; type: string }>,
): Promise<string[]> {
  // ボット検証の通信を差し替える。外部へは送らない。
  mock.method(globalThis, 'fetch', async () =>
    Response.json({ success: true }),
  );
  const app = new Hono<AppEnv>();
  app.route('/api/upload', uploadRouter);

  const res = await app.request(
    '/api/upload/sign',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [TURNSTILE_TOKEN_HEADER]: 'dummy',
      },
      body: JSON.stringify({ files }),
    },
    { ...signingEnv, TURNSTILE_SECRET_KEY: 'dummy' },
  );
  assert.strictEqual(res.status, 200);
  const body = (await res.json()) as UploadSignResponse;
  return body.files.map((file) => file.uploadUrl);
}

/** 署名の対象に含まれるヘッダー名の一覧を返す。 */
function signedHeadersOf(uploadUrl: string): string | null {
  return new URL(uploadUrl).searchParams.get('X-Amz-SignedHeaders');
}

describe('署名付き PUT の条件', () => {
  afterEach(() => {
    mock.restoreAll();
  });

  test('画像は、申告した型と大きさの PUT だけに一致。', async () => {
    const [url] = await signFiles([
      { name: 'a.png', size: 1024, type: 'image/png' },
    ]);
    const declared = { 'content-type': 'image/png', 'content-length': '1024' };

    assert.strictEqual(
      signedHeadersOf(url),
      'content-length;content-type;host',
    );
    assert.strictEqual(await acceptsPut(url, declared), true);
    assert.strictEqual(
      await acceptsPut(url, { ...declared, 'content-length': '1025' }),
      false,
    );
    assert.strictEqual(
      await acceptsPut(url, { ...declared, 'content-type': 'text/html' }),
      false,
    );
  });

  // 本文は置換後の大きさが署名時に分からないため、型だけを縛る。
  test('本文は型だけを署名し、SVG は画像として大きさも署名。', async () => {
    const [markdown, text, svg] = await signFiles([
      { name: 'a.md', size: 100, type: 'text/markdown' },
      { name: 'a.txt', size: 100, type: 'text/plain' },
      { name: 'a.svg', size: 100, type: 'image/svg+xml' },
    ]);

    assert.strictEqual(signedHeadersOf(markdown), 'content-type;host');
    assert.strictEqual(signedHeadersOf(text), 'content-type;host');
    assert.strictEqual(
      signedHeadersOf(svg),
      'content-length;content-type;host',
    );
    assert.strictEqual(
      await acceptsPut(markdown, { 'content-type': 'text/markdown' }),
      true,
    );
    assert.strictEqual(
      await acceptsPut(markdown, { 'content-type': 'image/png' }),
      false,
    );
  });
});

/** テストで使う本文のキー。 */
const contentKey = 'exp-7d/uploads/uuid-doc/content.md';

/** テストで使う画像のキー。 */
const imageKey = 'exp-7d/uploads/uuid-image/a.png';

/** R2 に保存済みのオブジェクトの属性。 */
interface StoredObject {
  size: number;
  contentType: string;
}

/** 登録のレート制限を避けるために、要求ごとに変える送信元の番号。 */
let clientNumber = 0;

/** 指定のオブジェクトを保存した R2 を前提に、画像 1 件を持つ文書を登録する。 */
async function commitWith(stored: {
  content?: StoredObject;
  image?: StoredObject;
}): Promise<{ status: number; saved: boolean }> {
  const objects: Record<string, StoredObject> = {
    [contentKey]: stored.content ?? { size: 100, contentType: 'text/markdown' },
    [imageKey]: stored.image ?? { size: 1024, contentType: 'image/png' },
  };
  let saved = false;
  const app = new Hono<AppEnv>();
  app.route('/api/documents', documentsRouter);

  const res = await app.request(
    '/api/documents',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'cf-connecting-ip': `192.0.2.${++clientNumber}`,
      },
      body: JSON.stringify({
        title: '照合の確認',
        contentR2Key: contentKey,
        attachments: [
          {
            id: 'att-1',
            fileName: 'a.png',
            fileSize: 1024,
            mimeType: 'image/png',
            r2Key: imageKey,
          },
        ],
        expiration: '7days',
      }),
    },
    {
      BUCKET: {
        head: async (key: string) => {
          const object = objects[key];
          return object
            ? {
                size: object.size,
                httpMetadata: { contentType: object.contentType },
              }
            : null;
        },
      },
      DB: {
        prepare: () => ({ bind: () => ({}) }),
        batch: async () => {
          saved = true;
          return [];
        },
      },
    },
  );

  return { status: res.status, saved };
}

describe('登録時の実体との照合', () => {
  test('申告より大きい画像は登録を拒否。', async () => {
    const result = await commitWith({
      image: { size: 1025, contentType: 'image/png' },
    });

    assert.deepStrictEqual(result, { status: 400, saved: false });
  });

  test('申告と一致する実体は登録に成功。', async () => {
    for (const content of [
      { size: MAX_SINGLE_FILE_SIZE, contentType: 'text/markdown' },
      { size: 1, contentType: 'text/markdown; charset=utf-8' },
      { size: 1, contentType: 'text/plain' },
    ]) {
      assert.deepStrictEqual(
        await commitWith({ content }),
        { status: 201, saved: true },
        JSON.stringify(content),
      );
    }
  });

  test('大きさか型が異なる画像は登録を拒否。', async () => {
    for (const image of [
      { size: 1023, contentType: 'image/png' },
      { size: 1024, contentType: 'image/svg+xml' },
      { size: 1024, contentType: 'text/html' },
    ]) {
      assert.deepStrictEqual(
        await commitWith({ image }),
        { status: 400, saved: false },
        JSON.stringify(image),
      );
    }
  });

  test('上限超過かテキスト以外の本文は登録を拒否。', async () => {
    for (const content of [
      { size: MAX_SINGLE_FILE_SIZE + 1, contentType: 'text/markdown' },
      { size: 100, contentType: 'text/html' },
      { size: 100, contentType: 'image/png' },
    ]) {
      assert.deepStrictEqual(
        await commitWith({ content }),
        { status: 400, saved: false },
        JSON.stringify(content),
      );
    }
  });
});

/** バインディングに該当が無い R2 を前提に、S3 互換 API で属性を取得する。 */
function headWithFallback() {
  return headR2Object(
    { head: async () => null } as unknown as R2Bucket,
    imageKey,
    {
      accountId: 'dummyaccount',
      accessKeyId: 'dummy',
      secretAccessKey: 'dummy',
    },
  );
}

describe('S3 互換 API で確認する実体の属性', () => {
  afterEach(() => {
    mock.restoreAll();
  });

  // 大きさが分からない応答を 0 バイトとみなすと、上限の検査を通る。
  test('大きさのヘッダーが無いか空の応答は、数値にならない大きさ。', async () => {
    for (const headers of [{}, { 'Content-Length': '' }]) {
      mock.method(
        globalThis,
        'fetch',
        async () => new Response(null, { headers }),
      );

      const object = await headWithFallback();

      assert.ok(Number.isNaN(object?.size), JSON.stringify(headers));
      mock.restoreAll();
    }
  });

  test('実体が無い応答は null。', async () => {
    mock.method(
      globalThis,
      'fetch',
      async () => new Response(null, { status: 404 }),
    );

    assert.strictEqual(await headWithFallback(), null);
  });

  test('型を持たないバインディングの実体は、型が未定義。', async () => {
    const object = await headR2Object(
      { head: async () => ({ size: 4 }) } as unknown as R2Bucket,
      imageKey,
    );

    assert.deepStrictEqual(object, { size: 4, contentType: undefined });
  });

  test('応答ヘッダーから大きさと型を取得。', async () => {
    mock.method(
      globalThis,
      'fetch',
      async () =>
        new Response(null, {
          headers: { 'Content-Length': '1024', 'Content-Type': 'image/png' },
        }),
    );

    const object = await headWithFallback();

    assert.deepStrictEqual(object, { size: 1024, contentType: 'image/png' });
  });
});
