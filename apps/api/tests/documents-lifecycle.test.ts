import assert from 'node:assert/strict';
import test, { afterEach, beforeEach, describe, mock } from 'node:test';
import { Hono } from 'hono';
import {
  documentRenewResponseSchema,
  documentResponseSchema,
  documentUpdateResponseSchema,
  generateCapabilityToken,
  hashToken,
  type AttachmentRecord,
  type DocumentDeleteResponse,
  type DocumentUpdateRequest,
  type z,
} from '@patto-md/shared';
import { documentsRouter } from '../src/routes/documents/index.ts';
import type { AppEnv, AuthenticatedDocument } from '../src/types.ts';
import { nextClientIp } from './helpers/request.ts';

/**
 * 応答の本文を、共有の応答スキーマで検証して返す。
 *
 * スキーマに無い項目が応答に含まれる場合も、形の食い違いとして失敗させる。
 * 型の宣言だけでは検出できない、API とクライアントの契約の食い違いを防ぐ。
 *
 * @param schema - 応答の形を定めた共有のスキーマ。
 * @param response - 検証する応答。
 * @returns スキーマを通した応答の本文。
 */
async function parseResponseBody<T extends z.ZodType>(
  schema: T,
  response: Response,
): Promise<z.output<T>> {
  const raw: unknown = await response.json();
  const parsed = schema.parse(raw);
  assert.deepStrictEqual(
    raw,
    parsed,
    '応答にスキーマ外の項目が含まれています。',
  );
  return parsed;
}

