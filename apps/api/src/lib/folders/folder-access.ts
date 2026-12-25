/**
 * フォルダの認可の共通処理。
 *
 * フォルダの API と、フォルダ配下の文書・添付画像の配信が、同じ判定を使う。
 *
 * @module
 */

import {
  CAPABILITY_TOKEN_PATTERN,
  type FolderRecord,
  verifyTokenHash,
} from '@patto-md/shared';
import type { Context } from 'hono';
import type { AppEnv } from '../../types.ts';
import { extractBearerToken } from '../auth/bearer.ts';
import { type FolderOwner, resolveAccessRoot } from './read.ts';
import { isPat, parseUserId } from '../auth/pat.ts';
import {
  extractFolderViewTokenFromCookie,
  getFolderViewSubject,
  resolveViewTokenSecret,
  verifyViewToken,
} from '../auth/view-token.ts';
import { resolvePatAuth, resolveSessionUser } from '../auth/request-user.ts';
import { errorBody } from '../http/responses.ts';

/**
 * Bearer が、利用者を表すトークンかを判定する。
 *
 * PAT のほか、MCP の認可ミドルウェアが解決したアクセストークンを含む。
 * REST の要求はアクセストークンを解決しないため、PAT に限る。
 *
 * @param c - 要求のコンテキスト。
 * @param bearer - 要求の Bearer の値。
 */
function isUserToken(c: Context<AppEnv>, bearer: string): boolean {
  return isPat(bearer) || c.get('patUser')?.oauthClientId !== undefined;
}

/** 要求の送り主を特定した結果。 */
export type Requester =
  | { kind: 'anonymous' }
  | { kind: 'user'; owner: FolderOwner }
  | { kind: 'rejected'; response: Response };

/**
 * 要求の送り主を、PAT またはセッションから特定する。
 *
 * PAT があれば PAT の利用者、無ければセッションの利用者とする。どちらも無ければ匿名とする。
 * 形式の壊れた PAT、無効な PAT、必要なスコープの無い PAT は拒否する。匿名として扱わない。
 * フォルダの管理用トークンは、ここでは扱わない (`authorizeFolderAdmin` が照合する)。
 * MCP の認可で解決したアクセストークンは、PAT と同じに扱う。
 *
 * @param c - 要求のコンテキスト。
 * @param scope - PAT に要求するスコープ。
 * @returns 送り主。
 */
