/**
 * 版の履歴の閲覧 (`GET /:id/revisions` と `GET /:id/revisions/:rev`) のルーター。
 */

import {
  calculateGraceCutoff,
  RATE_LIMIT_DOCUMENT_VIEW_LIMIT,
  RATE_LIMIT_DOCUMENT_VIEW_WINDOW_SECONDS,
  type DocumentRevisionDetailResponse,
  type DocumentRevisionListResponse,
  type DocumentRevisionSource,
  SLUG_PATTERN,
  documentRevisionNumberParamSchema,
} from '@patto-md/shared';
import { Hono, type Context } from 'hono';
import {
  calculateAssetCacheControl,
  calculateDocumentCacheControl,
} from '../../lib/http/cache.ts';
import {
  resolveDocumentViewAccess,
  type DocumentViewAccess,
  type DocumentViewTarget,
} from '../../lib/documents/document-view-access.ts';
import {
  getR2Text,
  readR2ObjectText,
  resolveR2FallbackCredentials,
} from '../../lib/storage/r2.ts';
import { hasCloudflareClientIp } from '../../lib/http/client-ip.ts';
import { createRateLimitMiddleware } from '../../middlewares/rate-limit.ts';
import type { AppEnv } from '../../types.ts';

export const revisionsRouter = new Hono<AppEnv>();

/** リビジョン一覧の問い合わせが返す行。 */
interface RevisionListRow {
  revision_number: number;
  title: string;
  created_at: string;
  created_by_user_id: string | null;
  created_via: DocumentRevisionSource;
}

/** 指定のリビジョンの問い合わせが返す行。 */
interface RevisionDetailRow extends RevisionListRow {
  content_r2_key: string;
}

/**
 * リビジョンの取得に、IP 単位のレートリミットを適用する。
 * 文書の閲覧と同じく、`cf-connecting-ip` を持つ要求 (API の直接の呼び出し) だけを数える。
 */
revisionsRouter.get(
  '/:id/revisions/:rev?',
  createRateLimitMiddleware({
    action: 'document-revision-view',
    limit: RATE_LIMIT_DOCUMENT_VIEW_LIMIT,
    windowSeconds: RATE_LIMIT_DOCUMENT_VIEW_WINDOW_SECONDS,
    skip: (c) => !hasCloudflareClientIp(c),
  }),
);

/**
 * リビジョンを閲覧できる文書かを確かめる。
 *
 * 文書の本文を閲覧できる要求に限り、リビジョンも閲覧できる。判定は文書の詳細の取得と同じ規則で行う。
 * 閲覧できない場合は、応答を返す。文書の詳細と違い、パスコード保護の応答に文書の情報は含めない。
 *
 * @param c - 要求のコンテキスト。
 * @returns 閲覧できる場合は、文書と、閲覧の判定の結果。閲覧できない場合は、返す応答。
 */
async function authorizeRevisionView(c: Context<AppEnv>): Promise<
  | {
      doc: DocumentViewTarget & { revisions_enabled: number };
      access: Extract<DocumentViewAccess, { status: 'granted' }>;
      now: Date;
    }
  | { response: Response }
