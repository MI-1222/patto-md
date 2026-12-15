import { describe, expect, it } from 'vitest';
import {
  folderCreateRequestSchema,
  MAX_FOLDER_SLUG_LENGTH,
  MAX_FOLDER_TITLE_LENGTH,
  MAX_PASSCODE_LENGTH,
  MIN_FOLDER_SLUG_LENGTH,
  MIN_PASSCODE_LENGTH,
} from '@patto-md/shared';
import {
  validateFolderCreateForm,
  type FolderCreateFormValues,
} from '../folderForm';

/** 検証に通る入力値。 */
function values(
  overrides: Partial<FolderCreateFormValues> = {},
): FolderCreateFormValues {
  return {
    parentId: null,
    title: '勉強会',
    slug: '',
    visibility: 'public',
    passcode: '',
    ...overrides,
  };
}

describe('フォルダの作成フォームの検証(`validateFolderCreateForm`)', () => {
  it('空白だけの URL は、要求に含めない。', () => {
    expect(validateFolderCreateForm(values({ slug: '   ' }))).toEqual({
      ok: true,
      request: { title: '勉強会', visibility: 'public' },
    });
  });

  it('作った要求は、API の作成要求のスキーマを通り、同じ内容になる。', () => {
    const result = validateFolderCreateForm(
      values({
        parentId: 'p1',
        title: ' 勉強会 ',
        slug: 'Study-2026',
        visibility: 'protected',
        passcode: ' letmein1 ',
      }),
    );
    expect(result.ok).toBe(true);
    const parsed = folderCreateRequestSchema.safeParse(
      result.ok ? result.request : null,
    );
    expect(parsed.success && parsed.data).toMatchObject({
      title: '勉強会',
      slug: 'study-2026',
      visibility: 'protected',
      passcode: 'letmein1',
      parentId: 'p1',
    });
  });

  it('名前と公開範囲だけの入力は、URL と親とパスコードを含めない要求にする。', () => {
    expect(validateFolderCreateForm(values())).toEqual({
      ok: true,
      request: { title: '勉強会', visibility: 'public' },
    });
  });

  it('名前は前後の空白を除き、URL は小文字にそろえて、親の ID と一緒に要求へ含める。', () => {
    expect(
      validateFolderCreateForm(
        values({ parentId: 'p1', title: '  勉強会  ', slug: ' Study-2026 ' }),
      ),
    ).toEqual({
      ok: true,
      request: {
        title: '勉強会',
        visibility: 'public',
        slug: 'study-2026',
        parentId: 'p1',
      },
    });
  });

  it('保護のときは、パスコードを要求へ含める。', () => {
    expect(
      validateFolderCreateForm(
        values({ visibility: 'protected', passcode: 'letmein1' }),
      ),
    ).toEqual({
      ok: true,
      request: {
        title: '勉強会',
        visibility: 'protected',
        passcode: 'letmein1',
      },
    });
  });

  it('保護でないときは、入力が残っていてもパスコードを要求へ含めない。', () => {
    expect(
      validateFolderCreateForm(
        values({ visibility: 'unlisted', passcode: 'letmein1' }),
      ),
    ).toEqual({
      ok: true,
      request: { title: '勉強会', visibility: 'unlisted' },
    });
  });

  it('名前が空白だけのときと長すぎるときは、名前の誤りにする。', () => {
    expect(validateFolderCreateForm(values({ title: '   ' }))).toEqual({
      ok: false,
      errors: { title: 'フォルダ名は必須です。' },
    });
    const result = validateFolderCreateForm(
      values({ title: 'あ'.repeat(MAX_FOLDER_TITLE_LENGTH + 1) }),
    );
    expect(result.ok).toBe(false);
    expect(!result.ok && result.errors.title).toContain(
      String(MAX_FOLDER_TITLE_LENGTH),
    );
  });

  it('URL が短すぎる、形式が違う、予約語のときは、URL の誤りにする。', () => {
    const expectations = [
      ['ab', 'URL は 3〜40 文字で入力してください。'],
      [
        'a'.repeat(MAX_FOLDER_SLUG_LENGTH + 1),
        'URL は 3〜40 文字で入力してください。',
      ],
      ['bad_slug', 'URL には、小文字の英数字とハイフンだけを使えます。'],
      ['-bad', 'URL には、小文字の英数字とハイフンだけを使えます。'],
      ['api', 'この URL は予約されているため使えません。'],
    ] as const;
    for (const [slug, message] of expectations) {
      const result = validateFolderCreateForm(values({ slug }));
      expect(result.ok).toBe(false);
      expect(!result.ok && Object.keys(result.errors)).toEqual(['slug']);
      expect(!result.ok && result.errors.slug).toContain(message);
    }
  });

  it('名前と URL とパスコードの長さは、上限と下限ちょうどなら受け付ける。', () => {
    for (const request of [
      { title: 'あ' },
      { title: 'あ'.repeat(MAX_FOLDER_TITLE_LENGTH) },
      { slug: 'a'.repeat(MIN_FOLDER_SLUG_LENGTH) },
      { slug: 'a'.repeat(MAX_FOLDER_SLUG_LENGTH) },
      {
        visibility: 'protected' as const,
        passcode: 'a'.repeat(MIN_PASSCODE_LENGTH),
      },
      {
        visibility: 'protected' as const,
        passcode: 'a'.repeat(MAX_PASSCODE_LENGTH),
      },
    ]) {
      expect(validateFolderCreateForm(values(request)).ok).toBe(true);
    }
  });

  it('パスコードは API と同じく前後の空白を除いて検査し、除いた値を送る。', () => {
    expect(
      validateFolderCreateForm(
        values({ visibility: 'protected', passcode: '  letmein1  ' }),
      ),
    ).toEqual({
      ok: true,
      request: {
        title: '勉強会',
        visibility: 'protected',
        passcode: 'letmein1',
      },
    });
    for (const passcode of ['    ', ' abc ']) {
      const result = validateFolderCreateForm(
        values({ visibility: 'protected', passcode }),
      );
      expect(!result.ok && Object.keys(result.errors)).toEqual(['passcode']);
    }
    expect(
      validateFolderCreateForm(
        values({
          visibility: 'protected',
          passcode: `${'a'.repeat(MAX_PASSCODE_LENGTH)} `,
        }),
      ).ok,
    ).toBe(true);
  });

  it('保護でパスコードが短すぎる、または長すぎるときは、パスコードの誤りにする。', () => {
    for (const passcode of ['', 'abc', 'a'.repeat(MAX_PASSCODE_LENGTH + 1)]) {
      const result = validateFolderCreateForm(
        values({ visibility: 'protected', passcode }),
      );
      expect(result.ok).toBe(false);
      expect(!result.ok && Object.keys(result.errors)).toEqual(['passcode']);
    }
  });

  it('複数の項目が誤っているときは、すべての誤りを返す。', () => {
    const result = validateFolderCreateForm(
      values({ title: '', slug: 'x', visibility: 'protected' }),
    );
    expect(!result.ok && Object.keys(result.errors).sort()).toEqual([
      'passcode',
      'slug',
      'title',
    ]);
  });
});
