/**
 * フォルダ、別名、タグの D1 エンティティ型定義。
 *
 * @module
 */

import type { DOCUMENT_VISIBILITIES } from '../constants/document.ts';
import type { OwnerProvider } from './document.ts';

/**
 * フォルダの公開範囲を表す型。文書の公開範囲と同じ値を使う。
 *
 * @useDeclaredType
 */
export type FolderVisibility = (typeof DOCUMENT_VISIBILITIES)[number];

/** D1 `folders` テーブルのレコード型。 */
export interface FolderRecord {
  /** フォルダの一意識別子。 */
  id: string;

  /** 正規の URL に使う slug (`/f/<slug>`)。小文字の英数字とハイフンだけを使う。 */
  slug: string;

  /** フォルダの名前。 */
  title: string;

  /** フォルダの説明 (`null` の場合は未設定)。 */
  description: string | null;

  /** OAuth 連携後の所有者ユーザー識別子 (`null` の場合は匿名で作られたフォルダ)。 */
  owner_user_id: string | null;

  /** 所有者ユーザーの認証プロバイダ種別。 */
  owner_provider: OwnerProvider | null;

  /** 親のフォルダの ID (最上位のフォルダは `null`)。 */
  parent_id: string | null;

  /** 祖先から自分までの ID を `/` で囲んでつないだ経路 (例: `/rootid/childid/`)。子孫の範囲検索に使う。 */
  path: string;

  /** 最上位を 0 とする深さ。 */
  depth: number;

  /** 自分に設定した公開範囲。 */
  visibility: FolderVisibility;

  /** 祖先と自分の公開範囲のうち、最も厳しいもの。祖先から継承した結果で、子孫の保護の判定の元になる。 */
  effective_visibility: FolderVisibility;

  /** パスコードを照合するフォルダの ID。自分を含めて最も近い保護されたフォルダで、保護されていなければ `null`。 */
  access_root_id: string | null;

  /** パスコード保護時の照合用ハッシュ値。 */
  passcode_hash: string | null;

  /** 部分木の文書で使えるタグの種類の上限 (`null` の場合は既定の上限)。 */
  tag_limit: number | null;

  /** 他のユーザーからの投稿を受け付けるか (`1`: 受け付ける、`0`: 受け付けない)。 */
  accept_submissions: 0 | 1;

  /** 管理用 (`edit`) トークンの `SHA-256` ハッシュ値。 */
  edit_token_hash: string | null;

  /** レコード作成日時 (ISO 8601 文字列)。 */
  created_at: string;

  /** レコード最終更新日時 (ISO 8601 文字列)。 */
  updated_at: string;
}

/** D1 `folder_aliases` テーブルのレコード型。 */
export interface FolderAliasRecord {
  /** 別名の slug。フォルダの slug および他の別名と重複しない。 */
  alias_slug: string;

  /** 別名が指すフォルダの ID。 */
  folder_id: string;

  /** レコード作成日時 (ISO 8601 文字列)。 */
  created_at: string;
}

/** D1 `document_tags` テーブルのレコード型。 */
export interface DocumentTagRecord {
  /** タグを付けた文書の ID。 */
  document_id: string;

  /** 正規化済みのタグ。 */
  tag: string;

  /** タグを付けた文書の作成日時の写し。タグごとに文書を新しい順に読むための列で、文書の作成日時と一致する。 */
  doc_created_at: string;

  /** レコード作成日時 (ISO 8601 文字列)。 */
  created_at: string;
}
