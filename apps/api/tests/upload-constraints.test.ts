import assert from 'node:assert/strict';
import test, { afterEach, describe, mock } from 'node:test';
import {
  ALLOWED_IMAGE_MIME_TYPES,
  AUTH_SESSION_COOKIE_NAME,
  documentAttachmentCommitSchema,
  documentCommitRequestSchema,
  documentUpdateRequestSchema,
  EXPIRATION_PRESETS,
  type ExpirationPreset,
  generatePlaceholderR2Key,
  MAX_ATTACHMENTS_PER_DOCUMENT,
  MAX_SINGLE_FILE_SIZE,
  MAX_TOTAL_FILE_SIZE,
  TURNSTILE_TOKEN_HEADER,
  type UploadSignResponse,
} from '@patto-md/shared';
import { AwsV4Signer } from 'aws4fetch';
import { Hono } from 'hono';
import { headR2Object } from '../src/lib/storage/r2.ts';
import { createSessionToken } from '../src/lib/auth/session.ts';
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

/** セッションの署名に使う秘密鍵。 */
const JWT_SECRET = 'test-jwt-secret';

/** ログイン中の利用者のセッションの Cookie を返す。 */
async function sessionCookie(): Promise<Record<string, string>> {
  const { token } = await createSessionToken(
    {
      provider: 'github',
      providerUserId: 'owner',
      username: 'owner',
      avatarUrl: null,
    },
    JWT_SECRET,
  );
  return { Cookie: `${AUTH_SESSION_COOKIE_NAME}=${token}` };
}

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

/** 署名の要求で申告するファイル。 */
type SignFile = { name: string; size: number; type: string };

/** 署名のレート制限を避けるために、要求ごとに変える送信元の番号。 */
let signClientNumber = 0;

/** 署名発行 API を呼び、応答をそのまま返す。 */
async function postSign(
  files: SignFile[],
  expiration?: ExpirationPreset,
  headers: Record<string, string> = {},
): Promise<Response> {
  // ボット検証の通信を差し替える。外部へは送らない。
  // 同じテストで複数回呼ぶと差し替えが重なり、`mock.restoreAll()` で元に戻らないため、先に戻す。
  mock.restoreAll();
  mock.method(globalThis, 'fetch', async () =>
    Response.json({ success: true }),
  );
  const app = new Hono<AppEnv>();
  app.route('/api/upload', uploadRouter);

  return app.request(
    '/api/upload/sign',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'cf-connecting-ip': `198.51.100.${++signClientNumber}`,
        [TURNSTILE_TOKEN_HEADER]: 'dummy',
        ...headers,
      },
      body: JSON.stringify({ files, expiration }),
    },
    { ...signingEnv, TURNSTILE_SECRET_KEY: 'dummy', JWT_SECRET },
  );
}

/** 署名発行 API を呼び、ファイルごとの発行結果を返す。 */
async function requestSign(
  files: SignFile[],
  expiration?: ExpirationPreset,
  headers: Record<string, string> = {},
): Promise<UploadSignResponse['files']> {
  const res = await postSign(files, expiration, headers);
  assert.strictEqual(res.status, 200);
  const body = (await res.json()) as UploadSignResponse;
  return body.files;
}

