/**
 * 文書の一覧 (`GET /`) のルーター。
 */

import {
  documentListFilterSchema,
  calculateApproachingCutoff,
  calculateGraceCutoff,
  MAX_DOCUMENT_LIST_IDS,
  RATE_LIMIT_DOCUMENT_LIST_LIMIT,
  RATE_LIMIT_DOCUMENT_LIST_WINDOW_SECONDS,
  type DocumentListItem,
  type DocumentListResponse,
  type DocumentVisibility,
  SLUG_PATTERN,
  z,
  type FolderRecord,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { hasCloudflareClientIp } from '../../lib/http/client-ip.ts';
import {
  buildTagFilterCondition,
  splitTagFilterDriver,
} from '../../lib/documents/tag-filter-sql.ts';
import { buildDocumentScope } from '../../lib/documents/document-scope.ts';
import {
  resolveListFolder,
  resolveListReader,
} from '../../lib/documents/list-reader.ts';
import { createRateLimitMiddleware } from '../../middlewares/rate-limit.ts';
import type { AppEnv } from '../../types.ts';

export const listRouter = new Hono<AppEnv>();

/** D1のドキュメント一覧クエリが返却するレコード型。 */
interface DocumentListRow {
  /** ドキュメントID(`slug`)。 */
  id: string;
  /** ドキュメントのタイトル。 */
  title: string;
  /** 本文の要約・抜粋(`null` の場合は未設定)。 */
  description: string | null;
  /** 有効期限日時(ISO 8601文字列、無期限時は `null`)。 */
  expires_at: string | null;
  /** ドキュメント公開範囲。 */
  visibility?: DocumentVisibility;
  /** 作成日時(ISO 8601文字列)。 */
  created_at: string;
  /** 添付ファイル数。 */
  attachment_count: number;
  /** 所属するフォルダの ID (所属しない場合は `null`)。 */
  folder_id: string | null;
  /** 所属するフォルダの正規の slug。 */
  folder_slug: string | null;
  /** 所属するフォルダの名前。 */
  folder_title: string | null;
  /** 所属するフォルダの公開範囲。 */
  folder_visibility: string | null;
}

/**
 * 一覧の取得に、IP 単位のレートリミットを適用する。
 *
 * 一覧は D1 の読み取りが多く、繰り返し呼ばれると無料枠を使い切る。
 * Web の SSR は Service Binding で呼び、クライアントの IP を渡さないため、
 * `cf-connecting-ip` を持つ要求 (API の直接の呼び出し) だけを数える。
 * SSR 経由のページの閲覧は、エッジの WAF のレート制限で抑える。
 */
listRouter.get(
  '/',
  createRateLimitMiddleware({
    action: 'document-list',
    limit: RATE_LIMIT_DOCUMENT_LIST_LIMIT,
    windowSeconds: RATE_LIMIT_DOCUMENT_LIST_WINDOW_SECONDS,
    skip: (c) => !hasCloudflareClientIp(c),
  }),
);

/**
 * ドキュメント一覧取得エンドポイント。
 *
 * 公開中で有効期限内のドキュメント一覧を新着順でページネーション返却する。
 * 総件数は数えず、次のページがあるかを `hasNext` で返す (件数に比例する読み取りを避けるため)。
 * クエリパラメーター `ids` にカンマ区切りでドキュメントID群が指定された場合は、該当ドキュメントのみを抽出する。
 * `ids` は形式の不正な ID と重複を除き、`MAX_DOCUMENT_LIST_IDS` 件を超える場合は 400 を返す。
 * 絞り込みは `mine`、`tag`、`folder` (と、子孫を含める `descendants`)、`q`、`expiry` を AND で組み合わせられる。`documentListFilterSchema` で検証し、不正な値は 400 を返す。
 * - `mine=true` (旧来の `owner=me` も同じ): ログイン中ユーザーが所有する全ドキュメントを抽出する
 * - `tag`: タグの式で絞る。タグ 1 件のほか、空白区切りの AND、縦棒の OR、括弧、タグの直前のハイフンの除外を使える
 *   (`parseTagFilter`)。パスコード保護の文書は、除外の式でも、`mine` を除いて照合させない。
 *   全体の一覧 (`mine`、`folder`、`ids` を指定しない) で、式が 1 つのタグか、AND の直下にタグを持つ場合は、
 *   そのタグ (先頭の 1 件) の索引から新しい順に読み、残りの式は読んだ行ごとに確かめる
 * - `folder`: そのフォルダ (slug または別名) の文書に絞る。存在しないフォルダは空の一覧を返す。
 *   パスコード保護のフォルダは、フォルダ管理者かフォルダの閲覧認証が無いと 401 を返す (`mine` との併用を除く)。
 *   フォルダ管理者には、そのフォルダの文書を公開範囲によらず返す
 * - `expiry`: 有効期限の状態で絞る (`approaching`: 期限が近い、`grace`: 期限切れで猶予の期間内、`never`: 無期限)。`mine` の指定が必要で、無ければ 400 を返す。`approaching` と `grace` は、期限の近い順に並べる。
 * - `q`: 題名に含まれる文字列で絞る (部分一致、ASCII の英字の大文字と小文字は区別しない)。`folder` か `mine` と一緒に指定しなければ 400 を返す
 * 各項目には、タグと所属するフォルダを含める。限定公開とパスコード保護のフォルダは、`mine` とフォルダの指定の
 * 一覧のほかでは、フォルダの slug が手がかりになるため含めない。
 * 概要(`description`)は本文の冒頭を含むため、所有者向けの一覧を除き、パスコード保護ドキュメントの分は `null` にする。
 * 保護ドキュメントを含む応答は、共有キャッシュに保存させない。
 */
listRouter.get('/', async (c) => {
  const pageParam = parseInt(c.req.query('page') || '1', 10);
  const page = Number.isFinite(pageParam) && pageParam > 0 ? pageParam : 1;

  const limitParam = parseInt(c.req.query('limit') || '12', 10);
  const limit =
    Number.isFinite(limitParam) && limitParam > 0
      ? Math.min(limitParam, 50)
      : 12;

  const offset = (page - 1) * limit;

  const filterResult = documentListFilterSchema.safeParse({
    // 旧来の `owner=me` は、`mine` と同じ絞り込みとして扱う。
    mine: c.req.query('owner') === 'me' ? 'true' : c.req.query('mine'),
    tag: c.req.query('tag'),
    folder: c.req.query('folder'),
    descendants: c.req.query('descendants'),
    q: c.req.query('q'),
    expiry: c.req.query('expiry'),
  });
  if (!filterResult.success) {
    return c.json(
      {
        error: {
          message: '絞り込みの指定の検証に失敗しました。',
          details: z.flattenError(filterResult.error),
        },
      },
      400,
    );
  }
  const filter = filterResult.data;
  const isMine = filter.mine === true;
  if (filter.q && !isMine && !filter.folder) {
    // 題名の検索は、範囲を絞らないと全件の走査になるため、フォルダか自分の文書の指定を必須にする。
    return c.json(
      {
        error: {
          message: '題名の検索には、folder か mine の指定が必要です。',
        },
      },
      400,
    );
  }

  if (filter.expiry && !isMine) {
    // 期限の状態での絞り込みは、管理の用途のため、自分の文書の一覧に限る。
    return c.json(
      {
        error: {
          message: '有効期限の絞り込みには、mine の指定が必要です。',
        },
      },
      400,
    );
  }

  let currentUser = null;
  if (isMine) {
    const reader = await resolveListReader(c);
    if (!reader.ok) {
      return reader.response;
    }
    currentUser = reader.user;
  }

  const rawIds = c.req.query('ids');
  let targetIds: string[] = [];
  if (!isMine && rawIds) {
    targetIds = [
      ...new Set(
        rawIds
          .split(',')
          .map((id) => id.trim())
          .filter((id) => SLUG_PATTERN.test(id)),
      ),
    ];

    if (targetIds.length > MAX_DOCUMENT_LIST_IDS) {
      return c.json(
        {
          error: {
            message: `一度に指定できるドキュメントIDは${MAX_DOCUMENT_LIST_IDS}件までです。`,
          },
        },
        400,
      );
    }

    if (targetIds.length === 0) {
      const emptyResponse: DocumentListResponse = {
        items: [],
        page,
        limit,
        hasNext: false,
      };
      return c.json(emptyResponse, 200);
    }
  }

  const nowIso = new Date().toISOString();

  try {
    // フォルダの指定を、フォルダの記録に解決する。
    let filterFolder: FolderRecord | null = null;
    let isFolderAdmin = false;
    let descendants: { showAll: boolean; includeBoundary: boolean } | null =
      null;
    if (filter.folder) {
      const resolved = await resolveListFolder(c, filter.folder, isMine);
      if (!resolved.ok) {
        return resolved.response;
      }
      filterFolder = resolved.folder;
      isFolderAdmin = resolved.isFolderAdmin;
      if (filter.descendants) {
        // 自分の文書の一覧は、自分の文書だけを読むため、子孫のフォルダを絞らない。
        descendants = {
          showAll: isMine || resolved.isFolderOwner,
          includeBoundary: resolved.hasViewAccess,
        };
      }
      if (!filterFolder) {
        // 存在しないフォルダは、エラーにせず空の一覧を返す。
        c.header('Cache-Control', 'private, no-cache, no-store');
        const emptyResponse: DocumentListResponse = {
          items: [],
          page,
          limit,
          hasNext: false,
        };
        return c.json(emptyResponse, 200);
      }
    }

    const scope = buildDocumentScope({
      mineUser: isMine ? currentUser : null,
      targetIds,
      folder: filterFolder,
      isFolderAdmin,
      descendants,
      titleQuery: filter.q,
      nowIso,
    });
    let whereClause = scope.where;
    const queryParams: unknown[] = [...scope.params];

    // 有効期限の状態の条件。猶予の期間も過ぎた文書 (実体が消える) は、猶予中に含めない。
    const nowDate = new Date(nowIso);
    if (filter.expiry === 'approaching') {
      whereClause += ' AND d.expires_at > ? AND d.expires_at <= ?';
      queryParams.push(nowIso, calculateApproachingCutoff(nowDate));
    } else if (filter.expiry === 'grace') {
      whereClause += ' AND d.expires_at <= ? AND d.expires_at > ?';
      queryParams.push(nowIso, calculateGraceCutoff(nowDate));
    } else if (filter.expiry === 'never') {
      whereClause += ' AND d.expires_at IS NULL';
    }

    // タグの条件を除いた条件と束縛値。ページの問い合わせは、駆動タグを使う場合にこれへ別の条件を足す。
    const baseWhere = whereClause;
    const baseParams = [...queryParams];
    if (filter.tag) {
      const tagCondition = buildTagFilterCondition(filter.tag, 'd.id');
      whereClause += ` AND ${tagCondition.sql}`;
      queryParams.push(...tagCondition.params);
      if (!isMine) {
        // パスコード保護の文書は一覧でタグを伏せるため、タグの絞り込みでも照合させない。
        whereClause += " AND d.visibility != 'protected'";
      }
    }

    // 全体の公開一覧にタグの式がある場合は、タグの索引から新しい順に読み始める。
    // 自分の一覧、フォルダの一覧、ID の指定は、それぞれの索引で絞れるため対象にしない。
    const driverSplit =
      filter.tag && !isMine && !filterFolder && targetIds.length === 0
        ? splitTagFilterDriver(filter.tag)
        : null;
    let pageFrom = 'documents d';
    let pageWhere = whereClause;
    let pageParams = queryParams;
    // 期限の近い順に並べると、期限接近と猶予中の整理の優先度が分かる。無期限は並べ替えの意味がない。
    let pageOrder =
      filter.expiry === 'approaching' || filter.expiry === 'grace'
        ? 'd.expires_at ASC, d.created_at DESC, d.id'
        : 'd.created_at DESC, d.id';
    if (driverSplit) {
      pageFrom =
        'document_tags dt CROSS JOIN documents d ON d.id = dt.document_id';
      pageWhere = `dt.tag = ? AND ${baseWhere}`;
      pageParams = [driverSplit.driver, ...baseParams];
      if (driverSplit.rest) {
        const restCondition = buildTagFilterCondition(driverSplit.rest, 'd.id');
        pageWhere += ` AND ${restCondition.sql}`;
        pageParams.push(...restCondition.params);
      }
      // 基本の条件が公開のみに絞るため、保護の除外は重ねた確認である。タグの照合の漏れを防ぐ。
      pageWhere += " AND d.visibility != 'protected'";
      pageOrder = 'dt.doc_created_at DESC, dt.document_id';
    }

    const listQuery = `
      SELECT
        d.id,
        d.title,
        d.description,
        d.expires_at,
        d.visibility,
        d.created_at,
        d.folder_id,
        fo.slug AS folder_slug,
        fo.title AS folder_title,
        fo.effective_visibility AS folder_visibility,
        (SELECT COUNT(*) FROM attachments a WHERE a.document_id = d.id) AS attachment_count
      FROM ${pageFrom}
      LEFT JOIN folders fo ON fo.id = d.folder_id
      WHERE ${pageWhere}
      ORDER BY ${pageOrder}
      LIMIT ? OFFSET ?
    `;

    const listStatement = c.env.DB.prepare(listQuery).bind(
      ...pageParams,
      limit + 1,
      offset,
    );
    const listResult = await listStatement.all<DocumentListRow>();
    // 次のページの有無は、1 件多く読んで判定する。総件数は数えない。
    const fetchedRows = listResult.results ?? [];
    const hasNext = fetchedRows.length > limit;
    const rows = hasNext ? fetchedRows.slice(0, limit) : fetchedRows;

    // このページの文書のタグを、1 回の問い合わせでまとめて引く。
    const tagsByDocument = new Map<string, string[]>();
    if (rows.length > 0) {
      const tagResult = await c.env.DB.prepare(
        `SELECT document_id, tag FROM document_tags
        WHERE document_id IN (SELECT value FROM json_each(?))
        ORDER BY tag`,
      )
        .bind(JSON.stringify(rows.map((row) => row.id)))
        .all<{ document_id: string; tag: string }>();
      for (const tagRow of tagResult.results ?? []) {
        const tags = tagsByDocument.get(tagRow.document_id) ?? [];
        tags.push(tagRow.tag);
        tagsByDocument.set(tagRow.document_id, tags);
      }
    }

    // 所有者向けの一覧とフォルダを指定した一覧は、フォルダの URL をすでに知る要求に限られる。
    // それ以外の一覧は、公開のフォルダだけを含める。
    const revealsFolders = isMine || filterFolder !== null;
    const items: DocumentListItem[] = rows.map((row) => {
      const isMaskedProtected = !isMine && row.visibility === 'protected';
      const item: DocumentListItem = {
        id: row.id,
        title: row.title,
        description: isMaskedProtected ? null : (row.description ?? null),
        expiresAt: row.expires_at,
        visibility: row.visibility ?? 'public',
        createdAt: row.created_at,
        attachmentCount: Number(row.attachment_count || 0),
      };
      if (!isMaskedProtected) {
        item.tags = tagsByDocument.get(row.id) ?? [];
      }
      if (!row.folder_id) {
        item.folder = null;
      } else if (
        row.folder_slug &&
        row.folder_title &&
        (revealsFolders || row.folder_visibility === 'public')
      ) {
        item.folder = {
          id: row.folder_id,
          slug: row.folder_slug,
          title: row.folder_title,
        };
      }
      return item;
    });

    if (
      isMine ||
      filterFolder !== null ||
      items.some((item) => item.visibility === 'protected')
    ) {
      c.header('Cache-Control', 'private, no-cache, no-store');
    } else {
      c.header('Cache-Control', 'public, max-age=10, s-maxage=30');
    }

    const responsePayload: DocumentListResponse = {
      items,
      page,
      limit,
      hasNext,
    };

    return c.json(responsePayload, 200);
  } catch (error) {
    console.error('D1ドキュメント一覧取得エラー:', error);
    return c.json(
      {
        error: {
          message: 'ドキュメント一覧の取得に失敗しました。',
        },
      },
      500,
    );
  }
});
