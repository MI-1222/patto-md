/** フォルダの作成、取得、更新、削除、別名の管理 API。 */

import {
  type FolderCreateResponse,
  type FolderDeleteResponse,
  type FolderDetailResponse,
  type FolderListItem,
  type FolderListResponse,
  type FolderRecord,
  type FolderResolveResponse,
  type FolderTagRemoveResponse,
  type FolderVerifyPasscodeResponse,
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
  folderMoveRequestSchema,
  folderTagRemoveRequestSchema,
  folderUpdateRequestSchema,
  validateFolderSlug,
  z,
} from '@patto-md/shared';
import { Hono, type Context } from 'hono';
import {
  authorizeFolderAdmin,
  hasFolderViewAccess,
  resolveRequester,
} from '../lib/folders/folder-access.ts';
import { errorBody } from '../lib/http/responses.ts';
import { revokeFolderCollabSessions } from '../collab/collab-revoke.ts';
import {
  FolderAliasLimitError,
  FolderConfirmRequiredError,
  FolderCycleError,
  FolderDepthError,
  FolderHasChildrenError,
  FolderLimitError,
  FolderNotEmptyError,
  FolderNotFoundError,
  FolderParentInvalidError,
  FolderPasscodeRequiredError,
  FolderSlugTakenError,
  FolderStaleError,
  FolderTagLimitError,
} from '../lib/folders/errors.ts';
import {
  findFolderById,
  findFolderBySlug,
  listAncestorFolders,
  listChildFolders,
  countFolderDocuments,
  listFolderAliases,
  listFolders,
  type FolderListRow,
  toFolderResponse,
  type FolderOwner,
  resolveAccessRoot,
} from '../lib/folders/read.ts';
import {
  addFolderAlias,
  createFolder,
  deleteFolder,
  moveFolder,
  removeFolderAlias,
  removeTagFromFolderDocuments,
  updateFolder,
} from '../lib/folders/write.ts';
import { verifyPasscode } from '../lib/auth/passcode.ts';
import {
  getRateLimitIpKey,
  hasCloudflareClientIp,
} from '../lib/http/client-ip.ts';
import { respondIfProtectedFolderSlugReserved } from '../middlewares/edit-scope.ts';
import { createPatUserRateLimitMiddleware } from '../middlewares/pat-auth.ts';
import { createRateLimitMiddleware } from '../middlewares/rate-limit.ts';
import {
  buildFolderPasscodeSetCookieHeader,
  createViewToken,
  getFolderViewSubject,
  resolveViewTokenSecret,
} from '../lib/auth/view-token.ts';
import type { AppEnv } from '../types.ts';

/** フォルダ関連のサブルーター。 */
export const foldersRouter = new Hono<AppEnv>();

/** 一覧の 1 ページあたりの既定の件数と上限。 */
const DEFAULT_LIST_LIMIT = 12;
const MAX_LIST_LIMIT = 50;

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
  if (error instanceof FolderHasChildrenError) {
    return c.json(errorBody(error.message), 409);
  }
  if (error instanceof FolderStaleError) {
    return c.json(errorBody(error.message), 409);
  }
  if (error instanceof FolderTagLimitError) {
    return c.json(errorBody(error.message), 409);
  }
  if (error instanceof FolderLimitError) {
    return c.json(errorBody(error.message), 403);
  }
  if (error instanceof FolderPasscodeRequiredError) {
    return c.json(errorBody(error.message), 400);
  }
  if (error instanceof FolderDepthError || error instanceof FolderCycleError) {
    return c.json(errorBody(error.message), 400);
  }
  if (error instanceof FolderConfirmRequiredError) {
    return c.json(
      {
        ...errorBody(error.message),
        requiresConfirm: true,
        loosenedCount: error.loosenedCount,
      },
      409,
    );
  }
  if (error instanceof FolderParentInvalidError) {
    return c.json(errorBody(error.message), 403);
  }
  if (error instanceof FolderNotFoundError) {
    return c.json(errorBody(error.message), 404);
  }
  console.error('D1フォルダ操作エラー:', error);
  return c.json(errorBody('フォルダの操作に失敗しました。'), 500);
}

