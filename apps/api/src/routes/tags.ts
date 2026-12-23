/**
 * タグの件数の一覧 API (`GET /api/tags`)。
 *
 * @module
 */

import {
  PUBLIC_TAG_COUNT_RECENT_DOCUMENTS,
  RATE_LIMIT_DOCUMENT_LIST_LIMIT,
  RATE_LIMIT_DOCUMENT_LIST_WINDOW_SECONDS,
  tagCountQuerySchema,
  type TagCountResponse,
  z,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { buildDocumentScope } from '../lib/documents/document-scope.ts';
import {
  resolveListFolder,
  resolveListReader,
} from '../lib/documents/list-reader.ts';
import { hasCloudflareClientIp } from '../lib/http/client-ip.ts';
import { countTags } from '../lib/documents/tag-counts.ts';
import { createRateLimitMiddleware } from '../middlewares/rate-limit.ts';
import type { AppEnv } from '../types.ts';
import { errorBody } from '../lib/http/responses.ts';

/**
 * タグの件数の一覧 (`GET /api/tags`) のルーター。
 *
 * タグの件数の一覧を返す。件数の多い順で、同数ならタグの順である。
 *
 * 範囲は、文書の一覧と同じ `mine`、`folder`、`descendants` で指定する (AND)。件数は範囲の文書全体で数え、
 * タグの絞り込みの式では絞らない。タグを確定して絞り込みを実行するときに、画面が取得する想定である。
 * - 範囲の指定なし (全体の公開一覧): 最近の公開文書 (`PUBLIC_TAG_COUNT_RECENT_DOCUMENTS` 件) だけで数え、
 *   (`basis: 'recent'`)、共有キャッシュに保存させる。全体を数えると、タグの行の総数に比例して読み取りが増えるためである。
 * - `mine=true`: 自分の文書 (削除済みを除く) の全体。
 * - `folder`: そのフォルダの文書の全体。パスコード保護のフォルダは、フォルダの管理者か閲覧認証が要る。
 *   存在しないフォルダは空の一覧を返す。`descendants` を指定すると、見せてよい子孫のフォルダの文書も数える。
 *
 * パスコード保護の文書は、一覧がタグを伏せるため、`mine` を除いて数えない。
 * 前方一致 (`q`) と件数の上限 (`limit`) を指定できる。
 * IP 単位のレートリミットは、`cf-connecting-ip` を持つ要求 (API の直接の呼び出し) だけを数える。
 */
export const tagsRouter = new Hono<AppEnv>();

// 文書の一覧と同じく、`cf-connecting-ip` を持つ要求 (API の直接の呼び出し) だけを数える。
tagsRouter.get(
  '/',
  createRateLimitMiddleware({
    action: 'tag-list',
    limit: RATE_LIMIT_DOCUMENT_LIST_LIMIT,
    windowSeconds: RATE_LIMIT_DOCUMENT_LIST_WINDOW_SECONDS,
    skip: (c) => !hasCloudflareClientIp(c),
  }),
);

tagsRouter.get('/', async (c) => {
  const queryResult = tagCountQuerySchema.safeParse({
    // 旧来の `owner=me` は、文書の一覧と同じく `mine` として扱わない。新しい API は `mine` だけを受け付ける。
    mine: c.req.query('mine'),
    folder: c.req.query('folder'),
    descendants: c.req.query('descendants'),
    q: c.req.query('q'),
    limit: c.req.query('limit'),
  });
  if (!queryResult.success) {
    return c.json(
      {
        error: {
          message: '絞り込みの指定の検証に失敗しました。',
          details: z.flattenError(queryResult.error),
        },
      },
      400,
    );
  }
  const query = queryResult.data;
  const isMine = query.mine === true;

  let currentUser = null;
  if (isMine) {
    const reader = await resolveListReader(c);
    if (!reader.ok) {
      return reader.response;
    }
    currentUser = reader.user;
  }

  try {
    let folder = null;
    let isFolderAdmin = false;
    let descendants: { showAll: boolean; includeBoundary: boolean } | null =
      null;
    if (query.folder) {
      const resolved = await resolveListFolder(c, query.folder, isMine);
      if (!resolved.ok) {
        return resolved.response;
      }
      folder = resolved.folder;
      isFolderAdmin = resolved.isFolderAdmin;
      if (query.descendants) {
        descendants = {
          showAll: isMine || resolved.isFolderOwner,
          includeBoundary: resolved.hasViewAccess,
        };
      }
      if (!folder) {
        c.header('Cache-Control', 'private, no-cache, no-store');
        const emptyResponse: TagCountResponse = { items: [], basis: 'all' };
        return c.json(emptyResponse, 200);
      }
    }

    const scope = buildDocumentScope({
      mineUser: isMine ? currentUser : null,
      targetIds: [],
      folder,
      isFolderAdmin,
      descendants,
      nowIso: new Date().toISOString(),
    });
    const isPublicFeed = !isMine && !folder;
    const items = await countTags(c.env.DB, {
      scope,
      recentLimit: isPublicFeed ? PUBLIC_TAG_COUNT_RECENT_DOCUMENTS : null,
      excludeProtected: !isMine,
      prefix: query.q,
      limit: query.limit,
    });

    c.header(
      'Cache-Control',
      isPublicFeed
        ? 'public, max-age=30, s-maxage=120'
        : 'private, no-cache, no-store',
    );
    const response: TagCountResponse = {
      items,
      basis: isPublicFeed ? 'recent' : 'all',
    };
    return c.json(response, 200);
  } catch (error) {
    console.error('D1タグ件数取得エラー:', error);
    return c.json(errorBody('タグの件数の取得に失敗しました。'), 500);
  }
});
