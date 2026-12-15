import { z } from 'zod';
import {
  DOCUMENT_REVISION_ACTOR_KINDS,
  DOCUMENT_REVISION_SOURCES,
} from '../constants/limits.ts';

/** リビジョン一覧の単一項目スキーマ。本文は含めない。 */
export const documentRevisionItemSchema = z.object({
  /** 文書ごとの通し番号。大きいほど新しい。 */
  revisionNumber: z.number().int().positive(),

  /** 置き換えられた版のタイトル。 */
  title: z.string(),

  /** この版を置き換えた更新の日時(ISO 8601文字列)。 */
  createdAt: z.iso.datetime(),

  /** この版を置き換えた更新の実行者の種別。 */
  createdByKind: z.enum(DOCUMENT_REVISION_ACTOR_KINDS),

  /** この版を置き換えた更新の経路。 */
  createdVia: z.enum(DOCUMENT_REVISION_SOURCES),
});

/** リビジョン一覧の単一項目の型。 */
export type DocumentRevisionItem = z.infer<typeof documentRevisionItemSchema>;

/** リビジョン一覧取得レスポンス(`GET /api/documents/:id/revisions`)のスキーマ。 */
export const documentRevisionListResponseSchema = z.object({
  /** リビジョンの一覧。新しい版から順に並べる。保持する件数の上限があるため、ページ分割しない。 */
  items: z.array(documentRevisionItemSchema),
});

/** リビジョン一覧取得レスポンスの型。 */
export type DocumentRevisionListResponse = z.infer<
  typeof documentRevisionListResponseSchema
>;

/** リビジョン詳細取得レスポンス(`GET /api/documents/:id/revisions/:rev`)のスキーマ。 */
export const documentRevisionDetailResponseSchema =
  documentRevisionItemSchema.extend({
    /** 置き換えられた版の Markdown 本文。 */
    content: z.string(),
  });

/** リビジョン詳細取得レスポンスの型。 */
export type DocumentRevisionDetailResponse = z.infer<
  typeof documentRevisionDetailResponseSchema
>;

/** リビジョン番号のパスパラメータのスキーマ。正の整数の文字列だけを受け付ける。 */
export const documentRevisionNumberParamSchema = z
  .string()
  .regex(/^[1-9][0-9]{0,8}$/, 'リビジョン番号の形式が不正です。')
  .transform(Number);