/** 一覧の行を、API の一覧の項目の形へ変換する。 */
function toFolderListItem(row: FolderListRow): FolderListItem {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    parentId: row.parent_id,
    depth: row.depth,
    visibility: row.visibility,
    effectiveVisibility: row.effective_visibility,
    acceptSubmissions: row.accept_submissions === 1,
    documentCount: Number(row.document_count ?? 0),
    createdAt: row.created_at,
  };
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
 * `parentId` を指定すると、自分が所有するフォルダの下に子フォルダを作る (ログインが必要)。
 * 子の所有者は親の所有者になり、公開範囲は親から継承した結果が実効になる。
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

    if (input.slug) {
      const reserved = respondIfProtectedFolderSlugReserved(c, input.slug);
      if (reserved) {
        return reserved;
      }
    }

    let parent: FolderRecord | undefined;
    if (input.parentId) {
      if (requester.kind !== 'user') {
        return c.json(
          errorBody('子フォルダを作るには、ログインが必要です。'),
          403,
        );
      }
      try {
        parent = (await findFolderById(c.env.DB, input.parentId)) ?? undefined;
      } catch (error) {
        return respondToStoreError(c, error);
      }
      if (!parent) {
        return c.json(errorBody('親のフォルダが見つかりません。'), 404);
      }
      if (
        parent.owner_user_id !== requester.owner.ownerUserId ||
        parent.owner_provider !== requester.owner.ownerProvider
      ) {
        return c.json(
          errorBody('自分が所有するフォルダの下にだけ、子フォルダを作れます。'),
          403,
        );
      }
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
        parent,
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
    const { rows, hasNext } = await listFolders(
      c.env.DB,
      { owner, page, limit },
      new Date(),
    );
    const payload: FolderListResponse = {
      items: rows.map(toFolderListItem),
      page,
      limit,
      hasNext,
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
 * フォルダの取得 (`GET /api/folders/:slug`)。
 *
 * 正規の slug と別名のどちらでも引ける。応答の `slug` は常に正規の値である。
 * 応答には、このフォルダ自身の文書の件数 (`documentCount`。子孫の文書は含めない)、祖先 (パンくず)、直下の子フォルダを含める。
 * 保護のフォルダは、管理者でも、パスコード照合の済んだ要求でもない場合、名前と保護の状態だけを 401 で返す。
 *
 * 所有者以外には、閲覧者に見せてよいものだけを含める (管理用トークンの保持者も、閲覧者と同じ範囲である)。
 * - 祖先: 実効の公開範囲が公開のフォルダと、このフォルダと同じパスコードの境界を持つフォルダ
 * - 子フォルダ: 実効の公開範囲が公開のフォルダと、このフォルダと同じパスコードの境界を持つ保護のフォルダ
 *   (限定公開と、別のパスコードを持つ子は含めない)
 *
 * 所有者の応答は、見せてよいものが閲覧者と異なるため、共有キャッシュに載せない。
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
    // 階層の全体 (限定公開の子、祖先) を見せるのは、所有者だけである。
    // 管理用トークンは、渡された相手に、閲覧者に見せない階層の情報 (限定公開の子や祖先) を知らせないため、閲覧者と同じ範囲にする。
    let isOwner = false;
    /** 管理者 (所有者か、管理用トークンの保持者) か。文書の件数を、一覧と同じ範囲で数える根拠になる。 */
    let isAdmin = false;
    /** パスコードの閲覧認証を持つか。同じ境界の保護の祖先と子を見せてよい根拠になる。 */
    let viewed = false;

    if (folder.effective_visibility === 'protected') {
      c.header('Cache-Control', 'private, no-cache, no-store');
      viewed = await hasFolderViewAccess(c, folder);
      const admin = await authorizeFolderAdmin(c, folder, 'documents:read');
      isOwner = admin.ok && admin.via === 'owner';
      isAdmin = admin.ok;
      if (!viewed && !admin.ok) {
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
    } else {
      const admin = await authorizeFolderAdmin(c, folder, 'documents:read');
      isOwner = admin.ok && admin.via === 'owner';
      isAdmin = admin.ok;
      if (hasAuthorization || isOwner) {
        c.header('Cache-Control', 'private, no-cache, no-store');
      } else {
        c.header('Cache-Control', 'public, max-age=10, s-maxage=30');
      }
    }

    const now = new Date();
    const [aliases, ancestorRows, childRows, documentCount] = await Promise.all(
      [
        listFolderAliases(c.env.DB, folder.id),
        listAncestorFolders(c.env.DB, folder),
        listChildFolders(c.env.DB, folder, now, {
          isAdmin: isOwner,
          includeBoundary: viewed,
        }),
        countFolderDocuments(c.env.DB, folder.id, now, { isAdmin }),
      ],
    );
    const payload: FolderDetailResponse = {
      ...toFolderResponse(folder, aliases),
      documentCount,
      ancestors: ancestorRows
        .filter(
          (ancestor) =>
            isOwner ||
            ancestor.effective_visibility === 'public' ||
            (viewed &&
              folder.access_root_id !== null &&
              ancestor.access_root_id === folder.access_root_id),
        )
        .map((ancestor) => ({
          id: ancestor.id,
          slug: ancestor.slug,
          title: ancestor.title,
        })),
      children: childRows.map((row) => ({
        ...toFolderListItem(row),
        childCount: Number(row.child_count ?? 0),
      })),
    };
    return c.json(payload, 200);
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
      // 保護を継承するフォルダは、パスコードを照合する境界のフォルダを対象にする。
      // 回数の制限と閲覧の Cookie が、同じ境界の子孫のフォルダで分かれないようにするためである。
      c.set(
        'verifyTargetFolder',
        (await resolveAccessRoot(c.env.DB, found.folder)) ?? found.folder,
      );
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
    const payload: FolderVerifyPasscodeResponse = {
      success: true,
      token,
      expiresAt,
      folderId: folder.id,
    };
    return c.json(payload, 200);
  },
);

/**
 * 更新系の操作に、IP と PAT の利用者の単位のレートリミットを適用する。
 * 数える枠は、更新、削除、移動、別名の追加と削除、タグの削除で共有する。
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
): Promise<
  { folder: FolderRecord; via: 'owner' | 'edit-token' } | { response: Response }
> {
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
  return { folder: found.folder, via: admin.via };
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
      // 自身の別名 (以前の slug) に戻す場合は、他のフォルダが横取りするのではないため、予約の判定を省く。
      let isOwnAlias: boolean;
      try {
        isOwnAlias = (
          await listFolderAliases(c.env.DB, loaded.folder.id)
        ).includes(parsed.data.slug);
      } catch (error) {
        return respondToStoreError(c, error);
      }
      const reserved = isOwnAlias
        ? null
        : respondIfProtectedFolderSlugReserved(c, parsed.data.slug);
      if (reserved) {
        return reserved;
      }
    }

    try {
      const updated = await updateFolder(c.env.DB, loaded.folder, parsed.data);
      // 保護の変更は、配下の文書の閲覧の条件を変えるため、同時編集中の接続を切る。
      // 公開範囲の値が変わらない保存や、題名だけの変更では切らない。パスコードは、指定があれば変更として扱う。
      if (
        (parsed.data.visibility !== undefined &&
          parsed.data.visibility !== loaded.folder.visibility) ||
        parsed.data.passcode !== undefined
      ) {
        await revokeFolderCollabSessions(c.env, updated.path, 'access');
      }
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
 * フォルダの管理者だけが実行できる。削除済みでない文書か、子フォルダが残る場合は、削除せずに 409 を返す。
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
 * フォルダの移動 (`POST /api/folders/:slug/move`)。
 *
 * フォルダを、部分木ごと別の親の下 (または最上位) へ移す。所有者のセッションか、所有者の PAT でだけ実行できる。
 * 管理用トークンでは実行できない (親を付け替えると、見える範囲と管理の範囲が変わるため)。
 * 親にできるのは、自分が所有するフォルダだけである。自分の部分木の下への移動は 400、
 * 深さの上限を超える移動は 400 で断る。実効の公開範囲が緩む移動と、閲覧に要るパスコードが別の保護のフォルダへ付け替わる移動は、
 * `confirm: true` が無ければ 409 を返す。
 * 409 の本文には、確認が要るフォルダの数 (`loosenedCount`) を含める。
 */
foldersRouter.post(
  '/:slug/move',
  folderWriteIpRateLimit,
  folderWritePatRateLimit,
  async (c) => {
    c.header('Cache-Control', 'no-store');
    const requester = await resolveRequester(c, 'documents:write');
    if (requester.kind === 'rejected') {
      return requester.response;
    }
    if (requester.kind !== 'user') {
      return c.json(
        errorBody('フォルダを移動するには、ログインが必要です。'),
        401,
      );
    }

    const slug = parseSlugParam(c.req.param('slug'));
    if (!slug) {
      return respondFolderNotFound(c);
    }

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json(errorBody('不正なJSON形式のリクエスト。'), 400);
    }
    const parsed = folderMoveRequestSchema.safeParse(rawBody);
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

    try {
      const found = await findFolderBySlug(c.env.DB, slug);
      if (!found) {
        return respondFolderNotFound(c);
      }
      const { folder } = found;
      if (
        folder.owner_user_id !== requester.owner.ownerUserId ||
        folder.owner_provider !== requester.owner.ownerProvider
      ) {
        return c.json(errorBody('操作を行う権限がありません。'), 403);
      }

      let parent: FolderRecord | null = null;
      if (parsed.data.parentId !== null) {
        parent = await findFolderById(c.env.DB, parsed.data.parentId);
        if (!parent) {
          return c.json(errorBody('親のフォルダが見つかりません。'), 404);
        }
      }

      const moved = await moveFolder(c.env.DB, folder, {
        parent,
        confirm: parsed.data.confirm,
      });
      // 部分木の保護の継承が変わるため、配下の文書の同時編集中の接続を切る。
      await revokeFolderCollabSessions(c.env, moved.path, 'access');
      const aliases = await listFolderAliases(c.env.DB, moved.id);
      return c.json(toFolderResponse(moved, aliases), 200);
    } catch (error) {
      return respondToStoreError(c, error);
    }
  },
);

