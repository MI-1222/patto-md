import { describe, expect, it } from 'vitest';
import {
  MAX_DESCRIPTION_LENGTH,
  MAX_FOLDER_TITLE_LENGTH,
  MAX_PASSCODE_LENGTH,
  MAX_TAGS_PER_FOLDER,
  MIN_PASSCODE_LENGTH,
  folderUpdateRequestSchema,
} from '@patto-md/shared';
import {
  buildFolderUpdate,
  toSettingsValues,
  type FolderSettingsOriginal,
  type FolderSettingsValues,
} from '../folderSettingsForm';

/** 今のフォルダの値。 */
function original(
  overrides: Partial<FolderSettingsOriginal> = {},
): FolderSettingsOriginal {
  return {
    title: '勉強会',
    slug: 'study-group',
    description: '週に一度の記録。',
    visibility: 'public',
    acceptSubmissions: false,
    tagLimit: null,
    ...overrides,
  };
}

/** 何も変えていない入力値に、変更を重ねる。 */
function values(
  base: FolderSettingsOriginal,
  overrides: Partial<FolderSettingsValues> = {},
): FolderSettingsValues {
  return { ...toSettingsValues(base), ...overrides };
}

describe('設定の入力値の初期化(`toSettingsValues`)', () => {
  it('説明が無いときは空文字、タグの上限が既定のときは空文字にして、パスコードは空にする。', () => {
    expect(toSettingsValues(original({ description: null }))).toEqual({
      title: '勉強会',
      slug: 'study-group',
      description: '',
      visibility: 'public',
      passcode: '',
      acceptSubmissions: false,
      tagLimit: '',
    });
  });

  it('タグの上限が設定されているときは、文字列にする。', () => {
    expect(toSettingsValues(original({ tagLimit: 30 })).tagLimit).toBe('30');
  });
});

