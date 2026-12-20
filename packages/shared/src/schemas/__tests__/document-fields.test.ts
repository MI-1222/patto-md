import { describe, expect, it } from 'vitest';
import { MAX_TITLE_LENGTH } from '../../constants/document.ts';
import { documentSlugSchema, documentTitleSchema } from '../document-fields.ts';

const messages = { required: '必須。', tooLong: '長すぎ。' };

describe('documentTitleSchema', () => {
  it('上限までのタイトルの受け付けに成功。', () => {
    expect(
      documentTitleSchema(messages).safeParse('a'.repeat(MAX_TITLE_LENGTH))
        .success,
    ).toBe(true);
  });

  it('空文字列と上限を超えるタイトルが、渡した文言で失敗。', () => {
    const empty = documentTitleSchema(messages).safeParse('');
    expect(empty.error?.issues[0]?.message).toBe('必須。');
    const long = documentTitleSchema(messages).safeParse(
      'a'.repeat(MAX_TITLE_LENGTH + 1),
    );
    expect(long.error?.issues[0]?.message).toBe('長すぎ。');
  });

  it('trim を指定したときだけ、前後の空白を除いてから検査。', () => {
    expect(
      documentTitleSchema(messages, { trim: true }).safeParse('  題名  ').data,
    ).toBe('題名');
    expect(
      documentTitleSchema(messages, { trim: true }).safeParse('   ').success,
    ).toBe(false);
    expect(documentTitleSchema(messages).safeParse('   ').success).toBe(true);
  });
});

describe('documentSlugSchema', () => {
  it('12 文字の英数字の受け付けに成功。', () => {
    expect(documentSlugSchema('不正。').safeParse('Abc123Def456').success).toBe(
      true,
    );
  });

  it('形式が合わない値が、渡した文言で失敗。', () => {
    const result = documentSlugSchema('不正。').safeParse('short');
    expect(result.error?.issues[0]?.message).toBe('不正。');
  });
});
