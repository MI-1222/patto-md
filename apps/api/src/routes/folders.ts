/** フォルダの作成、取得、更新、削除、別名の管理 API。 */

import {
  CAPABILITY_TOKEN_PATTERN,
  type DocumentVerifyPasscodeResponse,
  type FolderCreateResponse,
  type FolderDeleteResponse,
  type FolderListResponse,
  type FolderRecord,
  type FolderResolveResponse,
  RATE_LIMIT_DOCUMENT_LIST_LIMIT,
  RATE_LIMIT_DOCUMENT_LIST_WINDOW_SECONDS,
  RATE_LIMIT_DOCUMENT_VIEW_LIMIT,
  RATE_LIMIT_DOCUMENT_VIEW_WINDOW_SECONDS,
  RATE_LIMIT_FOLDER_CREATE_LIMIT,
  RATE_LIMIT_FOLDER_CREATE_WINDOW_SECONDS,
  RATE_LIMIT_FOLDER_UPDATE_LIMIT,
  RATE_LIMIT_FOLDER_UPDATE_WINDOW_SECONDS,
  RATE_LIMIT_VERIFY_PASSCODE_LIMIT,
  RATE_LIMIT_VERIFY_PASSCODE_WINDOW_SECONDS,
  documentVerifyPasscodeRequestSchema,
  folderAliasCreateRequestSchema,
  folderCreateRequestSchema,
  folderUpdateRequestSchema,
  validateFolderSlug,
  verifyTokenHash,
  z,
} from '@patto-md/shared';
import { Hono, type Context } from 'hono';
import { extractBearerToken } from '../lib/auth.ts';
import {
  addFolderAlias,
  createFolder,
  deleteFolder,
  findFolderBySlug,
  FolderAliasLimitError,
  FolderLimitError,
  FolderNotEmptyError,
  FolderNotFoundError,
  FolderPasscodeRequiredError,
  FolderSlugTakenError,
  FolderStaleError,
  listFolderAliases,
  listFolders,
  removeFolderAlias,
  toFolderResponse,
  updateFolder,
  type FolderOwner,
} from '../lib/folder-store.ts';
import { verifyPasscode } from '../lib/passcode.ts';
import { isPat, parseUserId } from '../lib/pat.ts';
import { getRateLimitIpKey, hasCloudflareClientIp } from '../lib/rate-limit.ts';
import {
  createPatUserRateLimitMiddleware,
  resolvePatAuth,
} from '../middlewares/pat-auth.ts';
import { createRateLimitMiddleware } from '../middlewares/rate-limit.ts';
import { resolveSessionUser } from '../middlewares/session.ts';
import {
  buildFolderPasscodeSetCookieHeader,
  createViewToken,
  extractFolderViewTokenFromCookie,
  getFolderViewSubject,
  resolveViewTokenSecret,
  verifyViewToken,
} from '../lib/view-token.ts';
import type { AppEnv } from '../types.ts';

/** フォルダ関連のサブルーター。 */
export const foldersRouter = new Hono<AppEnv>();

/** JSON のエラー応答の本文を組み立てる。 */
function errorBody(message: string) {
  return { error: { message } };
}

/** 一覧の 1 ページあたりの既定の件数と上限。 */
const DEFAULT_LIST_LIMIT = 12;
const MAX_LIST_LIMIT = 50;

/** 要求の送り主を特定した結果。 */
type Requester =
  | { kind: 'anonymous' }
  | { kind: 'user'; owner: FolderOwner }
  | { kind: 'rejected'; response: Response };

/**
 * 要求の送り主を、PAT またはセッションから特定する。
 *
 * PAT があれば PAT の利用者、無ければセッションの利用者とする。どちらも無ければ匿名とする。
 * 形式の壊れた PAT、無効な PAT、必要なスコープの無い PAT は拒否する。匿名として扱わない。
 * フォルダの管理用トークンは、ここでは扱わない (`authorizeFolderAdmin` が照合する)。
 *
 * @param c - 要求のコンテキスト。
 * @param scope - PAT に要求するスコープ。
 * @returns 送り主。
 */
