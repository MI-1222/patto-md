/**
 * フォルダの slug、階層、件数に関する制約値。
 *
 * @module
 */

import {
  DOCUMENT_VISIBILITIES,
  MAX_TITLE_LENGTH,
  MIN_TITLE_LENGTH,
} from './document.ts';

/** フォルダの slug の最小文字数。 */
export const MIN_FOLDER_SLUG_LENGTH = 3;

/** フォルダの slug の最大文字数。 */
export const MAX_FOLDER_SLUG_LENGTH = 40;

/**
 * フォルダの slug の形式。
 *
 * 小文字の英数字とハイフンだけを使い、ハイフンは先頭、末尾、連続を許さない。
 * 長さは `MIN_FOLDER_SLUG_LENGTH` と `MAX_FOLDER_SLUG_LENGTH` で別に検査する。
 */
export const FOLDER_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** ランダムに生成するフォルダの slug の既定の文字数。 */
export const RANDOM_FOLDER_SLUG_LENGTH = 12;

/**
 * ランダムに生成するフォルダの slug の最小文字数。
 * 推測されにくさに頼る URL のため、36 種の文字で 8 文字 (約 2.8 兆通り) を下限にする。
 */
export const MIN_RANDOM_FOLDER_SLUG_LENGTH = 8;

/**
 * フォルダの slug として使えない予約語。
 *
 * サービスの機能名や、将来の経路と紛らわしい語を含む。
 * 別名にも同じ制限を適用する。比較は小文字にそろえた後の完全一致で行う。
 */
export const RESERVED_FOLDER_SLUGS = [
  'about',
  'abuse',
  'admin',
  'administrator',
  'aliases',
  'all',
  'api',
  'assets',
  'auth',
  'create',
  'delete',
  'docs',
  'documents',
  'edit',
  'explore',
  'folder',
  'folders',
  'health',
  'help',
  'index',
  'login',
  'logout',
  'mcp',
  'migrate',
  'mine',
  'new',
  'null',
  'oauth',
  'privacy',
  'resolve',
  'root',
  'search',
  'settings',
  'static',
  'support',
  'system',
  'tag',
  'tags',
  'terms',
  'tokens',
  'undefined',
  'upload',
  'user',
  'users',
  'www',
] as const;

/** フォルダの公開範囲の選択肢リスト。文書の公開範囲と同じ値を使う。 */
export const FOLDER_VISIBILITIES = DOCUMENT_VISIBILITIES;

/** 1 つのフォルダに付けられる別名の最大件数。 */
export const MAX_FOLDER_ALIASES = 5;

/** フォルダの名前の最小文字数。文書のタイトルと同じ値を使う。 */
export const MIN_FOLDER_TITLE_LENGTH = MIN_TITLE_LENGTH;

/** フォルダの名前の最大文字数。文書のタイトルと同じ値を使う。 */
export const MAX_FOLDER_TITLE_LENGTH = MAX_TITLE_LENGTH;

/** 1 人が所有できるフォルダの最大件数 (階層の子フォルダも含む)。 */
export const MAX_FOLDERS_PER_OWNER = 100;

/**
 * フォルダの階層の最大の段数。最上位のフォルダを 1 段として数える。
 * 最上位の深さが 0 なので、深さは 0 以上 `MAX_FOLDER_DEPTH` 未満になる。
 */
export const MAX_FOLDER_DEPTH = 10;