> {
  const id = c.req.param('id') ?? '';
  const notFound = () => {
    c.header('Cache-Control', 'no-store');
    return {
      response: c.json(
        { error: { message: 'ドキュメントが見つかりません。' } },
        404,
      ),
    };
  };

  // Slug形式の事前検証(不正リクエストによるD1クォータ消費を防止)。
  if (!SLUG_PATTERN.test(id)) {
    return notFound();
  }

  const now = new Date();
  let doc: (DocumentViewTarget & { revisions_enabled: number }) | null = null;
  try {
    doc = await c.env.DB.prepare(
      `SELECT
        id,
        visibility,
        passcode_hash,
        edit_token_hash,
        modify_token_hash,
        owner_user_id,
        owner_provider,
        folder_id,
        expires_at,
        revisions_enabled
      FROM documents
      WHERE id = ?
        AND status = 'published'
        AND (expires_at IS NULL OR expires_at > ?)
      LIMIT 1`,
    )
      .bind(id, calculateGraceCutoff(now))
      .first<DocumentViewTarget & { revisions_enabled: number }>();
  } catch (error) {
    console.error('D1ドキュメントメタデータ取得エラー:', error);
    return {
      response: c.json(
        { error: { message: 'データベースの参照に失敗しました。' } },
        500,
      ),
    };
  }
  if (!doc) {
    return notFound();
  }

  const access = await resolveDocumentViewAccess(c, doc, now);
  switch (access.status) {
    case 'granted':
      return { doc, access, now };
    case 'not-found':
      return notFound();
    case 'lookup-error':
      return {
        response: c.json(
          { error: { message: 'データベースの参照に失敗しました。' } },
          500,
        ),
      };
    case 'folder-protected':
      c.header('Cache-Control', 'private, no-cache, no-store');
      return {
        response: c.json(
          {
            error: {
              message:
                'このドキュメントはパスコードで保護されたフォルダにあります。',
            },
          },
          401,
        ),
      };
    case 'document-protected':
      c.header('Cache-Control', 'private, no-cache, no-store');
      return {
        response: c.json(
          {
            error: {
              message: 'このドキュメントはパスコードで保護されています。',
            },
          },
          401,
        ),
      };
  }
}

/**
 * リビジョンの応答に付ける `Cache-Control` を設定する。
 *
 * パスコード保護の文書とフォルダ、認証ヘッダー付きの要求、有効期限を過ぎた文書は、
 * エッジキャッシュの混入を防ぐため、共有キャッシュに載せない。
 * それ以外は、文書の有効期限を超えて配信されないように、有効期限で切り詰めた値にする。
 *
 * @param c - 要求のコンテキスト。
 * @param doc - 文書。
 * @param access - 閲覧の判定の結果。
 * @param now - 現在日時。
 * @param kind - 一覧 (更新で変わる) か、本文 (番号ごとに不変) か。
 */
function setRevisionCacheControl(
  c: Context<AppEnv>,
  doc: DocumentViewTarget,
  access: Extract<DocumentViewAccess, { status: 'granted' }>,
  now: Date,
  kind: 'list' | 'detail',
) {
  if (
    doc.visibility === 'protected' ||
    access.protectedFolder ||
    access.bearerToken ||
    access.isExpired
  ) {
    c.header('Cache-Control', 'private, no-cache, no-store');
    c.header('Vary', 'Accept-Encoding, Authorization');
    return;
  }
  // 過去の版の本文は変わらないが、削除や凍結を反映するため、長く保持させない。
  c.header(
    'Cache-Control',
    kind === 'list'
      ? calculateDocumentCacheControl(doc.expires_at, now)
      : calculateAssetCacheControl(doc.expires_at, now),
  );
}

/**
 * リビジョン一覧の取得エンドポイント(`GET /api/documents/:id/revisions`)。
 *
 * 文書を更新するたびに残る、置き換えられた版の一覧を、新しい版から順に返す。本文は含めない。
 * 文書の本文を閲覧できる要求に限り、取得できる。判定は文書の詳細の取得と同じ規則で行い、
 * パスコード保護の文書やフォルダには、閲覧の認証 (特権トークン、閲覧トークン、所有者) を要する。
 * 利用者の識別子は返さず、更新者が利用者かトークンのみかと、更新の経路 (`api` または `mcp`) を返す。
 */