async function resolveRequester(
  c: Context<AppEnv>,
  scope: 'documents:read' | 'documents:write' | 'documents:delete',
): Promise<Requester> {
  const bearer = extractBearerToken(c.req.header('Authorization'));
  if (bearer && !isPat(bearer)) {
    return {
      kind: 'rejected',
      response: c.json(errorBody('無効なPATトークン形式です。'), 401),
    };
  }
  if (bearer) {
    const patUser = await resolvePatAuth(c);
    if (!patUser) {
      return {
        kind: 'rejected',
        response: c.json(
          errorBody('無効または有効期限切れのPATトークンです。'),
          401,
        ),
      };
    }
    if (!patUser.scopes.includes(scope)) {
      return {
        kind: 'rejected',
        response: c.json(
          errorBody(`操作に必要な権限(スコープ: ${scope})がありません。`),
          403,
        ),
      };
    }
    const parsed = parseUserId(patUser.userId);
    return parsed
      ? {
          kind: 'user',
          owner: {
            ownerProvider: parsed.provider,
            ownerUserId: parsed.providerUserId,
          },
        }
      : { kind: 'anonymous' };
  }

  const sessionUser = await resolveSessionUser(c);
  return sessionUser
    ? {
        kind: 'user',
        owner: {
          ownerProvider: sessionUser.provider,
          ownerUserId: sessionUser.providerUserId,
        },
      }
    : { kind: 'anonymous' };
}

/** フォルダの管理の権限を確かめた結果。 */
type AdminCheck = { ok: true } | { ok: false; response: Response };

/**
 * 要求が、フォルダの管理者 (所有者のセッション、管理用トークン、所有者の PAT) によるものかを確かめる。
 *
 * 管理用トークンは `edit` だけを受け付け、本文更新用 (`modify`) のトークンは受け付けない。
 * 管理用トークンが一致しない場合は、所有者のセッションがあれば認可する。
 * PAT は、所有者と同じ利用者で、操作に必要なスコープを持つ場合に限る。
 *
 * @param c - 要求のコンテキスト。
 * @param folder - 対象のフォルダ。
 * @param scope - PAT に要求するスコープ。
 * @returns 権限があれば `ok`。無ければ、返すべき応答。
 */
async function authorizeFolderAdmin(
  c: Context<AppEnv>,
  folder: FolderRecord,
  scope: 'documents:read' | 'documents:write' | 'documents:delete',
): Promise<AdminCheck> {
  const bearer = extractBearerToken(c.req.header('Authorization'));
  const isOwner = (owner: FolderOwner) =>
    folder.owner_user_id === owner.ownerUserId &&
    folder.owner_provider === owner.ownerProvider;

  if (bearer) {
    if (isPat(bearer)) {
      const requester = await resolveRequester(c, scope);
      if (requester.kind === 'rejected') {
        return { ok: false, response: requester.response };
      }
      return requester.kind === 'user' && isOwner(requester.owner)
        ? { ok: true }
        : {
            ok: false,
            response: c.json(errorBody('操作を行う権限がありません。'), 403),
          };
    }
    if (!CAPABILITY_TOKEN_PATTERN.test(bearer)) {
      return {
        ok: false,
        response: c.json(errorBody('無効な認証トークン形式です。'), 401),
      };
    }
    if (await verifyTokenHash(bearer, folder.edit_token_hash)) {
      return { ok: true };
    }
    // 管理用トークンが一致しない場合も、所有者のセッションがあれば認可する (文書の編集と同じ扱い)。
  }

  const sessionUser = await resolveSessionUser(c);
  if (!sessionUser) {
    return bearer
      ? {
          ok: false,
          response: c.json(errorBody('操作を行う権限がありません。'), 403),
        }
      : {
          ok: false,
          response: c.json(
            errorBody('認証トークンが指定されていません。'),
            401,
          ),
        };
  }
  return isOwner({
    ownerProvider: sessionUser.provider,
    ownerUserId: sessionUser.providerUserId,
  })
    ? { ok: true }
    : {
        ok: false,
        response: c.json(errorBody('操作を行う権限がありません。'), 403),
      };
}