/**
 * フォルダの管理者によるタグの削除 (`POST /api/folders/:slug/tags/remove`)。
 *
 * 対象のフォルダの文書すべてから、指定したタグを外す (他の利用者の投稿も含む)。取り消せない操作である。
 * 所有者のセッションと PAT は、子孫のフォルダの文書も対象にする。
 * フォルダの `edit` トークンは、そのフォルダ自身の文書だけを対象にする (子孫のフォルダの管理権限を持たないため)。
 * 応答に、タグを外した文書の件数と対象にした範囲を含める。
 */
foldersRouter.post(
  '/:slug/tags/remove',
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
    const parsed = folderTagRemoveRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        {
          error: {
            message: 'タグの検証に失敗しました。',
            details: z.flattenError(parsed.error),
          },
        },
        400,
      );
    }

    const includeDescendants = loaded.via === 'owner';
    try {
      const removedCount = await removeTagFromFolderDocuments(
        c.env.DB,
        loaded.folder,
        parsed.data.tag,
        includeDescendants,
      );
      const payload: FolderTagRemoveResponse = {
        tag: parsed.data.tag,
        removedCount,
        scope: includeDescendants ? 'subtree' : 'folder',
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

    const reserved = respondIfProtectedFolderSlugReserved(c, parsed.data.alias);
    if (reserved) {
      return reserved;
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
