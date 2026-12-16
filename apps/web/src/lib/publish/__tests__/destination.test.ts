import { describe, expect, it } from 'vitest';
import {
  MAX_TAG_LENGTH,
  MAX_TAGS_PER_DOCUMENT,
  type FolderCreateResponse,
  type FolderListItem,
} from '@patto-md/shared';
import {
  buildOwnedDestinationFolders,
  buildPublishHref,
  createdFolderToListItem,
  KEEP_FOLDER_VALUE,
  parseTagInput,
  planOrganize,
} from '../destination';

/** 一覧の 1 件を作る。 */
function folder(
  id: string,
  title: string,
  parentId: string | null = null,
  acceptSubmissions = false,
): FolderListItem {
  return {
    id,
    slug: `slug-${id}`,
    title,
    description: null,
    parentId,
    depth: 0,
    visibility: 'public',
    effectiveVisibility: 'public',
    acceptSubmissions,
    documentCount: 0,
    createdAt: '2026-12-01T00:00:00.000Z',
  };
}

describe('投稿先の選択肢(`buildOwnedDestinationFolders`)', () => {
  it('階層の順に並べ、表示名に祖先の名前を含める。', () => {
    const result = buildOwnedDestinationFolders([
      folder('c', '子', 'b'),
      folder('a', 'あ'),
      folder('b', 'い'),
      folder('d', '孫', 'c'),
    ]);

    expect(result.map((item) => item.label)).toEqual([
      'あ',
      'い',
      'い / 子',
      'い / 子 / 孫',
    ]);
    expect(result.every((item) => item.isOwned)).toBe(true);
  });

  it('祖先から引き継いだ保護を含め、実効の公開範囲が保護のフォルダを、保護と示す。', () => {
    const result = buildOwnedDestinationFolders([
      folder('a', 'あ'),
      { ...folder('b', 'い'), effectiveVisibility: 'protected' },
      {
        ...folder('c', 'う', 'b'),
        visibility: 'public',
        effectiveVisibility: 'protected',
      },
    ]);

    expect(result.map((item) => [item.id, item.isProtected])).toEqual([
      ['a', false],
      ['b', true],
      ['c', true],
    ]);
  });

  it('同じ親の下を名前の順に並べ、slug と投稿受付の状態を引き継ぐ。', () => {
    const result = buildOwnedDestinationFolders([
      folder('x', 'ろ', null, true),
      folder('y', 'い', null, false),
    ]);

    expect(
      result.map((item) => [item.id, item.slug, item.acceptSubmissions]),
    ).toEqual([
      ['y', 'slug-y', false],
      ['x', 'slug-x', true],
    ]);
  });

  it('親が一覧に無いフォルダを、最上位として出す。', () => {
    const result = buildOwnedDestinationFolders([
      folder('a', '孤児', 'missing-parent'),
    ]);

    expect(result.map((item) => item.label)).toEqual(['孤児']);
  });

  it('親子が循環していても、同じフォルダを重ねて出さず、止まる。', () => {
    const result = buildOwnedDestinationFolders([
      folder('a', 'A', 'b'),
      folder('b', 'B', 'a'),
      folder('c', 'C'),
    ]);

    // 循環の中のフォルダは、最上位から辿れないため出ない。辿れる C は出る。
    expect(result.map((item) => item.id)).toEqual(['c']);
  });

  it('一覧が空なら、空の選択肢を返す。', () => {
    expect(buildOwnedDestinationFolders([])).toEqual([]);
  });
});

describe('タグの入力の検査(`parseTagInput`)', () => {
  it('空白、カンマ、読点で区切って、正規化したタグにする。', () => {
    expect(parseTagInput('設計, ＭＣＰ 運用、メモ')).toEqual({
      tags: ['設計', 'mcp', '運用', 'メモ'],
      error: null,
    });
  });

  it('空の入力は、タグ無しで誤りにしない。', () => {
    expect(parseTagInput('  ')).toEqual({ tags: [], error: null });
  });

  it('正規化後に同じになるタグを、1 件にまとめる。', () => {
    expect(parseTagInput('MCP mcp ＭＣＰ')).toEqual({
      tags: ['mcp'],
      error: null,
    });
  });

  it('使えないタグを誤りとして示し、使えるタグは残す。', () => {
    const result = parseTagInput('設計 -古い 運用');

    expect(result.tags).toEqual(['設計', '運用']);
    expect(result.error).toContain('「-古い」');
  });

  it('長すぎるタグを誤りにする。', () => {
    const result = parseTagInput('a'.repeat(MAX_TAG_LENGTH + 1));

    expect(result.tags).toEqual([]);
    expect(result.error).toContain('使えないタグ');
  });

  it('使えないタグが多いとき、3 件までを示し、残りの件数を添える。', () => {
    const result = parseTagInput('-a -b -c -d -e');

    expect(result.error).toContain('「-a」「-b」「-c」');
    expect(result.error).toContain('ほか 2 件');
    expect(result.error).not.toContain('「-d」');
  });

  it('上限ちょうどの件数は通し、超えると誤りにする。', () => {
    const make = (count: number) =>
      Array.from({ length: count }, (_, index) => `t${index}`).join(' ');

    expect(parseTagInput(make(MAX_TAGS_PER_DOCUMENT)).error).toBeNull();
    const over = parseTagInput(make(MAX_TAGS_PER_DOCUMENT + 1));
    expect(over.error).toContain(`${MAX_TAGS_PER_DOCUMENT} 件まで`);
    expect(over.tags).toHaveLength(MAX_TAGS_PER_DOCUMENT + 1);
  });

  it('`enforceLimit` を偽にすると、上限を超える件数も誤りにしない。形式の誤りは検査する。', () => {
    const make = (count: number) =>
      Array.from({ length: count }, (_, index) => `t${index}`).join(' ');

    const many = parseTagInput(make(MAX_TAGS_PER_DOCUMENT + 1), {
      enforceLimit: false,
    });
    expect(many.error).toBeNull();
    expect(many.tags).toHaveLength(MAX_TAGS_PER_DOCUMENT + 1);
    expect(
      parseTagInput('(括弧)', { enforceLimit: false }).error,
    ).not.toBeNull();
  });
});