/**
 * 保存層のエラーを、HTTP の応答へ変換する。想定しないエラーは記録して 500 を返す。
 *
 * @param c - 要求のコンテキスト。
 * @param error - 捕捉したエラー。
 * @returns エラーの応答。
 */
function respondToStoreError(c: Context<AppEnv>, error: unknown): Response {
  if (error instanceof FolderSlugTakenError) {
    return c.json(errorBody(error.message), 409);
  }
  if (error instanceof FolderAliasLimitError) {
    return c.json(errorBody(error.message), 409);
  }
  if (error instanceof FolderNotEmptyError) {
    return c.json(errorBody(error.message), 409);
  }
  if (error instanceof FolderStaleError) {
    return c.json(errorBody(error.message), 409);
  }
  if (error instanceof FolderLimitError) {
    return c.json(errorBody(error.message), 403);
  }
  if (error instanceof FolderPasscodeRequiredError) {
    return c.json(errorBody(error.message), 400);
  }
  if (error instanceof FolderNotFoundError) {
    return c.json(errorBody(error.message), 404);
  }
  console.error('D1フォルダ操作エラー:', error);
  return c.json(errorBody('フォルダの操作に失敗しました。'), 500);
}

/** パスの slug を検証して正規化する。形式が不正な場合は `null`。予約語は、既存の参照として受け付ける。 */
function parseSlugParam(value: string | undefined): string | null {
  const result = validateFolderSlug(value ?? '', { allowReserved: true });
  return result.ok ? result.slug : null;
}

/** フォルダが見つからない場合の応答。 */
function respondFolderNotFound(c: Context<AppEnv>): Response {
  c.header('Cache-Control', 'no-store');
  return c.json(errorBody('フォルダが見つかりません。'), 404);
}

/**
 * フォルダの作成 (`POST /api/folders`)。
 *
 * ログイン中の利用者 (セッションまたは PAT) は、カスタム URL と所有者を持つフォルダを作れる。
 * 匿名の要求は、ランダムな URL のフォルダだけを作れる。カスタム URL の指定は 403 を返す。
 * 応答には、管理用トークンが含まれる。この応答でだけ得られる。
 * 1 分あたり 3 回のレートリミットを、IP と PAT の利用者の単位で適用する。
 */
foldersRouter.post(
  '/',
  createRateLimitMiddleware({
    action: 'folder-create',
    limit: RATE_LIMIT_FOLDER_CREATE_LIMIT,
    windowSeconds: RATE_LIMIT_FOLDER_CREATE_WINDOW_SECONDS,
  }),
  createPatUserRateLimitMiddleware({
    action: 'folder-create-pat-user',
    limit: RATE_LIMIT_FOLDER_CREATE_LIMIT,
    windowSeconds: RATE_LIMIT_FOLDER_CREATE_WINDOW_SECONDS,
  }),
  async (c) => {
    c.header('Cache-Control', 'no-store');

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json(errorBody('不正なJSON形式のリクエスト。'), 400);
    }

    const parsed = folderCreateRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        {
          error: {
            message: 'フォルダ情報の検証に失敗しました。',
            details: z.flattenError(parsed.error),
          },
        },
        400,
      );
    }
    const input = parsed.data;

    const requester = await resolveRequester(c, 'documents:write');
    if (requester.kind === 'rejected') {
      return requester.response;
    }
    if (input.slug && requester.kind !== 'user') {
      return c.json(
        errorBody('カスタム URL を指定するにはログインが必要です。'),
        403,
      );
    }

    try {
      const { folder, editToken } = await createFolder(c.env.DB, {
        title: input.title,
        description: input.description,
        slug: input.slug,
        visibility: input.visibility,
        passcode: input.passcode,
        acceptSubmissions: input.acceptSubmissions,
        owner: requester.kind === 'user' ? requester.owner : null,
      });
      const payload: FolderCreateResponse = {
        ...toFolderResponse(folder, []),
        url: `/f/${folder.slug}`,
        editToken,
      };
      return c.json(payload, 201);
    } catch (error) {
      return respondToStoreError(c, error);
    }
  },
);

