/**
 * MCP ツールの応答に入れる、一覧の項目の文面を組み立てる。
 *
 * @module
 */

import {
  calculateApproachingCutoff,
  calculateGraceEndsAt,
  type FolderRecord,
  resolveExpiryState,
} from '@patto-md/shared';
import type { ManagedDocumentRow } from '../documents/managed-documents.ts';

/**
 * 他の利用者が書いた文字列を、一覧の 1 項目の中に収まる 1 行にする。
 *
 * タイトルや概要に含まれる改行や制御文字で、偽の項目行を作られないように、空白に置き換える。
 * 絵文字の合字などに使う ZWJ (U+200D) と ZWNJ (U+200C) は、文字の一部のため残す。
 *
 * @param value - タイトル、概要、フォルダ名など、利用者が入力した文字列。
 * @returns 改行と制御文字を空白にして、連続する空白をまとめた文字列。
 */
export function toSingleLine(value: string): string {
  return value
    .replace(/[\p{Cc}\u2028\u2029]|(?![\u200c\u200d])\p{Cf}/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 一覧のページの状況を、利用者向けの文面にする。
 *
 * 総件数は数えないため、このページの件数と、次のページの有無だけを示す。
 *
 * @param options - ページ番号、1 ページの件数、このページの件数、次のページの有無。
 * @returns 状況を表す行 (空の行は含まない)。
 */
export function formatPageSummary(options: {
  page: number;
  limit: number;
  count: number;
  hasNext: boolean;
}): string[] {
  const { page, limit, count, hasNext } = options;
  if (count === 0) {
    return page === 1
      ? ['該当: 0件']
      : [
          `ページ ${page} (1 ページ ${limit}件): 指定のページは範囲外です。page: 1 から確認してください。`,
        ];
  }
  return [
    `ページ ${page} (このページ ${count}件、1 ページ ${limit}件)`,
    hasNext
      ? `次のページがあります (page: ${page + 1} を指定)。`
      : 'これが最後のページです。',
  ];
}

/**
 * 有効期限の状態を、利用者向けの 1 行の文面にする。
 *
 * @param expiresAt - 有効期限の ISO 8601 文字列。無期限は `null`。
 * @param now - 判定に使う現在日時。
 * @returns 状態と日時を含む文面。
 */
export function describeExpiry(expiresAt: string | null, now: Date): string {
  const state = resolveExpiryState(expiresAt, now);
  if (state === 'permanent' || expiresAt === null) {
    return '無期限';
  }
  if (state === 'grace') {
    return `${expiresAt} (期限切れ。猶予期間のため、${calculateGraceEndsAt(expiresAt)} までに再公開しないと実体が削除される)`;
  }
  if (state === 'purged') {
    return `${expiresAt} (期限切れ。猶予期間も終了)`;
  }
  return new Date(expiresAt).getTime() <=
    new Date(calculateApproachingCutoff(now)).getTime()
    ? `${expiresAt} (期限が近い)`
    : `${expiresAt} (期限内)`;
}

/**
 * 管理対象の文書 1 件を、一覧の項目の文面にする。
 *
 * パスコード保護の文書の概要は、所有者以外には含めない。概要は本文の冒頭を含むためである。
 *
 * @param row - 文書の行。
 * @param context - 文面の組み立てに使う値。
 * @returns 複数行の文面。
 */
export function formatManagedDocument(
  row: ManagedDocumentRow,
  context: {
    /** 文書の公開 URL。 */
    publicUrl: string;
    /** 一覧を要求した利用者が、この文書の所有者か。 */
    isOwnedByRequester: boolean;
    /** 文書のタグ。 */
    tags: string[];
    /** 判定に使う現在日時。 */
    now: Date;
  },
): string {
  // 概要は本文の冒頭を含む。凍結中の文書は、get_document も内容を返さないため、所有者以外には含めない。
  const showsDescription =
    row.description &&
    (context.isOwnedByRequester ||
      (row.visibility !== 'protected' && row.status !== 'suspended'));
  return [
    // 他の利用者が書いたタイトルより先に、本物の ID を置く。
    `- ID: ${row.id}`,
    `  - タイトル: ${toSingleLine(row.title)}`,
    `  - 公開URL: ${context.publicUrl}`,
    `  - 公開範囲: ${row.visibility}${row.status === 'suspended' ? ' (凍結中)' : ''}`,
    `  - 有効期限: ${describeExpiry(row.expires_at, context.now)}`,
    `  - 所有者: ${context.isOwnedByRequester ? '自分' : '自分以外'}`,
    row.folder_id && row.folder_slug
      ? `  - フォルダ: ${toSingleLine(row.folder_title ?? row.folder_slug)} (slug: ${row.folder_slug}, ID: ${row.folder_id})`
      : '  - フォルダ: なし',
    `  - タグ: ${context.tags.length > 0 ? context.tags.map(toSingleLine).join(', ') : 'なし'}`,
    `  - 添付ファイル数: ${row.attachment_count}件`,
    `  - 更新日時: ${row.updated_at}`,
    showsDescription
      ? `  - 概要: ${toSingleLine(row.description ?? '')}`
      : null,
  ]
    .filter((line) => line !== null)
    .join('\n');
}

/**
 * フォルダ 1 件を、一覧の項目の文面にする。
 *
 * @param row - フォルダの行。公開中の文書数を含む場合は、その件数も示す。
 * @param origin - フロントエンドのオリジン。フォルダの URL に使う。
 * @returns 複数行の文面。
 */
export function formatFolder(
  row: FolderRecord & { document_count?: number },
  origin: string,
): string {
  return [
    `- ID: ${row.id}`,
    `  - 名前: ${toSingleLine(row.title)}`,
    `  - フォルダURL: ${origin}/f/${row.slug}`,
    `  - slug: ${row.slug}`,
    !row.effective_visibility || row.effective_visibility === row.visibility
      ? `  - 公開範囲: ${row.visibility}`
      : `  - 公開範囲: ${row.visibility} (親の設定を含めた実効: ${row.effective_visibility})`,
    row.parent_id ? `  - 親フォルダID: ${row.parent_id}` : null,
    `  - 階層の深さ: ${row.depth}`,
    `  - 投稿の受け付け: ${row.accept_submissions === 1 ? '受け付けている' : '受け付けていない'}`,
    row.document_count === undefined
      ? null
      : `  - 公開中の文書: ${row.document_count}件`,
    row.description ? `  - 説明: ${toSingleLine(row.description)}` : null,
  ]
    .filter((line) => line !== null)
    .join('\n');
}
