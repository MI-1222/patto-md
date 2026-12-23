/**
 * D1データベースのエンティティ型定義。
 *
 * @module
 */

import type { OAUTH_PROVIDERS } from '../constants/auth.ts';
import type {
  DOCUMENT_REVISION_ACTOR_KINDS,
  DOCUMENT_REVISION_SOURCES,
  DOCUMENT_STATUSES,
  DOCUMENT_VISIBILITIES,
} from '../constants/document.ts';

/**
 * ドキュメントの公開状態を表すステータス型。
 *
 * @useDeclaredType
 */
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

/**
 * ドキュメントの公開範囲を表す型。
 *
 * @useDeclaredType
 */
export type DocumentVisibility = (typeof DOCUMENT_VISIBILITIES)[number];

/**
 * ドキュメント所有者のOAuth認証プロバイダ種別。
 *
 * @useDeclaredType
 */
export type OwnerProvider = (typeof OAUTH_PROVIDERS)[number];

/** D1 `documents` テーブルのレコード型。 */
export interface DocumentRecord {
  /** 公開用Slug(NanoID 12文字)。 */
  id: string;

  /** ドキュメントのタイトル。 */
  title: string;

  /** 本文の要約・抜粋(`null` の場合は未設定)。 */
  description: string | null;

  /** R2上に保存されたMarkdown本文のオブジェクトキー。 */
  content_r2_key: string;

  /** ドキュメントの公開ステータス。 */
  status: DocumentStatus;

  /** 有効期限日時(ISO 8601文字列、`null` の場合は無期限)。 */
  expires_at: string | null;

  /** 特権操作(削除・設定変更・所有権移譲)用トークンの `SHA-256` ハッシュ値。 */
  edit_token_hash: string | null;

  /** 本文更新専用トークンの `SHA-256` ハッシュ値。 */
  modify_token_hash: string | null;

  /** OAuth連携後の所有者ユーザー識別子。 */
  owner_user_id: string | null;

  /** 所有者ユーザーの認証プロバイダ種別。 */
  owner_provider: OwnerProvider | null;

  /** ドキュメントの公開範囲。 */
  visibility: DocumentVisibility;

  /** パスコード保護時の照合用ハッシュ値。 */
  passcode_hash: string | null;

  /** 所属するフォルダの ID (`null` の場合は、どのフォルダにも属さない)。 */
  folder_id: string | null;

  /** リビジョン履歴を保存する場合は 1、保存しない場合は 0。 */
  revisions_enabled: number;

  /** レコード作成日時(ISO 8601文字列)。 */
  created_at: string;

  /** レコード最終更新日時(ISO 8601文字列)。 */
  updated_at: string;
}

/** D1 `attachments` テーブルのレコード型。 */
export interface AttachmentRecord {
  /** 添付ファイルの一意識別子(UUID)。 */
  id: string;

  /** 所属するドキュメントのID。 */
  document_id: string;

  /** アップロード元のファイル名。 */
  file_name: string;

  /** ファイルサイズ(バイト単位)。 */
  file_size: number;

  /** ファイルのMIMEタイプ。 */
  mime_type: string;

  /** R2上に保存された添付ファイルのオブジェクトキー。 */
  r2_key: string;

  /** レコード作成日時(ISO 8601文字列)。 */
  created_at: string;
}

/**
 * リビジョンを作った更新の経路を表す型。
 *
 * @useDeclaredType
 */
export type DocumentRevisionSource = (typeof DOCUMENT_REVISION_SOURCES)[number];

/**
 * リビジョンを作った更新の実行者の種別を表す型。
 *
 * @useDeclaredType
 */
export type DocumentRevisionActorKind =
  (typeof DOCUMENT_REVISION_ACTOR_KINDS)[number];

/**
 * D1 `document_revisions` テーブルのレコード型。
 *
 * 更新によって置き換えられた版を表す。`title` と `content_r2_key` は置き換えられた版の内容、
 * `created_at` と `created_by_*` と `created_via` は、その版を置き換えた更新を表す。
 */
export interface DocumentRevisionRecord {
  /** リビジョンの一意識別子(UUID)。 */
  id: string;

  /** 親ドキュメントのID。 */
  document_id: string;

  /** 文書ごとの通し番号(1 から増え、再利用しない)。 */
  revision_number: number;

  /** 置き換えられた版のタイトル。 */
  title: string;

  /** 置き換えられた版の Markdown 本文の R2 オブジェクトキー。 */
  content_r2_key: string;

  /** この版を置き換えた更新の日時(ISO 8601文字列)。 */
  created_at: string;

  /** この版を置き換えた利用者の識別子。トークンだけで更新した場合は `null`。 */
  created_by_user_id: string | null;

  /** この版を置き換えた利用者の認証プロバイダ。トークンだけで更新した場合は `null`。 */
  created_by_provider: OwnerProvider | null;

  /** この版を置き換えた更新の経路。 */
  created_via: DocumentRevisionSource;
}

/** D1 `abuse_reports` テーブルのレコード型。 */
export interface AbuseReportRecord {
  /** 通報レコードの一意識別子(自動採番)。 */
  id: number;

  /** 通報対象ドキュメントのID。 */
  document_id: string;

  /** 通報者のIPアドレスハッシュ値。 */
  reporter_ip_hash: string;

  /** 通報理由テキスト(`null` の場合は未入力)。 */
  reason: string | null;

  /** レコード作成日時(ISO 8601文字列)。 */
  created_at: string;
}