/**
 * 一覧の取得に、IP 単位のレートリミットを適用する。
 * Web の SSR は Service Binding で呼び、クライアントの IP を渡さないため、
 * `cf-connecting-ip` を持つ要求 (API の直接の呼び出し) だけを数える。
 */
foldersRouter.get(
  '/',
  createRateLimitMiddleware({
    action: 'folder-list',
    limit: RATE_LIMIT_DOCUMENT_LIST_LIMIT,
    windowSeconds: RATE_LIMIT_DOCUMENT_LIST_WINDOW_SECONDS,
    skip: (c) => !hasCloudflareClientIp(c),
  }),
);

/**
 * フォルダの一覧 (`GET /api/folders`)。
 *
 * 既定では、公開のフォルダを新着順に返す。保護と限定公開のフォルダは含めない。
 * `mine=true` では、ログイン中の利用者が所有するすべてのフォルダを、公開範囲によらず返す
 * (セッション、または `documents:read` を持つ PAT が要る)。
 */
foldersRouter.get('/', async (c) => {
  const pageParam = Number.parseInt(c.req.query('page') ?? '1', 10);
  const page = Number.isFinite(pageParam) && pageParam > 0 ? pageParam : 1;
  const limitParam = Number.parseInt(
    c.req.query('limit') ?? String(DEFAULT_LIST_LIMIT),
    10,
  );
  const limit =
    Number.isFinite(limitParam) && limitParam > 0
      ? Math.min(limitParam, MAX_LIST_LIMIT)
      : DEFAULT_LIST_LIMIT;

  const mineQuery = c.req.query('mine')?.toLowerCase();
  const isMine = mineQuery === 'true' || mineQuery === '1';

  let owner: FolderOwner | undefined;
  if (isMine) {
    c.header('Cache-Control', 'no-store');
    const requester = await resolveRequester(c, 'documents:read');
    if (requester.kind === 'rejected') {
      return requester.response;
    }
    if (requester.kind !== 'user') {
      return c.json(errorBody('ログインが必要です。'), 401);
    }
    owner = requester.owner;
  } else {
    c.header('Cache-Control', 'public, max-age=10, s-maxage=30');
  }

  try {
    const { rows, total } = await listFolders(
      c.env.DB,
      { owner, page, limit },
      new Date(),
    );
    const payload: FolderListResponse = {
      items: rows.map((row) => ({
        id: row.id,
        slug: row.slug,
        title: row.title,
        description: row.description,
        visibility: row.visibility,
        acceptSubmissions: row.accept_submissions === 1,
        documentCount: Number(row.document_count ?? 0),
        createdAt: row.created_at,
      })),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
    return c.json(payload, 200);
  } catch (error) {
    console.error('D1フォルダ一覧取得エラー:', error);
    c.header('Cache-Control', 'no-store');
    return c.json(errorBody('フォルダ一覧の取得に失敗しました。'), 500);
  }
});

/** フォルダの取得に、IP 単位のレートリミットを適用する。一覧と同じく、SSR 経由の要求は数えない。 */
foldersRouter.get(
  '/:slug',
  createRateLimitMiddleware({
    action: 'folder-view',
    limit: RATE_LIMIT_DOCUMENT_VIEW_LIMIT,
    windowSeconds: RATE_LIMIT_DOCUMENT_VIEW_WINDOW_SECONDS,
    skip: (c) => !hasCloudflareClientIp(c),
  }),
);

/** 別名の解決に、IP 単位のレートリミットを適用する。取得とは別の枠で、SSR 経由の要求は数えない。 */
foldersRouter.get(
  '/:slug/resolve',
  createRateLimitMiddleware({
    action: 'folder-resolve',
    limit: RATE_LIMIT_DOCUMENT_VIEW_LIMIT,
    windowSeconds: RATE_LIMIT_DOCUMENT_VIEW_WINDOW_SECONDS,
    skip: (c) => !hasCloudflareClientIp(c),
  }),
);

/**
 * 別名の解決 (`GET /api/folders/:slug/resolve`)。
 *
 * 正規の slug または別名から、正規の slug を返す。別名の場合は `isAlias` が `true` になり、
 * 呼び出し側は正規の URL へ転送できる。フォルダの内容と保護の状態は返さない。
 */
foldersRouter.get('/:slug/resolve', async (c) => {
  const slug = parseSlugParam(c.req.param('slug'));
  if (!slug) {
    return respondFolderNotFound(c);
  }
  try {
    const found = await findFolderBySlug(c.env.DB, slug);
    if (!found) {
      return respondFolderNotFound(c);
    }
    c.header('Cache-Control', 'public, max-age=10, s-maxage=30');
    const payload: FolderResolveResponse = {
      id: found.folder.id,
      slug: found.folder.slug,
      requestedSlug: slug,
      isAlias: found.isAlias,
    };
    return c.json(payload, 200);
  } catch (error) {
    console.error('D1フォルダ解決エラー:', error);
    c.header('Cache-Control', 'no-store');
    return c.json(errorBody('データベースの参照に失敗しました。'), 500);
  }
});

/**
 * 要求が、保護のフォルダの閲覧認証 (パスコード照合で発行した閲覧トークン) を持つかを確かめる。
 *
 * トークンは、フォルダ専用の Cookie か、`Authorization` の Bearer で受け取る。
 * 署名の鍵に現在のパスコードのハッシュを含むため、パスコードを変えると発行済みのトークンは無効になる。
 *
 * @param c - 要求のコンテキスト。
 * @param folder - 対象のフォルダ。
 * @returns 有効な閲覧認証があれば `true`。
 */
async function hasFolderViewAccess(
  c: Context<AppEnv>,
  folder: FolderRecord,
): Promise<boolean> {
  if (!folder.passcode_hash) {
    return false;
  }
  const secret = resolveViewTokenSecret(c.env, folder.passcode_hash);
  const subject = getFolderViewSubject(folder.id);
  const cookieToken = extractFolderViewTokenFromCookie(
    c.req.header('Cookie'),
    folder.id,
  );
  if (cookieToken && (await verifyViewToken(cookieToken, subject, secret))) {
    return true;
  }
  const bearer = extractBearerToken(c.req.header('Authorization'));
  return Boolean(bearer && (await verifyViewToken(bearer, subject, secret)));
}

/**
 * フォルダの取得 (`GET /api/folders/:slug`)。
 *
 * 正規の slug と別名のどちらでも引ける。応答の `slug` は常に正規の値である。
 * 保護のフォルダは、管理者でも、パスコード照合の済んだ要求でもない場合、名前と保護の状態だけを 401 で返す。
 */
foldersRouter.get('/:slug', async (c) => {
  const slug = parseSlugParam(c.req.param('slug'));
  if (!slug) {
    return respondFolderNotFound(c);
  }

  try {
    const found = await findFolderBySlug(c.env.DB, slug);
    if (!found) {
      return respondFolderNotFound(c);
    }
    const { folder } = found;
    const hasAuthorization = Boolean(c.req.header('Authorization'));

    if (folder.visibility === 'protected') {
      c.header('Cache-Control', 'private, no-cache, no-store');
      const viewed = await hasFolderViewAccess(c, folder);
      const admin = viewed
        ? { ok: true as const }
        : await authorizeFolderAdmin(c, folder, 'documents:read');
      if (!admin.ok) {
        return c.json(
          {
            error: { message: 'このフォルダはパスコードで保護されています。' },
            folder: {
              id: folder.id,
              slug: folder.slug,
              title: folder.title,
              isProtected: true,
            },
          },
          401,
        );
      }
    } else if (hasAuthorization) {
      c.header('Cache-Control', 'private, no-cache, no-store');
    } else {
      c.header('Cache-Control', 'public, max-age=10, s-maxage=30');
    }

    const aliases = await listFolderAliases(c.env.DB, folder.id);
    return c.json(toFolderResponse(folder, aliases), 200);
  } catch (error) {
    console.error('D1フォルダ取得エラー:', error);
    c.header('Cache-Control', 'no-store');
    return c.json(errorBody('フォルダの取得に失敗しました。'), 500);
  }
});

/**
 * パスコード照合の対象のフォルダを引き、後続の処理へ渡す。
 *
 * 総当たりの回数をフォルダ単位で数えるため、レートリミットより前に実行する。
 * slug の表記の揺れ (前後の空白、大文字) や別名で、枠を分けられないようにするためである。
 * フォルダの存在を探る要求は、取得と同じ枠 (IP 単位) で数える。
 */
foldersRouter.post(
  '/:slug/verify-passcode',
  createRateLimitMiddleware({
    action: 'folder-verify-lookup',
    limit: RATE_LIMIT_DOCUMENT_VIEW_LIMIT,
    windowSeconds: RATE_LIMIT_DOCUMENT_VIEW_WINDOW_SECONDS,
  }),
  async (c, next) => {
    c.header('Cache-Control', 'no-store');
    const slug = parseSlugParam(c.req.param('slug'));
    if (!slug) {
      return respondFolderNotFound(c);
    }
    try {
      const found = await findFolderBySlug(c.env.DB, slug);
      if (!found) {
        return respondFolderNotFound(c);
      }
      c.set('verifyTargetFolder', found.folder);
    } catch (error) {
      console.error('D1フォルダ照合クエリエラー:', error);
      return c.json(errorBody('データベースの参照に失敗しました。'), 500);
    }
    await next();
  },
);

/**
 * 保護のフォルダのパスコード照合 (`POST /api/folders/:slug/verify-passcode`)。
 *
 * 入力されたパスコードを保存済みのハッシュと照合し、成功すると短期の閲覧トークンを
 * Cookie と本文で返す。総当たりを抑えるため、IP とフォルダの組ごとにレートリミットを適用する。
 * フォルダは ID で数えるため、別名や slug の表記を変えても、枠は共有する。
 * カウンタは `CacheRateLimitStore` の制約を持ち、試行回数の上限は保証しない。
 */
foldersRouter.post(
  '/:slug/verify-passcode',
  createRateLimitMiddleware<AppEnv>({
    action: 'folder-verify-passcode',
    limit: RATE_LIMIT_VERIFY_PASSCODE_LIMIT,
    windowSeconds: RATE_LIMIT_VERIFY_PASSCODE_WINDOW_SECONDS,
    keyGenerator: (c) =>
      `${getRateLimitIpKey(c)}:${(c as Context<AppEnv>).get('verifyTargetFolder')?.id ?? 'unknown'}`,
  }),
  async (c) => {
    c.header('Cache-Control', 'no-store');
    const folder = c.get('verifyTargetFolder');
    if (!folder) {
      return respondFolderNotFound(c);
    }

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json(errorBody('不正なJSON形式のリクエスト。'), 400);
    }
    const parsed = documentVerifyPasscodeRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        {
          error: {
            message: 'パスコードが入力されていません。',
            details: z.flattenError(parsed.error),
          },
        },
        400,
      );
    }

    if (folder.visibility !== 'protected' || !folder.passcode_hash) {
      return c.json(
        errorBody('このフォルダはパスコードで保護されていません。'),
        400,
      );
    }

    if (!(await verifyPasscode(parsed.data.passcode, folder.passcode_hash))) {
      return c.json(errorBody('パスコードが一致しません。'), 401);
    }

    const secret = resolveViewTokenSecret(c.env, folder.passcode_hash);
    const { token, expiresAt } = await createViewToken(
      getFolderViewSubject(folder.id),
      secret,
    );
    c.header(
      'Set-Cookie',
      buildFolderPasscodeSetCookieHeader(folder.id, token),
    );
    const payload: DocumentVerifyPasscodeResponse = {
      success: true,
      token,
      expiresAt,
    };
    return c.json(payload, 200);
  },
);