describe('ドキュメント更新・削除・再公開ライフサイクルAPI (documentsRouter)', () => {
  const dummySlug = 'AbCdEf123456';
  const validContentKey = 'temp/uploads/valid-uuid/content.md';
  const validImageKey = 'temp/uploads/valid-uuid/image.png';

  /** テスト用のモックドキュメントレコードを生成する。 */
  async function createFixtureDoc(
    overrides?: Partial<AuthenticatedDocument>,
  ): Promise<{
    doc: AuthenticatedDocument;
    editToken: string;
    modifyToken: string;
  }> {
    const editToken = generateCapabilityToken('edit');
    const modifyToken = generateCapabilityToken('modify');
    const [editTokenHash, modifyTokenHash] = await Promise.all([
      hashToken(editToken),
      hashToken(modifyToken),
    ]);

    const doc: AuthenticatedDocument = {
      id: dummySlug,
      title: '初期タイトル',
      description: '初期要約',
      content_r2_key: validContentKey,
      status: 'published',
      expires_at: '2026-11-05T00:00:00.000Z',
      edit_token_hash: editTokenHash,
      modify_token_hash: modifyTokenHash,
      owner_user_id: null,
      owner_provider: null,
      visibility: 'public',
      passcode_hash: null,
      created_at: '2026-10-30T00:00:00.000Z',
      updated_at: '2026-10-30T00:00:00.000Z',
      ...overrides,
    };

    return { doc, editToken, modifyToken };
  }

  /** テスト用 Hono アプリケーションを構築する。 */
  function buildTestApp(
    initialDoc: AuthenticatedDocument | null,
    existingR2Keys: string[] = [validContentKey, validImageKey],
    attachmentRecords: AttachmentRecord[] = [],
  ) {
    const doc = initialDoc ? { ...initialDoc } : null;
    const batchStatements: unknown[][] = [];
    const runStatements: Array<{ query: string; args: unknown[] }> = [];

    const mockDb = {
      prepare: (query: string) => ({
        bind: (...args: unknown[]) => ({
          first: async () => {
            if (
              query.includes('FROM documents') &&
              query.includes('WHERE id = ?')
            ) {
              return doc;
            }
            return null;
          },
          all: async () => ({ results: attachmentRecords }),
          run: async () => {
            runStatements.push({ query, args });
            if (
              query.includes('UPDATE documents') &&
              query.includes("status = 'deleted'")
            ) {
              if (doc) doc.status = 'deleted';
            }
            if (
              query.includes('UPDATE documents') &&
              query.includes("status = 'published',")
            ) {
              if (doc) {
                doc.status = 'published';
                doc.expires_at = args[0] as string | null;
              }
            }
            return { success: true, meta: { changes: 1 } };
          },
        }),
      }),
      batch: async (statements: Array<{ run: () => Promise<unknown> }>) => {
        batchStatements.push(statements);
        return Promise.all(statements.map((statement) => statement.run()));
      },
    };

    const keysSet = new Set(existingR2Keys);
    const mockBucket = {
      head: async (key: string) => {
        if (keysSet.has(key)) {
          return {
            key,
            size: 1024,
            httpMetadata: {
              contentType: key.endsWith('.md') ? 'text/markdown' : 'image/png',
            },
          };
        }
        return null;
      },
      get: async (key: string) =>
        keysSet.has(key) ? { body: '本文', text: async () => '本文' } : null,
      put: async () => {},
      delete: async () => {},
    };

    const app = new Hono<AppEnv>();
    app.use('*', async (c, next) => {
      c.env = {
        ...c.env,
        DB: mockDb as unknown as D1Database,
        BUCKET: mockBucket as unknown as R2Bucket,
      };
      await next();
    });

    app.route('/api/documents', documentsRouter);

    return {
      app,
      getDoc: () => doc,
      getBatchStatements: () => batchStatements,
      getRunStatements: () => runStatements,
    };
  }

  describe('GET /api/documents/:id (閲覧)', () => {
    // 固定データの有効期限 (2026-11-05) の手前に時刻を固定し、期限切れの判定が実行日に依存しないようにする。
    beforeEach(() => {
      mock.timers.enable({
        apis: ['Date'],
        now: new Date('2026-11-01T00:00:00.000Z'),
      });
    });

    afterEach(() => {
      mock.timers.reset();
    });

    /** 閲覧する添付のレコード。 */
    const attachmentRecord: AttachmentRecord = {
      id: '550e8400-e29b-41d4-a716-446655440000',
      document_id: dummySlug,
      file_name: 'image.png',
      file_size: 1024,
      mime_type: 'image/png',
      r2_key: validImageKey,
      created_at: '2026-10-30T00:00:00.000Z',
    };

    test('公開中の文書の応答が、応答のスキーマと一致すること。', async () => {
      const { doc } = await createFixtureDoc();
      const { app } = buildTestApp(doc, undefined, [attachmentRecord]);

      const res = await app.request(
        `http://localhost/api/documents/${dummySlug}`,
      );

      assert.strictEqual(res.status, 200);
      const body = await parseResponseBody(documentResponseSchema, res);
      assert.strictEqual(body.id, dummySlug);
      assert.strictEqual(body.status, 'published');
      assert.strictEqual(body.attachments.length, 1);
      assert.strictEqual(body.attachments[0]?.fileName, 'image.png');
    });

    for (const [expiration, prefix] of [
      ['1day', 'exp-1d/'],
      ['7days', 'exp-7d/'],
      ['30days', 'exp-30d/'],
      ['never', 'permanent/'],
    ] as const) {
      test(`本文のキーが ${expiration} のプレフィックスなら、作成日時と有効期限の差によらず、その種類を返すこと。`, async () => {
        // 作成の 6 日後の期限は、日時だけでは `7days` と推定される延長後の文書を表す。
        const contentKey = `${prefix}uploads/valid-uuid/content.md`;
        const { doc } = await createFixtureDoc({
          content_r2_key: contentKey,
          expires_at:
            expiration === 'never' ? null : '2026-11-05T00:00:00.000Z',
        });
        const { app } = buildTestApp(doc, [contentKey]);

        const res = await app.request(
          `http://localhost/api/documents/${dummySlug}`,
        );

        assert.strictEqual(res.status, 200);
        const body = await parseResponseBody(documentResponseSchema, res);
        assert.strictEqual(body.expiration, expiration);
      });
    }

    test('パスコード保護の未認証の 401 に含まれる文書の形が、応答のスキーマと一致すること。', async () => {
      const { doc } = await createFixtureDoc({ visibility: 'protected' });
      const { app } = buildTestApp(doc);

      const res = await app.request(
        `http://localhost/api/documents/${dummySlug}`,
      );

      assert.strictEqual(res.status, 401);
      const raw = (await res.json()) as { document: unknown };
      const body = documentResponseSchema.parse(raw.document);
      assert.deepStrictEqual(raw.document, body);
      assert.strictEqual(body.isProtected, true);
      assert.strictEqual(body.content, '');
    });
  });

  describe('PUT /api/documents/:id (本文・メタデータ更新)', () => {
    // 固定データの有効期限 (2026-11-05) の手前に時刻を固定し、期限切れの判定が実行日に依存しないようにする。
    beforeEach(() => {
      mock.timers.enable({
        apis: ['Date'],
        now: new Date('2026-11-01T00:00:00.000Z'),
      });
    });

    afterEach(() => {
      mock.timers.reset();
    });

    test('modifyToken で本文・タイトル・添付ファイルを正常に更新できること。', async () => {
      const { doc, modifyToken } = await createFixtureDoc();
      const { app, getBatchStatements } = buildTestApp(doc);

      const payload: DocumentUpdateRequest = {
        title: '更新後タイトル',
        description: '更新後要約',
        contentR2Key: validContentKey,
        attachments: [
          {
            id: '550e8400-e29b-41d4-a716-446655440000',
            fileName: 'image.png',
            fileSize: 1024,
            mimeType: 'image/png',
            r2Key: validImageKey,
          },
        ],
      };

      const res = await app.request(
        `http://localhost/api/documents/${dummySlug}`,
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${modifyToken}`,
          },
          body: JSON.stringify(payload),
        },
      );

      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.headers.get('Cache-Control'), 'no-store');

      const body = await parseResponseBody(documentUpdateResponseSchema, res);
      assert.strictEqual(body.id, dummySlug);
      assert.strictEqual(body.title, '更新後タイトル');
      assert.strictEqual(body.description, '更新後要約');
      assert.strictEqual(body.url, `/p/${dummySlug}`);
      assert.strictEqual(typeof body.updatedAt, 'string');

      assert.strictEqual(getBatchStatements().length, 1);
    });

    test('実体の照合に失敗した更新は 400 となり、保存しないこと。', async () => {
      const attachment = {
        id: '550e8400-e29b-41d4-a716-446655440000',
        fileName: 'image.png',
        fileSize: 1024,
        mimeType: 'image/png',
        r2Key: validImageKey,
      };
      const cases = [
        {
          // 画像のキーを本文に指定し、テキスト以外の本文にする。
          contentR2Key: validImageKey,
          attachments: [],
          message: /本文ファイルの大きさまたは形式が不正/,
        },
        {
          contentR2Key: validContentKey,
          attachments: [{ ...attachment, fileSize: 2048 }],
          message: /申告と一致しません/,
        },
        {
          contentR2Key: validContentKey,
          attachments: [{ ...attachment, mimeType: 'image/jpeg' }],
          message: /申告と一致しません/,
        },
      ];

      for (const [index, { message, ...payload }] of cases.entries()) {
        const { doc, modifyToken } = await createFixtureDoc();
        const { app, getBatchStatements } = buildTestApp(doc);

        const res = await app.request(
          `http://localhost/api/documents/${dummySlug}`,
          {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${modifyToken}`,
              // 更新のレート制限の枠を、他の検査と分ける。
              'cf-connecting-ip': `192.0.2.${index + 1}`,
            },
            body: JSON.stringify({ title: '更新後タイトル', ...payload }),
          },
        );

        assert.strictEqual(res.status, 400, String(index));
        const body = (await res.json()) as { error: { message: string } };
        assert.match(body.error.message, message);
        assert.strictEqual(getBatchStatements().length, 0, String(index));
      }
    });

    test('editToken でも包含関係により正常に更新できること。', async () => {
      const { doc, editToken } = await createFixtureDoc();
      const { app } = buildTestApp(doc);

      const payload: DocumentUpdateRequest = {
        title: '特権更新タイトル',
        contentR2Key: validContentKey,
        attachments: [],
      };

      const res = await app.request(
        `http://localhost/api/documents/${dummySlug}`,
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${editToken}`,
          },
          body: JSON.stringify(payload),
        },
      );

      assert.strictEqual(res.status, 200);
      const body = await parseResponseBody(documentUpdateResponseSchema, res);
      assert.strictEqual(body.title, '特権更新タイトル');
    });

    test('認証ヘッダー未指定時は 401 を返却すること。', async () => {
      const { doc } = await createFixtureDoc();
      const { app } = buildTestApp(doc);

      const res = await app.request(
        `http://localhost/api/documents/${dummySlug}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: '更新',
            contentR2Key: validContentKey,
          }),
        },
      );

      assert.strictEqual(res.status, 401);
    });

    test('R2 に実体が存在しないキーを指定した場合は 400 を返却すること。', async () => {
      const { doc, modifyToken } = await createFixtureDoc();
      const { app } = buildTestApp(doc, [validImageKey]);

      const payload: DocumentUpdateRequest = {
        title: '更新後タイトル',
        contentR2Key: 'temp/uploads/missing-uuid/content.md',
        attachments: [],
      };

      const res = await app.request(
        `http://localhost/api/documents/${dummySlug}`,
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${modifyToken}`,
          },
          body: JSON.stringify(payload),
        },
      );

      assert.strictEqual(res.status, 400);
      const body = (await res.json()) as { error: { message: string } };
      assert.strictEqual(
        body.error.message,
        '指定された本文ファイルがストレージ上に存在しません。',
      );
    });

    test('規約違反通報により凍結中 (suspended) のドキュメントは 403 で遮断すること。', async () => {
      const { doc, modifyToken } = await createFixtureDoc({
        status: 'suspended',
      });
      const { app } = buildTestApp(doc);

      const res = await app.request(
        `http://localhost/api/documents/${dummySlug}`,
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${modifyToken}`,
          },
          body: JSON.stringify({
            title: '凍結更新',
            contentR2Key: validContentKey,
            attachments: [],
          }),
        },
      );

      assert.strictEqual(res.status, 403);
      const body = (await res.json()) as {
        error: { message: string; details?: unknown };
      };
      assert.strictEqual(
        body.error.message,
        '規約違反の通報により凍結されています。',
      );
      // 凍結は、トークンが有効でも起きるため、トークンの無効を示す理由を持たない。
      assert.strictEqual(body.error.details, undefined);
    });

    describe('有効期限を過ぎた文書の更新', () => {
      const DAY_MS = 24 * 60 * 60 * 1000;

      /** 現在から指定の日数だけずらした日時 (ISO 8601) を返す。 */
      const daysFromNow = (days: number) =>
        new Date(Date.now() + days * DAY_MS).toISOString();

      /** 有効期限を指定した文書を、modify トークンで更新する。日数は、時刻の固定の後の現在から数える。 */
      async function updateWithExpiry(expiresAt: string | number | null) {
        const { doc, modifyToken } = await createFixtureDoc({
          expires_at:
            typeof expiresAt === 'number' ? daysFromNow(expiresAt) : expiresAt,
        });
        const { app, getBatchStatements } = buildTestApp(doc);
        const res = await app.request(
          `http://localhost/api/documents/${dummySlug}`,
          {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${modifyToken}`,
              // 更新の回数制限に、他のテストの要求を数えさせない。
              'cf-connecting-ip': nextClientIp(),
            },
            body: JSON.stringify({
              title: '期限の検査',
              contentR2Key: validContentKey,
              attachments: [],
            }),
          },
        );
        return { res, getBatchStatements };
      }

      for (const [name, expiresAt] of [
        ['猶予の期間内', -1],
        ['猶予も過ぎた', -30],
        ['日時が不正な', 'invalid-date'],
        ['日時が空文字の', ''],
      ] as const) {
        test(`${name}文書の更新は、403 で失敗し、何も保存しない。`, async () => {
          const { res, getBatchStatements } = await updateWithExpiry(expiresAt);

          assert.strictEqual(res.status, 403);
          const body = (await res.json()) as { error: { message: string } };
          assert.strictEqual(
            body.error.message,
            'このドキュメントは有効期限切れです。',
          );
          assert.strictEqual(getBatchStatements().length, 0);
        });
      }

      for (const [name, expiresAt] of [
        ['無期限', null],
        ['有効期限内', 1],
      ] as const) {
        test(`${name}の文書の更新に成功。`, async () => {
          const { res, getBatchStatements } = await updateWithExpiry(expiresAt);

          assert.strictEqual(res.status, 200);
          assert.strictEqual(getBatchStatements().length, 1);
        });
      }
    });
  });

  describe('DELETE /api/documents/:id (論理削除)', () => {
    test('editToken で正常に論理削除できること。', async () => {
      const { doc, editToken } = await createFixtureDoc();
      const { app, getDoc, getRunStatements } = buildTestApp(doc);

      const res = await app.request(
        `http://localhost/api/documents/${dummySlug}`,
        {
          method: 'DELETE',
          headers: {
            Authorization: `Bearer ${editToken}`,
          },
        },
      );

      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.headers.get('Cache-Control'), 'no-store');

      const body = (await res.json()) as DocumentDeleteResponse;
      assert.strictEqual(body.success, true);
      assert.strictEqual(body.id, dummySlug);

      assert.strictEqual(getDoc()?.status, 'deleted');
      assert.strictEqual(getRunStatements().length, 1);
    });

    test('modifyToken では削除権限がなく 403 を返却すること。', async () => {
      const { doc, modifyToken } = await createFixtureDoc();
      const { app, getDoc } = buildTestApp(doc);

      const res = await app.request(
        `http://localhost/api/documents/${dummySlug}`,
        {
          method: 'DELETE',
          headers: {
            Authorization: `Bearer ${modifyToken}`,
          },
        },
      );

      assert.strictEqual(res.status, 403);
      assert.strictEqual(getDoc()?.status, 'published');
    });

    test('凍結中 (suspended) のドキュメントであっても、特権 editToken 保持者は自主取り下げ (DELETE) が可能であること。', async () => {
      const { doc, editToken } = await createFixtureDoc({
        status: 'suspended',
      });
      const { app, getDoc } = buildTestApp(doc);

      const res = await app.request(
        `http://localhost/api/documents/${dummySlug}`,
        {
          method: 'DELETE',
          headers: {
            Authorization: `Bearer ${editToken}`,
          },
        },
      );

      assert.strictEqual(res.status, 200);
      assert.strictEqual(getDoc()?.status, 'deleted');
    });
  });

  describe('POST /api/documents/:id/renew (再公開・有効期限延長)', () => {
    test('editToken で有効期限を延長して再公開できること。', async () => {
      const { doc, editToken } = await createFixtureDoc({
        expires_at: '2026-10-01T00:00:00.000Z', // 過去日付
      });
      const { app, getDoc, getRunStatements } = buildTestApp(doc);

      const res = await app.request(
        `http://localhost/api/documents/${dummySlug}/renew`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${editToken}`,
          },
          body: JSON.stringify({
            expiration: '30days',
          }),
        },
      );

      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.headers.get('Cache-Control'), 'no-store');

      const body = await parseResponseBody(documentRenewResponseSchema, res);
      assert.strictEqual(body.id, dummySlug);
      assert.strictEqual(body.url, `/p/${dummySlug}`);
      assert.strictEqual(typeof body.expiresAt, 'string');
      assert.strictEqual(typeof body.updatedAt, 'string');

      assert.strictEqual(getDoc()?.status, 'published');
      assert.strictEqual(getRunStatements().length, 1);
    });

    test('無期限 (never) への更新ができること。', async () => {
      const { doc, editToken } = await createFixtureDoc({
        owner_user_id: 'owner',
        owner_provider: 'github',
      });
      const { app, getDoc } = buildTestApp(doc);

      const res = await app.request(
        `http://localhost/api/documents/${dummySlug}/renew`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${editToken}`,
          },
          body: JSON.stringify({
            expiration: 'never',
          }),
        },
      );

      assert.strictEqual(res.status, 200);
      const body = await parseResponseBody(documentRenewResponseSchema, res);
      assert.strictEqual(body.expiresAt, null);
      assert.strictEqual(getDoc()?.expires_at, null);
    });

    // 匿名の文書を無期限にすると、R2 のライフサイクルで消えない文書を誰でも作れる。
    test('所有者のいない文書の無期限への延長は 403 で拒否し、D1 を変更しない。', async () => {
      const { doc, editToken } = await createFixtureDoc();
      const { app, getDoc, getBatchStatements, getRunStatements } =
        buildTestApp(doc);

      const res = await app.request(
        `http://localhost/api/documents/${dummySlug}/renew`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${editToken}`,
            // 同じスイートの再公開のレート制限を消費しないように、送信元を分ける。
            'cf-connecting-ip': '192.0.2.200',
          },
          body: JSON.stringify({
            expiration: 'never',
          }),
        },
      );

      assert.strictEqual(res.status, 403);
      const body = (await res.json()) as { error: { message: string } };
      assert.match(body.error.message, /アカウントに保存/);
      assert.strictEqual(getDoc()?.expires_at, doc.expires_at);
      assert.strictEqual(getBatchStatements().length, 0);
      assert.strictEqual(getRunStatements().length, 0);
    });

    test('modifyToken では延長権限がなく 403 を返却すること。', async () => {
      const { doc, modifyToken } = await createFixtureDoc();
      const { app } = buildTestApp(doc);

      const res = await app.request(
        `http://localhost/api/documents/${dummySlug}/renew`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${modifyToken}`,
          },
          body: JSON.stringify({
            expiration: '7days',
          }),
        },
      );

      assert.strictEqual(res.status, 403);
    });

    test('無効な有効期限プリセットでは 400 を返却すること。', async () => {
      const { doc, editToken } = await createFixtureDoc();
      const { app } = buildTestApp(doc);

      const res = await app.request(
        `http://localhost/api/documents/${dummySlug}/renew`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${editToken}`,
          },
          body: JSON.stringify({
            expiration: 'invalid-preset',
          }),
        },
      );

      assert.strictEqual(res.status, 400);
    });

    test('凍結中 (suspended) のドキュメントは 403 で遮断すること。', async () => {
      const { doc, editToken } = await createFixtureDoc({
        status: 'suspended',
      });
      const { app } = buildTestApp(doc);

      const res = await app.request(
        `http://localhost/api/documents/${dummySlug}/renew`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${editToken}`,
          },
          body: JSON.stringify({
            expiration: '7days',
          }),
        },
      );

      assert.strictEqual(res.status, 403);
    });
  });
});
