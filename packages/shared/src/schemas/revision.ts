import { z } from 'zod';
import {
  DOCUMENT_REVISION_ACTOR_KINDS,
  DOCUMENT_REVISION_SOURCES,
} from '../constants/document.ts';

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

/**
 * リビジョン一覧の単一項目の型。
 *
 * @interface
 */
export type DocumentRevisionItem = z.infer<typeof documentRevisionItemSchema>;

/** リビジョン一覧取得レスポンス(`GET /api/documents/:id/revisions`)のスキーマ。 */
export const documentRevisionListResponseSchema = z.object({
  /** 文書で履歴の保存が有効かどうか。無効の場合、`items` は空になる。 */
  enabled: z.boolean(),

  /** リビジョンの一覧。新しい版から順に並べる。保持する件数の上限があるため、ページ分割しない。 */
  items: z.array(documentRevisionItemSchema),
});

/**
 * リビジョン一覧取得レスポンスの型。
 *
 * @interface
 */
export type DocumentRevisionListResponse = z.infer<
  typeof documentRevisionListResponseSchema
>;

/** リビジョン詳細取得レスポンス(`GET /api/documents/:id/revisions/:rev`)のスキーマ。 */
export const documentRevisionDetailResponseSchema =
  documentRevisionItemSchema.extend({
    /** 置き換えられた版の Markdown 本文。 */
    content: z.string(),
  });

/**
 * リビジョン詳細取得レスポンスの型。
 *
 * @interface
 */
export type DocumentRevisionDetailResponse = z.infer<
  typeof documentRevisionDetailResponseSchema
>;

/** リビジョン番号のパスパラメータのスキーマ。正の整数の文字列だけを受け付ける。 */
export const documentRevisionNumberParamSchema = z
  .string()
  .regex(/^[1-9][0-9]{0,8}$/, 'リビジョン番号の形式が不正です。')
  .transform(Number);

/**
 * 履歴の保存の設定変更リクエスト(`PATCH /api/documents/:id/revisions`)のスキーマ。
 * 有効から無効へ変えると、その文書の履歴がすべて削除される。
 */
export const documentRevisionSettingsRequestSchema = z.object({
  /** 履歴を保存するかどうか。 */
  enabled: z.boolean({
    error: '履歴の保存の指定は真偽値である必要があります。',
  }),
});

/**
 * 履歴の保存の設定変更リクエストの型。
 *
 * @interface
 */
export type DocumentRevisionSettingsRequest = z.infer<
  typeof documentRevisionSettingsRequestSchema
>;

/** 履歴の保存の設定変更レスポンスのスキーマ。 */
export const documentRevisionSettingsResponseSchema = z.object({
  /** 変更後の、履歴の保存の設定。 */
  enabled: z.boolean(),

  /** この変更で削除した履歴の件数。無効へ変えた場合に限り、0 を超えうる。 */
  deletedCount: z.number().int().nonnegative(),
});

/**
 * 履歴の保存の設定変更レスポンスの型。
 *
 * @interface
 */
export type DocumentRevisionSettingsResponse = z.infer<
  typeof documentRevisionSettingsResponseSchema
>;