/**
 * 更新系の操作に、IP と PAT の利用者の単位のレートリミットを適用する。
 * 数える枠は、更新、削除、別名の追加と削除で共有する。
 */
const folderWriteIpRateLimit = createRateLimitMiddleware<AppEnv>({
  action: 'folder-update',
  limit: RATE_LIMIT_FOLDER_UPDATE_LIMIT,
  windowSeconds: RATE_LIMIT_FOLDER_UPDATE_WINDOW_SECONDS,
  keyGenerator: (c) => `folder-update:${getRateLimitIpKey(c)}`,
});

/** 更新系の操作に適用する、PAT の利用者の単位のレートリミット。 */
const folderWritePatRateLimit = createPatUserRateLimitMiddleware({
  action: 'folder-update-pat-user',
  limit: RATE_LIMIT_FOLDER_UPDATE_LIMIT,
  windowSeconds: RATE_LIMIT_FOLDER_UPDATE_WINDOW_SECONDS,
});

/**
 * 管理者の権限を確かめたうえで、対象のフォルダを取り出す。
 *
 * @param c - 要求のコンテキスト。
 * @param scope - PAT に要求するスコープ。
 * @returns フォルダ。取り出せない場合は、返すべき応答。
 */
async function loadFolderForAdmin(
  c: Context<AppEnv>,
  scope: 'documents:write' | 'documents:delete',
): Promise<{ folder: FolderRecord } | { response: Response }> {
  c.header('Cache-Control', 'no-store');
  const slug = parseSlugParam(c.req.param('slug'));
  if (!slug) {
    return { response: respondFolderNotFound(c) };
  }
  let found;
  try {
    found = await findFolderBySlug(c.env.DB, slug);
  } catch (error) {
    console.error('D1フォルダ参照エラー:', error);
    return {
      response: c.json(errorBody('データベースの参照に失敗しました。'), 500),
    };
  }
  if (!found) {
    return { response: respondFolderNotFound(c) };
  }
  const admin = await authorizeFolderAdmin(c, found.folder, scope);
  if (!admin.ok) {
    return { response: admin.response };
  }
  return { folder: found.folder };
}