describe('設定の更新の要求(`buildFolderUpdate`)', () => {
  it('何も変えていないときは、変更が無い。', () => {
    const base = original();
    expect(buildFolderUpdate(base, values(base))).toEqual({
      ok: true,
      request: null,
    });
  });

  it('変えた項目だけを要求に含める。名前と説明は前後の空白を除く。', () => {
    const base = original();
    expect(
      buildFolderUpdate(
        base,
        values(base, {
          title: '  読書会  ',
          description: ' 毎月の記録。 ',
          acceptSubmissions: true,
        }),
      ),
    ).toEqual({
      ok: true,
      request: {
        title: '読書会',
        description: '毎月の記録。',
        acceptSubmissions: true,
      },
    });
  });

  it('前後の空白だけが違う名前と説明は、変更とみなさない。', () => {
    const base = original();
    expect(
      buildFolderUpdate(
        base,
        values(base, { title: ' 勉強会 ', description: ' 週に一度の記録。 ' }),
      ),
    ).toEqual({ ok: true, request: null });
  });

  it('説明を空にすると、説明を消す要求にする。説明が元から無いときは変更とみなさない。', () => {
    expect(
      buildFolderUpdate(original(), values(original(), { description: '  ' })),
    ).toEqual({ ok: true, request: { description: null } });
    const none = original({ description: null });
    expect(buildFolderUpdate(none, values(none, { description: ' ' }))).toEqual(
      { ok: true, request: null },
    );
  });

  it('URL を変えると、正規化した slug を送る。変えていなければ送らない。', () => {
    const base = original();
    expect(
      buildFolderUpdate(base, values(base, { slug: ' Reading-Club ' })),
    ).toEqual({ ok: true, request: { slug: 'reading-club' } });
    expect(
      buildFolderUpdate(base, values(base, { slug: 'STUDY-GROUP' })),
    ).toEqual({ ok: true, request: null });
  });

  it('変えていない URL は、予約語や短い URL であっても、検査し直さない。', () => {
    for (const slug of ['api', 'ab']) {
      const base = original({ slug });
      expect(buildFolderUpdate(base, values(base))).toEqual({
        ok: true,
        request: null,
      });
    }
  });

  it('URL が空、短すぎる、形式が違う、予約語のときは、URL の誤りにする。', () => {
    const base = original();
    for (const slug of ['', 'ab', 'bad_slug', '-bad', 'api']) {
      const result = buildFolderUpdate(base, values(base, { slug }));
      expect(!result.ok && Object.keys(result.errors)).toEqual(['slug']);
    }
  });

  it('今の説明の前後に空白があっても、そのまま保存し直すときは変更とみなさない。', () => {
    const base = original({ description: 'memo\n' });
    expect(buildFolderUpdate(base, values(base))).toEqual({
      ok: true,
      request: null,
    });
  });

  it('説明は、上限ちょうどなら受け付ける。', () => {
    const base = original();
    expect(
      buildFolderUpdate(
        base,
        values(base, { description: 'あ'.repeat(MAX_DESCRIPTION_LENGTH) }),
      ).ok,
    ).toBe(true);
  });

  it('名前が空のときと、名前と説明が長すぎるときは、項目ごとの誤りにする。', () => {
    const base = original();
    const empty = buildFolderUpdate(base, values(base, { title: ' ' }));
    expect(empty).toEqual({
      ok: false,
      errors: { title: 'フォルダ名は必須です。' },
    });
    const long = buildFolderUpdate(
      base,
      values(base, {
        title: 'あ'.repeat(MAX_FOLDER_TITLE_LENGTH + 1),
        description: 'あ'.repeat(MAX_DESCRIPTION_LENGTH + 1),
      }),
    );
    expect(!long.ok && Object.keys(long.errors).sort()).toEqual([
      'description',
      'title',
    ]);
  });

  it('保護へ変えるときは、パスコードが必須で、公開範囲とパスコードを送る。', () => {
    const base = original();
    const missing = buildFolderUpdate(
      base,
      values(base, { visibility: 'protected' }),
    );
    expect(!missing.ok && Object.keys(missing.errors)).toEqual(['passcode']);
    expect(
      buildFolderUpdate(
        base,
        values(base, { visibility: 'protected', passcode: ' letmein1 ' }),
      ),
    ).toEqual({
      ok: true,
      request: { visibility: 'protected', passcode: 'letmein1' },
    });
  });

  it('パスコードの長さは、上限と下限ちょうどなら受け付け、外れると誤りにする。', () => {
    const base = original();
    for (const length of [MIN_PASSCODE_LENGTH, MAX_PASSCODE_LENGTH]) {
      expect(
        buildFolderUpdate(
          base,
          values(base, {
            visibility: 'protected',
            passcode: 'a'.repeat(length),
          }),
        ).ok,
      ).toBe(true);
    }
    for (const length of [MIN_PASSCODE_LENGTH - 1, MAX_PASSCODE_LENGTH + 1]) {
      const result = buildFolderUpdate(
        base,
        values(base, { visibility: 'protected', passcode: 'a'.repeat(length) }),
      );
      expect(!result.ok && Object.keys(result.errors)).toEqual(['passcode']);
    }
  });

  it('保護のままなら、パスコードが空のときは変更とみなさず、入力したときはパスコードだけを送る。', () => {
    const base = original({ visibility: 'protected' });
    expect(buildFolderUpdate(base, values(base))).toEqual({
      ok: true,
      request: null,
    });
    expect(
      buildFolderUpdate(base, values(base, { passcode: 'newpass1' })),
    ).toEqual({
      ok: true,
      request: { passcode: 'newpass1' },
    });
  });

  it('保護から外すときは、入力が残っていても、パスコードを送らない。', () => {
    const base = original({ visibility: 'protected' });
    expect(
      buildFolderUpdate(
        base,
        values(base, { visibility: 'unlisted', passcode: 'stale-pass' }),
      ),
    ).toEqual({ ok: true, request: { visibility: 'unlisted' } });
  });

  it('公開と限定公開の間の変更は、公開範囲だけを送る。', () => {
    const base = original();
    expect(
      buildFolderUpdate(base, values(base, { visibility: 'unlisted' })),
    ).toEqual({ ok: true, request: { visibility: 'unlisted' } });
  });

  it('タグの上限は、空なら既定へ戻し、数なら上限として送り、範囲外は誤りにする。', () => {
    const limited = original({ tagLimit: 30 });
    expect(buildFolderUpdate(limited, values(limited))).toEqual({
      ok: true,
      request: null,
    });
    expect(
      buildFolderUpdate(limited, values(limited, { tagLimit: '' })),
    ).toEqual({ ok: true, request: { tagLimit: null } });
    expect(
      buildFolderUpdate(limited, values(limited, { tagLimit: '0' })),
    ).toEqual({ ok: true, request: { tagLimit: 0 } });
    const unlimited = original();
    expect(
      buildFolderUpdate(unlimited, values(unlimited, { tagLimit: '' })),
    ).toEqual({ ok: true, request: null });
    for (const text of [String(MAX_TAGS_PER_FOLDER + 1), '-1', '1.5', 'abc']) {
      const result = buildFolderUpdate(
        unlimited,
        values(unlimited, { tagLimit: text }),
      );
      expect(!result.ok && Object.keys(result.errors)).toEqual(['tagLimit']);
    }
  });

  it('作った要求は、API の更新要求のスキーマを通る。', () => {
    const base = original();
    const result = buildFolderUpdate(
      base,
      values(base, {
        title: '読書会',
        description: ' ',
        visibility: 'protected',
        passcode: 'letmein1',
        acceptSubmissions: true,
        tagLimit: '20',
      }),
    );
    expect(result.ok && result.request).not.toBeNull();
    expect(
      folderUpdateRequestSchema.safeParse(result.ok ? result.request : null)
        .success,
    ).toBe(true);
  });
});