revisionsRouter.get('/:id/revisions', async (c) => {
  const authorized = await authorizeRevisionView(c);
  if ('response' in authorized) {
    return authorized.response;
  }
  const { doc, access, now } = authorized;

  let rows: RevisionListRow[] = [];
  try {
    const result = await c.env.DB.prepare(
      `SELECT revision_number, title, created_at, created_by_user_id, created_via
      FROM document_revisions
      WHERE document_id = ?
      ORDER BY revision_number DESC`,
    )
      .bind(doc.id)
      .all<RevisionListRow>();
    // 無効にした文書は、履歴の削除が途中で止まって行が残っていても返さない。
    rows = doc.revisions_enabled === 1 ? (result.results ?? []) : [];
  } catch (error) {
    console.error('D1リビジョン一覧取得エラー:', error);
    return c.json(
      { error: { message: 'リビジョンの参照に失敗しました。' } },
      500,
    );
  }

  setRevisionCacheControl(c, doc, access, now, 'list');
  const responsePayload: DocumentRevisionListResponse = {
    enabled: doc.revisions_enabled === 1,
    items: rows.map((row) => ({
      revisionNumber: row.revision_number,
      title: row.title,
      createdAt: row.created_at,
      createdByKind: row.created_by_user_id ? 'user' : 'token',
      createdVia: row.created_via,
    })),
  };
  return c.json(responsePayload, 200);
});

/**
 * 指定したリビジョンの本文の取得エンドポイント(`GET /api/documents/:id/revisions/:rev`)。
 *
 * 置き換えられた版のタイトルと Markdown 本文を返す。閲覧の規則は、一覧と同じ。
 * 番号の形式が不正な場合は 400、該当のリビジョンが無い場合、または本文の実体が失われている場合は 404 を返す。
 * 本文中の画像の URL は、更新の時点のまま返す。
 */
revisionsRouter.get('/:id/revisions/:rev', async (c) => {
  const authorized = await authorizeRevisionView(c);
  if ('response' in authorized) {
    return authorized.response;
  }
  const { doc, access, now } = authorized;

  const revisionNumber = documentRevisionNumberParamSchema.safeParse(
    c.req.param('rev'),
  );
  if (!revisionNumber.success) {
    c.header('Cache-Control', 'no-store');
    return c.json(
      { error: { message: 'リビジョン番号の形式が不正です。' } },
      400,
    );
  }

  const notFound = () => {
    c.header('Cache-Control', 'no-store');
    return c.json({ error: { message: 'リビジョンが見つかりません。' } }, 404);
  };
  if (doc.revisions_enabled !== 1) {
    return notFound();
  }

  let row: RevisionDetailRow | null = null;
  try {
    row = await c.env.DB.prepare(
      `SELECT revision_number, title, content_r2_key, created_at,
        created_by_user_id, created_via
      FROM document_revisions
      WHERE document_id = ? AND revision_number = ?`,
    )
      .bind(doc.id, revisionNumber.data)
      .first<RevisionDetailRow>();
  } catch (error) {
    console.error('D1リビジョン取得エラー:', error);
    return c.json(
      { error: { message: 'リビジョンの参照に失敗しました。' } },
      500,
    );
  }
  if (!row) {
    return notFound();
  }

  let content: string | null = null;
  try {
    // 読み取りの失敗を欠落と扱わないように、バインディングの例外はそのまま送出させる。
    const object = await c.env.BUCKET.get(row.content_r2_key);
    content = object
      ? await readR2ObjectText(row.content_r2_key, object)
      : await getR2Text(
          c.env.BUCKET,
          row.content_r2_key,
          resolveR2FallbackCredentials(c.env),
        );
  } catch (error) {
    console.error('R2リビジョン本文読み込みエラー:', error);
    return c.json(
      { error: { message: 'リビジョンの本文の読み込みに失敗しました。' } },
      500,
    );
  }
  if (content === null) {
    console.error(`R2オブジェクト欠落エラー: ${row.content_r2_key}`);
    return notFound();
  }

  setRevisionCacheControl(c, doc, access, now, 'detail');
  const responsePayload: DocumentRevisionDetailResponse = {
    revisionNumber: row.revision_number,
    title: row.title,
    createdAt: row.created_at,
    createdByKind: row.created_by_user_id ? 'user' : 'token',
    createdVia: row.created_via,
    content,
  };
  return c.json(responsePayload, 200);
});