/**
 * カスタム URL (slug の変更と別名の追加) を許すフォルダかを確かめる。
 *
 * 匿名で作ったフォルダ (所有者のいないフォルダ) は、ランダムな URL のままにする。
 * 作成時の管理用トークンだけで、ログインなしにカスタム URL を得られないようにするためである。
 *
 * @param c - 要求のコンテキスト。
 * @param folder - 対象のフォルダ。
 * @returns 許すなら `null`。許さないなら、返すべき応答。
 */
function rejectCustomSlugForAnonymousFolder(
  c: Context<AppEnv>,
  folder: FolderRecord,
): Response | null {
  if (folder.owner_user_id && folder.owner_provider) {
    return null;
  }
  return c.json(
    errorBody(
      '匿名で作成したフォルダには、カスタム URL と別名を設定できません。',
    ),
    403,
  );
}

/**
 * フォルダの更新 (`PUT /api/folders/:slug`)。
 *
 * フォルダの管理者だけが実行できる。指定した項目だけを更新する。
 * 匿名で作成したフォルダの slug は変更できない (現在と同じ値の指定は受け付ける)。slug を変えると、古い slug は別名として残る。
 */
foldersRouter.put(
  '/:slug',
  folderWriteIpRateLimit,
  folderWritePatRateLimit,
  async (c) => {
    const loaded = await loadFolderForAdmin(c, 'documents:write');
    if ('response' in loaded) {
      return loaded.response;
    }

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json(errorBody('不正なJSON形式のリクエスト。'), 400);
    }
    const parsed = folderUpdateRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        {
          error: {
            message: 'フォルダ情報の検証に失敗しました。',
            details: z.flattenError(parsed.error),
          },
        },
        400,
      );
    }

    if (
      parsed.data.slug !== undefined &&
      parsed.data.slug !== loaded.folder.slug
    ) {
      const denied = rejectCustomSlugForAnonymousFolder(c, loaded.folder);
      if (denied) {
        return denied;
      }
    }

    try {
      const updated = await updateFolder(c.env.DB, loaded.folder, parsed.data);
      const aliases = await listFolderAliases(c.env.DB, updated.id);
      return c.json(toFolderResponse(updated, aliases), 200);
    } catch (error) {
      return respondToStoreError(c, error);
    }
  },
);

