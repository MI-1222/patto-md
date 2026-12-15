import { describe, expect, it } from 'vitest';
import {
  documentRevisionDetailResponseSchema,
  documentRevisionItemSchema,
  documentRevisionListResponseSchema,
  documentRevisionNumberParamSchema,
  documentRevisionSettingsRequestSchema,
  documentRevisionSettingsResponseSchema,
} from '../revision.ts';

const validItem = {
  revisionNumber: 3,
  title: '題名',
  createdAt: '2026-12-15T00:00:00.000Z',
  createdByKind: 'user',
  createdVia: 'mcp',
};

describe('documentRevisionItemSchema', () => {
  it('正しい項目の受理に成功。', () => {
    expect(documentRevisionItemSchema.safeParse(validItem).success).toBe(true);
  });

  it('リビジョン番号が 0 以下または小数の場合の拒否に成功。', () => {
    for (const revisionNumber of [0, -1, 1.5]) {
      expect(
        documentRevisionItemSchema.safeParse({ ...validItem, revisionNumber })
          .success,
      ).toBe(false);
    }
  });

  it('実行者の種別と経路が定義外の値の場合の拒否に成功。', () => {
    expect(
      documentRevisionItemSchema.safeParse({
        ...validItem,
        createdByKind: 'owner',
      }).success,
    ).toBe(false);
    expect(
      documentRevisionItemSchema.safeParse({ ...validItem, createdVia: 'web' })
        .success,
    ).toBe(false);
  });
});

describe('リビジョンの応答のスキーマ', () => {
  it('空の配列の受理に成功。', () => {
    expect(
      documentRevisionListResponseSchema.safeParse({ enabled: true, items: [] })
        .success,
    ).toBe(true);
  });

  it('履歴の保存の設定が欠落した一覧の拒否に成功。', () => {
    expect(
      documentRevisionListResponseSchema.safeParse({ items: [] }).success,
    ).toBe(false);
  });

  it('本文の欠落の拒否と、本文付きの受理に成功。', () => {
    expect(
      documentRevisionDetailResponseSchema.safeParse(validItem).success,
    ).toBe(false);
    expect(
      documentRevisionDetailResponseSchema.safeParse({
        ...validItem,
        content: '# 本文',
      }).success,
    ).toBe(true);
  });
});

describe('documentRevisionNumberParamSchema', () => {
  it('正の整数の文字列から数値への変換に成功。', () => {
    expect(documentRevisionNumberParamSchema.parse('12')).toBe(12);
  });

  it('0、先頭の 0、符号、小数、桁あふれ、空文字の拒否に成功。', () => {
    for (const value of [
      '0',
      '01',
      '-1',
      '+1',
      '1.5',
      '1e3',
      '',
      '1234567890',
    ]) {
      expect(documentRevisionNumberParamSchema.safeParse(value).success).toBe(
        false,
      );
    }
  });
});

describe('履歴の保存の設定のスキーマ', () => {
  it('真偽値の受理と、真偽値以外の拒否に成功。', () => {
    expect(
      documentRevisionSettingsRequestSchema.safeParse({ enabled: false })
        .success,
    ).toBe(true);
    for (const enabled of ['true', 1, null, undefined]) {
      expect(
        documentRevisionSettingsRequestSchema.safeParse({ enabled }).success,
      ).toBe(false);
    }
  });

  it('削除件数が負数または小数の応答の拒否に成功。', () => {
    expect(
      documentRevisionSettingsResponseSchema.safeParse({
        enabled: false,
        deletedCount: 3,
      }).success,
    ).toBe(true);
    for (const deletedCount of [-1, 1.5]) {
      expect(
        documentRevisionSettingsResponseSchema.safeParse({
          enabled: false,
          deletedCount,
        }).success,
      ).toBe(false);
    }
  });
});
