/**
 * Cloudflare Workers API の型定義。
 *
 * @module
 */

import type {
  AuthUser,
  CapabilityTokenType,
  DocumentVisibility,
  FolderRecord,
  OwnerProvider,
  TokenScope,
} from '@patto-md/shared';

/**
 * Cloudflare Workers の環境バインディングおよびカスタム環境変数の型定義。
 * (`wrangler types` で自動生成されるグローバルな `Env` 型のエイリアスと補完定義)
 */
export type AppBindings = Env & {
  /** Discord OAuth2 クライアントID。 */
  DISCORD_CLIENT_ID?: string;
  /** Discord OAuth2 クライアントシークレット。 */
  DISCORD_CLIENT_SECRET?: string;
  /** GitHub OAuth2 クライアントID。 */
  GITHUB_CLIENT_ID?: string;
  /** GitHub OAuth2 クライアントシークレット。 */
  GITHUB_CLIENT_SECRET?: string;
  /** OAuth コールバックURLの解決用ベースURL。 */
  AUTH_REDIRECT_BASE_URL?: string;
  /** JWT 署名用シークレットキー。 */
  JWT_SECRET?: string;
  /**
   * ログインしていない利用者の文書の作成を許すか。`true` か `false` の文字列で、未設定は `true`。
   * 値の解釈は `resolveAllowAnonymousUpload` (`lib/policy/site-config.ts`) が持つ。
   */
  ALLOW_ANONYMOUS_UPLOAD?: string;
  /**
   * 編集を許可する保護フォルダの slug のカンマ区切り。未設定は、編集をフォルダで制限しない。
   * 値の解釈は `resolveEditProtectedFolders` (`lib/policy/site-config.ts`) が持つ。
   */
  EDIT_PROTECTED_FOLDERS?: string;
  /** 文書ごとの同時編集の部屋 (`CollabRoom`)。`wrangler types` の再生成までは、ここで型を補う。 */
  COLLAB_ROOM: DurableObjectNamespace;
};

/** 認証済みドキュメント情報レコード。 */
export interface AuthenticatedDocument {
  /** ドキュメントID(Slug)。 */
  id: string;

  /** ドキュメントのタイトル。 */
  title: string;

  /** 本文の要約・抜粋(`null` の場合は未設定)。 */
  description: string | null;

  /** R2上に保存されたMarkdown本文のオブジェクトキー。 */
  content_r2_key: string;

  /** ドキュメントの公開ステータス。 */
  status: string;

  /** 有効期限日時(ISO 8601文字列、`null` の場合は無期限)。 */
  expires_at: string | null;

  /** 特権操作用トークンの `SHA-256` ハッシュ値。 */
  edit_token_hash: string | null;

  /** 本文更新専用トークンの `SHA-256` ハッシュ値。 */
  modify_token_hash: string | null;

  /** 所有者ユーザー識別子。 */
  owner_user_id: string | null;

  /** 所有者認証プロバイダ種別。 */
  owner_provider: OwnerProvider | null;

  /** 公開範囲。 */
  visibility: DocumentVisibility;

  /** パスコード照合用ハッシュ値。 */
  passcode_hash: string | null;

  /** 所属するフォルダの ID。所属しない場合は `null`。取得する問い合わせによっては含まれない。 */
  folder_id?: string | null;

  /** リビジョン履歴を保存する場合は 1、保存しない場合は 0。取得する問い合わせによっては含まれない。 */
  revisions_enabled?: number;

  /** 本文の大きさ (バイト)。取得する問い合わせによっては含まれない。 */
  content_size?: number;

  /** OGP 画像の R2 キー。無い場合は `null`。取得する問い合わせによっては含まれない。 */
  ogp_image_key?: string | null;

  /** OGP 画像の大きさ (バイト)。取得する問い合わせによっては含まれない。 */
  ogp_image_size?: number | null;

  /** 同時編集中の期限 (ISO 8601文字列)。期限より前は、部屋の外からの本文の更新を拒否する。取得する問い合わせによっては含まれない。 */
  collab_until?: string | null;

  /** レコード作成日時(ISO 8601文字列)。 */
  created_at: string;

  /** レコード最終更新日時(ISO 8601文字列)。 */
  updated_at: string;
}

/** 認証トークンにより認可されたロール(`edit` または `modify`)。 */
export type CapabilityTokenRole = CapabilityTokenType;

/**
 * 認可ミドルウェアがトークンから解決した利用者の情報。
 *
 * PAT のほか、MCP では OAuth のアクセストークンもこの形にする。REST の API は PAT だけを解決する。
 */
export interface PatAuthContext {
  /** トークンレコードの一意識別子(UUID)。アクセストークンの場合は許可の ID。 */
  tokenId: string;
  /** 不変ユーザー識別子(`${provider}:${providerUserId}`)。 */
  userId: string;
  /** トークンの識別表示名。アクセストークンの場合はクライアントの名前。 */
  name: string;
  /** 付与された認可スコープ配列。 */
  scopes: TokenScope[];
  /** MCP の OAuth のアクセストークンで解決した場合の `client_id`。PAT の場合は無い。 */
  oauthClientId?: string;
}

/** Hono アプリケーションで使用する環境定義型。 */
export type AppEnv = {
  Bindings: AppBindings;
  Variables: {
    /** 認証ミドルウェアによって検証・解決されたドキュメントレコード。 */
    authDoc?: AuthenticatedDocument;
    /** 検証されたトークンの認可ロール(`edit` または `modify`)。 */
    tokenRole?: CapabilityTokenRole;
    /** 認証セッションミドルウェアによって検証・解決されたログインユーザー情報。 */
    user?: AuthUser | null;
    /** トークンから解決した利用者。REST では PAT、MCP では PAT かアクセストークン。 */
    patUser?: PatAuthContext | null;
    /** パスコード照合の前段で解決された、対象のフォルダ。 */
    verifyTargetFolder?: FolderRecord;
    /** OAuth のクライアント認証ミドルウェアが解決した、クライアントと要求のフォーム。 */
    oauthClient?: { clientId: string; form: URLSearchParams };
  };
};