/**
 * フォルダの削除 (`DELETE /api/folders/:slug`)。
 *
 * フォルダの管理者だけが実行できる。削除済みでない文書が残る場合は、削除せずに 409 を返す。
 * 別名も一緒に消える。
 */
foldersRouter.delete(
  '/:slug',
  folderWriteIpRateLimit,
  folderWritePatRateLimit,
  async (c) => {
    const loaded = await loadFolderForAdmin(c, 'documents:delete');
    if ('response' in loaded) {
      return loaded.response;
    }
    try {
      await deleteFolder(c.env.DB, loaded.folder);
      const payload: FolderDeleteResponse = {
        success: true,
        id: loaded.folder.id,
      };
      return c.json(payload, 200);
    } catch (error) {
      return respondToStoreError(c, error);
    }
  },
);

/**
 * 別名の追加 (`POST /api/folders/:slug/aliases`)。
 *
 * フォルダの管理者だけが実行できる。匿名で作成したフォルダには追加できない。別名はカスタム URL と同じ規則で検査し、
 * 他のフォルダの slug と別名に重複する場合は 409 を返す。
 */
foldersRouter.post(
  '/:slug/aliases',
  folderWriteIpRateLimit,
  folderWritePatRateLimit,
  async (c) => {
    const loaded = await loadFolderForAdmin(c, 'documents:write');
    if ('response' in loaded) {
      return loaded.response;
    }

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json(errorBody('不正なJSON形式のリクエスト。'), 400);
    }
    const parsed = folderAliasCreateRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        {
          error: {
            message: '別名の検証に失敗しました。',
            details: z.flattenError(parsed.error),
          },
        },
        400,
      );
    }

    const denied = rejectCustomSlugForAnonymousFolder(c, loaded.folder);
    if (denied) {
      return denied;
    }

    try {
      await addFolderAlias(c.env.DB, loaded.folder, parsed.data.alias);
      const aliases = await listFolderAliases(c.env.DB, loaded.folder.id);
      return c.json(toFolderResponse(loaded.folder, aliases), 201);
    } catch (error) {
      return respondToStoreError(c, error);
    }
  },
);

/**
 * 別名の削除 (`DELETE /api/folders/:slug/aliases/:alias`)。
 *
 * フォルダの管理者だけが実行できる。指定した別名が無い場合は 404 を返す。
 */
foldersRouter.delete(
  '/:slug/aliases/:alias',
  folderWriteIpRateLimit,
  folderWritePatRateLimit,
  async (c) => {
    const loaded = await loadFolderForAdmin(c, 'documents:write');
    if ('response' in loaded) {
      return loaded.response;
    }
    const alias = parseSlugParam(c.req.param('alias'));
    try {
      const removed = alias
        ? await removeFolderAlias(c.env.DB, loaded.folder, alias)
        : false;
      if (!removed) {
        return c.json(errorBody('別名が見つかりません。'), 404);
      }
      const aliases = await listFolderAliases(c.env.DB, loaded.folder.id);
      return c.json(toFolderResponse(loaded.folder, aliases), 200);
    } catch (error) {
      return respondToStoreError(c, error);
    }
  },
);