/** 署名発行 API を呼び、ファイルごとの署名付き URL を返す。 */
async function signFiles(files: SignFile[]): Promise<string[]> {
  return (await requestSign(files)).map((file) => file.uploadUrl);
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
    const declared = {
      'content-type': 'image/png',
      'content-length': '1024',
      'if-none-match': '*',
    };

    assert.strictEqual(
      signedHeadersOf(url),
      'content-length;content-type;host;if-none-match',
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

  // クライアントは、発行された ID を添付の ID としてそのまま登録する。
  test('発行した ID とキーは、添付の登録の検査に成功。', async () => {
    const [signed] = await requestSign([
      { name: 'a.png', size: 1024, type: 'image/png' },
    ]);

    const result = documentAttachmentCommitSchema.safeParse({
      id: signed.fileId,
      fileName: signed.fileName,
      fileSize: 1024,
      mimeType: 'image/png',
      r2Key: signed.r2Key,
    });

    assert.strictEqual(result.success, true, signed.fileId);
  });

  // クライアントは画像の URL を置換した後の大きさを申告するため、本文も大きさを縛る。
  test('本文も、申告した型と大きさの PUT だけに一致。', async () => {
    const [markdown] = await signFiles([
      { name: 'a.md', size: 100, type: 'text/markdown' },
    ]);
    const [text] = await signFiles([
      { name: 'a.txt', size: 100, type: 'text/plain' },
    ]);
    const declared = {
      'content-type': 'text/markdown',
      'content-length': '100',
      'if-none-match': '*',
    };

    assert.strictEqual(
      signedHeadersOf(markdown),
      'content-length;content-type;host;if-none-match',
    );
    assert.strictEqual(
      signedHeadersOf(text),
      'content-length;content-type;host;if-none-match',
    );
    assert.strictEqual(await acceptsPut(markdown, declared), true);
    assert.strictEqual(
      await acceptsPut(markdown, { ...declared, 'content-length': '101' }),
      false,
    );
    assert.strictEqual(
      await acceptsPut(markdown, { ...declared, 'content-type': 'image/png' }),
      false,
    );
  });

  // 署名 URL の有効期限の間に同じキーへ PUT し直し、登録の検査の後に中身を差し替えられないように、
  // オブジェクトが無い場合に限って書き込ませる。
  test('既存のオブジェクトへの上書きを禁じる条件 (If-None-Match: *) の PUT だけに一致。', async () => {
    const [url] = await signFiles([
      { name: 'a.md', size: 100, type: 'text/markdown' },
    ]);
    const declared = {
      'content-type': 'text/markdown',
      'content-length': '100',
      'if-none-match': '*',
    };
    const { 'if-none-match': _omitted, ...unconditional } = declared;

    assert.strictEqual(await acceptsPut(url, declared), true);
    assert.strictEqual(await acceptsPut(url, unconditional), false);
    assert.strictEqual(
      await acceptsPut(url, { ...declared, 'if-none-match': '"etag"' }),
      false,
    );
  });

  // クライアントは、署名の前に仮のキーで本文を置換して大きさを申告する。
  // 長さが食い違うと、本文の PUT が署名の大きさと合わずに拒否される。
  test('発行するキーは、仮のキーと同じ長さ。', async () => {
    // 無期限の署名はログインした利用者に限るため、セッションを付ける。
    const headers = await sessionCookie();
    for (const expiration of [...EXPIRATION_PRESETS, undefined]) {
      const files: SignFile[] = [
        { name: '図 1.png', size: 1, type: 'image/png' },
        { name: 'a#b+c.md', size: 1, type: 'text/markdown' },
      ];
      const signed = await requestSign(files, expiration, headers);

      signed.forEach((item, index) => {
        assert.strictEqual(
          item.r2Key.length,
          generatePlaceholderR2Key(files[index].name, expiration).length,
          `${expiration}: ${item.r2Key}`,
        );
      });
    }
  });
});

/** 指定の件数の画像を申告する。 */
function imagesOf(count: number): SignFile[] {
  return Array.from({ length: count }, (_, index) => ({
    name: `${index}.png`,
    size: 1,
    type: 'image/png',
  }));
}

/** 署名の検証に失敗した応答から、ファイル一覧に対する理由を返す。 */
async function fileErrorsOf(res: Response): Promise<string[] | undefined> {
  const body = (await res.json()) as {
    error: { details: { fieldErrors: { files?: string[] } } };
  };
  return body.error.details.fieldErrors.files;
}

/** 本文を申告する。 */
const markdownFile: SignFile = { name: 'a.md', size: 1, type: 'text/markdown' };