export async function resolveRequester(
  c: Context<AppEnv>,
  scope: 'documents:read' | 'documents:write' | 'documents:delete',
): Promise<Requester> {
  const bearer = extractBearerToken(c.req.header('Authorization'));
  if (bearer && !isUserToken(c, bearer)) {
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
          errorBody(`操作に必要な権限(${scope})がありません。`),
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
export type AdminCheck =
  | {
      ok: true;
      /** 権限の根拠。`owner` は所有者のセッションまたは PAT、`edit-token` は管理用トークン。 */
      via: 'owner' | 'edit-token';
    }
  | { ok: false; response: Response };

/**
 * 要求が、フォルダの管理者 (所有者のセッション、管理用トークン、所有者の PAT) によるものかを確かめる。
 *
 * 管理用トークンは `edit` だけを受け付け、本文更新用 (`modify`) のトークンは受け付けない。
 * 管理用トークンが一致しない場合は、所有者のセッションがあれば認可する。
 * PAT は、所有者と同じ利用者で、操作に必要なスコープを持つ場合に限る。
 * この説明と図の PAT は、MCP の認可で解決したアクセストークンを含む。
 *
 * `Authorization` の Bearer の形式ごとの判定を次の図に示す。
 * PAT の場合は、拒否してもセッションの確認へは進まない。
 *
 * ```mermaid
 * flowchart TD
 *   Kind{"Bearer の形式"} -->|"PAT"| Pat{"PAT の有効性と<br>スコープ"}
 *   Pat -->|"無効、またはスコープ不足"| Rejected["401 または 403"]
 *   Pat -->|"有効"| PatOwner{"PAT の利用者が<br>フォルダの所有者"}
 *   PatOwner -->|"はい"| Owner["ok（owner）"]
 *   PatOwner -->|"いいえ"| Forbidden["403"]
 *   Kind -->|"ケイパビリティトークンの形式"| Token{"フォルダの edit トークンと<br>一致"}
 *   Token -->|"一致"| Via{"所有者のセッションも<br>併せて持つ"}
 *   Via -->|"はい"| Owner
 *   Via -->|"いいえ"| EditToken["ok（edit-token）"]
 *   Token -->|"不一致"| Session{"セッションの利用者"}
 *   Kind -->|"Bearer なし、またはその他の形式"| Session
 *   Session -->|"所有者"| Owner
 *   Session -->|"所有者ではない"| Forbidden
 *   Session -->|"なし"| NoSession["401（Bearer なし、形式の不正）<br>403（edit トークンの不一致）"]
 * ```
 *
 * @param c - 要求のコンテキスト。
 * @param folder - 対象のフォルダ。
 * @param scope - PAT に要求するスコープ。
 * @returns 権限があれば `ok`。無ければ、返すべき応答。
 */
export async function authorizeFolderAdmin(
  c: Context<AppEnv>,
  folder: FolderRecord,
  scope: 'documents:read' | 'documents:write' | 'documents:delete',
): Promise<AdminCheck> {
  const bearer = extractBearerToken(c.req.header('Authorization'));
  const isOwner = (owner: FolderOwner) =>
    folder.owner_user_id === owner.ownerUserId &&
    folder.owner_provider === owner.ownerProvider;

  /** Bearer が PAT でも管理用トークンの形式でもない場合に `true`。 */
  let isMalformedBearer = false;

  if (bearer) {
    if (isUserToken(c, bearer)) {
      const requester = await resolveRequester(c, scope);
      if (requester.kind === 'rejected') {
        return { ok: false, response: requester.response };
      }
      return requester.kind === 'user' && isOwner(requester.owner)
        ? { ok: true, via: 'owner' }
        : {
            ok: false,
            response: c.json(errorBody('操作を行う権限がありません。'), 403),
          };
    }
    if (CAPABILITY_TOKEN_PATTERN.test(bearer)) {
      if (await verifyTokenHash(bearer, folder.edit_token_hash)) {
        // 所有者のセッションも併せて持つ場合は、所有者として扱う。
        const sessionUser = await resolveSessionUser(c);
        return {
          ok: true,
          via:
            sessionUser &&
            isOwner({
              ownerProvider: sessionUser.provider,
              ownerUserId: sessionUser.providerUserId,
            })
              ? 'owner'
              : 'edit-token',
        };
      }
    } else {
      isMalformedBearer = true;
    }
    // 管理用トークンが一致しない場合と、形式の違う Bearer (文書の閲覧トークンなど) の場合も、
    // 所有者のセッションがあれば認可する (文書の編集と同じ扱い)。
  }

  const sessionUser = await resolveSessionUser(c);
  if (!sessionUser) {
    if (isMalformedBearer) {
      return {
        ok: false,
        response: c.json(errorBody('無効な認証トークン形式です。'), 401),
      };
    }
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
    ? { ok: true, via: 'owner' }
    : {
        ok: false,
        response: c.json(errorBody('操作を行う権限がありません。'), 403),
      };
}

/**
 * 要求が、保護のフォルダの閲覧認証 (パスコード照合で発行した閲覧トークン) を持つかを確かめる。
 *
 * トークンは、フォルダ専用の Cookie か、`Authorization` の Bearer で受け取る。
 * 署名の鍵に現在のパスコードのハッシュを含むため、パスコードを変えると発行済みのトークンは無効になる。
 * 保護を継承する子孫のフォルダは、パスコードを照合する境界のフォルダ (自分を含めて最も近い保護のフォルダ) の、
 * 閲覧認証で判定する。
 *
 * @param c - 要求のコンテキスト。
 * @param folder - 対象のフォルダ。
 * @returns 有効な閲覧認証があれば `true`。
 */
export async function hasFolderViewAccess(
  c: Context<AppEnv>,
  folder: FolderRecord,
): Promise<boolean> {
  const accessRoot = await resolveAccessRoot(c.env.DB, folder);
  if (!accessRoot?.passcode_hash) {
    return false;
  }
  const secret = resolveViewTokenSecret(c.env, accessRoot.passcode_hash);
  const subject = getFolderViewSubject(accessRoot.id);
  const cookieToken = extractFolderViewTokenFromCookie(
    c.req.header('Cookie'),
    accessRoot.id,
  );
  if (cookieToken && (await verifyViewToken(cookieToken, subject, secret))) {
    return true;
  }
  const bearer = extractBearerToken(c.req.header('Authorization'));
  return Boolean(bearer && (await verifyViewToken(bearer, subject, secret)));
}

/** フォルダへの投稿の可否を確かめた結果。 */
export type PostCheck = { ok: true } | { ok: false; response: Response };

/**
 * 要求が、フォルダへ文書を投稿 (登録、移動) してよいかを確かめる。
 *
 * - フォルダの管理者は、投稿の受け付けの設定によらず投稿できる。
 * - 管理者以外は、フォルダが投稿を受け付けている (`accept_submissions`) 場合に限る。
 * - パスコード保護のフォルダは、管理者以外にフォルダの閲覧認証も要る。
 *
 * @param c - 要求のコンテキスト。
 * @param folder - 投稿先のフォルダ。
 * @returns 投稿できる場合は `ok`。できない場合は、返すべき応答。
 */
export async function authorizeFolderPost(
  c: Context<AppEnv>,
  folder: FolderRecord,
): Promise<PostCheck> {
  if ((await authorizeFolderAdmin(c, folder, 'documents:write')).ok) {
    return { ok: true };
  }
  if (folder.accept_submissions !== 1) {
    return {
      ok: false,
      response: c.json(
        errorBody('このフォルダは投稿を受け付けていません。'),
        403,
      ),
    };
  }
  if (
    folder.effective_visibility === 'protected' &&
    !(await hasFolderViewAccess(c, folder))
  ) {
    return {
      ok: false,
      response: c.json(
        errorBody('このフォルダへの投稿には、パスコードの照合が必要です。'),
        401,
      ),
    };
  }
  return { ok: true };
}