describe('公開の画面への URL(`buildPublishHref`)', () => {
  it('slug をクエリの folder に載せる。', () => {
    expect(buildPublishHref('team-notes')).toBe('/?folder=team-notes');
  });

  it('URL に使えない文字を符号化する。', () => {
    expect(buildPublishHref('a&b=c')).toBe('/?folder=a%26b%3Dc');
  });
});

describe('整理の計画(`planOrganize`)', () => {
  /** 既定の入力 (何も変えない)。 */
  const base = {
    selectedFolderId: KEEP_FOLDER_VALUE,
    currentFolderId: 'f1' as string | null | undefined,
    currentTags: ['設計'],
    nextTags: ['設計'],
  };

  it('何も変わらないとき、要求を作らない。', () => {
    expect(planOrganize(base)).toEqual({
      request: null,
      movesFolder: false,
      changesTags: false,
    });
  });

  it('別のフォルダを選ぶと、folderId だけを送る。', () => {
    expect(planOrganize({ ...base, selectedFolderId: 'f2' })).toEqual({
      request: { folderId: 'f2' },
      movesFolder: true,
      changesTags: false,
    });
  });

  it('今と同じフォルダを選んでも、移動にしない。', () => {
    expect(
      planOrganize({ ...base, selectedFolderId: 'f1' }).request,
    ).toBeNull();
  });

  it('フォルダから外すとき、folderId に null を送る。', () => {
    expect(planOrganize({ ...base, selectedFolderId: '' }).request).toEqual({
      folderId: null,
    });
  });

  it('今も所属が無いときに「外す」を選んでも、移動にしない。', () => {
    expect(
      planOrganize({ ...base, selectedFolderId: '', currentFolderId: null })
        .request,
    ).toBeNull();
  });

  it('今の所属が分からないとき、「外す」と「選ぶ」はそのまま要求に含める。', () => {
    expect(
      planOrganize({
        ...base,
        selectedFolderId: '',
        currentFolderId: undefined,
      }).request,
    ).toEqual({ folderId: null });
    expect(
      planOrganize({
        ...base,
        selectedFolderId: 'f9',
        currentFolderId: undefined,
      }).request,
    ).toEqual({ folderId: 'f9' });
  });

  it('タグが変わると、新しいタグの全体を送る。', () => {
    expect(planOrganize({ ...base, nextTags: ['設計', '運用'] })).toEqual({
      request: { tags: ['設計', '運用'] },
      movesFolder: false,
      changesTags: true,
    });
  });

  it('タグをすべて外すとき、空の配列を送る。', () => {
    expect(planOrganize({ ...base, nextTags: [] }).request).toEqual({
      tags: [],
    });
  });

  it('タグの順序が違うだけなら、変更にしない。', () => {
    expect(
      planOrganize({
        ...base,
        currentTags: ['設計', '運用'],
        nextTags: ['運用', '設計'],
      }).request,
    ).toBeNull();
  });

  it('入れ替えて件数が同じでも、変更として検出する。', () => {
    expect(
      planOrganize({ ...base, currentTags: ['a', 'b'], nextTags: ['a', 'c'] })
        .request,
    ).toEqual({ tags: ['a', 'c'] });
  });

  it('所属とタグを同時に変えるとき、両方を送る。', () => {
    expect(
      planOrganize({ ...base, selectedFolderId: 'f2', nextTags: [] }),
    ).toEqual({
      request: { folderId: 'f2', tags: [] },
      movesFolder: true,
      changesTags: true,
    });
  });
});

describe('作成したフォルダの一覧の項目(`createdFolderToListItem`)', () => {
  /** 作成の応答を作る。 */
  const created = (parentId: string | null): FolderCreateResponse => ({
    id: 'n',
    slug: 'new-folder',
    title: '新しい',
    description: '説明',
    parentId,
    depth: parentId ? 1 : 0,
    visibility: 'unlisted',
    effectiveVisibility: 'unlisted',
    isProtected: false,
    acceptSubmissions: true,
    tagLimit: null,
    ownerUserId: '1',
    ownerProvider: 'github',
    aliases: [],
    createdAt: '2026-12-15T00:00:00.000Z',
    updatedAt: '2026-12-15T00:00:00.000Z',
    url: '/f/new-folder',
    editToken: 'x'.repeat(43),
  });

  it('応答の値を引き継ぎ、文書の数を 0 にする。', () => {
    expect(createdFolderToListItem(created(null))).toEqual({
      id: 'n',
      slug: 'new-folder',
      title: '新しい',
      description: '説明',
      parentId: null,
      depth: 0,
      visibility: 'unlisted',
      effectiveVisibility: 'unlisted',
      acceptSubmissions: true,
      documentCount: 0,
      createdAt: '2026-12-15T00:00:00.000Z',
    });
  });

  it('子フォルダは、選択肢で親の下に並び、表示名に親の名前を含める。', () => {
    const result = buildOwnedDestinationFolders([
      folder('a', 'あ'),
      folder('b', 'い'),
      createdFolderToListItem(created('a')),
    ]);

    expect(result.map((item) => item.label)).toEqual([
      'あ',
      'あ / 新しい',
      'い',
    ]);
  });
});