describe('無期限の署名', () => {
  afterEach(() => {
    mock.restoreAll();
  });

  // 匿名で無期限の URL を発行すると、登録しないままライフサイクルで消えないオブジェクトを置ける。
  test('匿名の無期限の署名は 403 で拒否し、URL を発行しない。', async () => {
    const res = await postSign([markdownFile], 'never');

    assert.strictEqual(res.status, 403);
    const body = (await res.json()) as {
      files?: unknown;
      error: { message: string };
    };
    assert.strictEqual(body.files, undefined);
    assert.match(body.error.message, /ログインが必要/);
  });

  test('検証できないセッションの Cookie による無期限の署名は 403 で拒否。', async () => {
    const res = await postSign([markdownFile], 'never', {
      Cookie: `${AUTH_SESSION_COOKIE_NAME}=invalid`,
    });

    assert.strictEqual(res.status, 403);
  });

  test('ログイン中の無期限の署名は、無期限のキーの発行に成功。', async () => {
    const [signed] = await requestSign(
      [markdownFile],
      'never',
      await sessionCookie(),
    );

    assert.match(signed.r2Key, /^permanent\/uploads\//);
  });

  test('匿名でも有期の署名は成功。', async () => {
    const [signed] = await requestSign([markdownFile], '30days');

    assert.match(signed.r2Key, /^exp-30d\/uploads\//);
  });
});

describe('1 回の署名で発行する件数', () => {
  afterEach(() => {
    mock.restoreAll();
  });

  test('本文 1 件と添付の上限の件数の画像は、署名に成功。', async () => {
    const res = await postSign([
      markdownFile,
      ...imagesOf(MAX_ATTACHMENTS_PER_DOCUMENT),
    ]);

    assert.strictEqual(res.status, 200);
    const body = (await res.json()) as UploadSignResponse;
    assert.strictEqual(body.files.length, MAX_ATTACHMENTS_PER_DOCUMENT + 1);
  });

  test('添付の上限を超える件数の画像は、本文の有無によらず署名を拒否。', async () => {
    for (const files of [
      imagesOf(MAX_ATTACHMENTS_PER_DOCUMENT + 1),
      [markdownFile, ...imagesOf(MAX_ATTACHMENTS_PER_DOCUMENT + 1)],
    ]) {
      const res = await postSign(files);

      assert.strictEqual(res.status, 400, `${files.length} 件`);
      assert.deepStrictEqual(await fileErrorsOf(res), [
        `画像は${MAX_ATTACHMENTS_PER_DOCUMENT}件までです。`,
      ]);
    }
  });

  // 本文は文書 1 件に 1 つのため、1 回の検証で複数の文書の本文を得られないようにする。
  test('本文を 2 件含む要求は、署名を拒否。', async () => {
    for (const second of [
      markdownFile,
      { name: 'b.txt', size: 1, type: 'text/plain' },
    ]) {
      const res = await postSign([markdownFile, second]);

      assert.strictEqual(res.status, 400, second.name);
      assert.deepStrictEqual(await fileErrorsOf(res), [
        '本文のファイルは1件までです。',
      ]);
    }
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
  /** 添付の申告の型。 */
  declaredType?: string;
  /** D1 の書き込みの失敗。 */
  writeError?: () => Error;
  /** 応答の本文の検査。 */
  inspectBody?: (body: unknown) => void;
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
            id: '550e8400-e29b-41d4-a716-446655440000',
            fileName: 'a.png',
            fileSize: 1024,
            mimeType: stored.declaredType ?? 'image/png',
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
          if (stored.writeError) {
            throw stored.writeError();
          }
          saved = true;
          return [];
        },
      },
    },
  );

  stored.inspectBody?.(await res.json());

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

  // 申告と実体が一致していても、型の検査で拒否する。
  test('テキストの型の添付は登録を拒否。', async () => {
    const result = await commitWith({
      image: { size: 1024, contentType: 'text/plain' },
      declaredType: 'text/plain',
    });

    assert.deepStrictEqual(result, { status: 400, saved: false });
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

describe('登録時の添付 ID の重複', () => {
  // 添付 ID はクライアントの指定のため、Slug を採番し直しても解消しない。
  test('再試行せず 409。', async () => {
    let attempts = 0;
    let body: unknown;

    const result = await commitWith({
      inspectBody: (value) => {
        body = value;
      },
      writeError: () => {
        attempts++;
        return new Error(
          'D1_ERROR: UNIQUE constraint failed: attachments.id: SQLITE_CONSTRAINT',
        );
      },
    });

    assert.deepStrictEqual(
      { status: result.status, attempts },
      { status: 409, attempts: 1 },
    );
    assert.deepStrictEqual(body, {
      error: { message: '添付ファイルのIDが重複しています。' },
    });
  });
});

/** 検査を通る添付 1 件。 */
const validAttachment = {
  id: '550e8400-e29b-41d4-a716-446655440000',
  fileName: 'a.png',
  fileSize: 1024,
  mimeType: 'image/png',
  r2Key: imageKey,
};

/** 登録と更新の両方のスキーマが、指定の添付一覧を受け付けるかを返す。 */
function acceptsAttachments(attachments: unknown[]): boolean[] {
  const base = { title: '検査の確認', contentR2Key: contentKey, attachments };
  return [
    documentCommitRequestSchema.safeParse({ ...base, expiration: '7days' })
      .success,
    documentUpdateRequestSchema.safeParse(base).success,
  ];
}

/** 指定の件数の、ID が重複しない添付一覧を返す。 */
function attachmentsOf(count: number, fileSize = 1024) {
  return Array.from({ length: count }, (_, index) => ({
    ...validAttachment,
    id: `550e8400-e29b-41d4-a716-${String(index).padStart(12, '0')}`,
    fileSize,
  }));
}

describe('登録と更新の添付の検査', () => {
  const accepted = [true, true];
  const rejected = [false, false];

  test('添付は 50 件まで受け付け、51 件は拒否。', () => {
    assert.deepStrictEqual(acceptsAttachments(attachmentsOf(50)), accepted);
    assert.deepStrictEqual(acceptsAttachments(attachmentsOf(51)), rejected);
  });

  test('合計サイズは上限まで受け付け、1 バイトの超過は拒否。', () => {
    const full = attachmentsOf(
      MAX_TOTAL_FILE_SIZE / MAX_SINGLE_FILE_SIZE,
      MAX_SINGLE_FILE_SIZE,
    );

    assert.deepStrictEqual(acceptsAttachments(full), accepted);
    assert.deepStrictEqual(
      acceptsAttachments([...full, { ...validAttachment, fileSize: 1 }]),
      rejected,
    );
  });

  test('添付の型は画像に限定。', () => {
    for (const mimeType of ALLOWED_IMAGE_MIME_TYPES) {
      assert.deepStrictEqual(
        acceptsAttachments([{ ...validAttachment, mimeType }]),
        accepted,
        mimeType,
      );
    }
    for (const mimeType of [
      'text/html',
      'text/markdown',
      'text/plain',
      'image/png; charset=utf-8',
      'IMAGE/PNG',
    ]) {
      assert.deepStrictEqual(
        acceptsAttachments([{ ...validAttachment, mimeType }]),
        rejected,
        mimeType,
      );
    }
  });

  test('UUID の形式でない添付 ID は拒否。', () => {
    for (const id of [
      '',
      'att-1',
      '550e8400e29b41d4a716446655440000',
      `${validAttachment.id}0`,
    ]) {
      assert.deepStrictEqual(
        acceptsAttachments([{ ...validAttachment, id }]),
        rejected,
        JSON.stringify(id),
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
    for (const headers of [{}, { 'Content-Length': '' }] as Array<
      Record<string, string>
    >) {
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
