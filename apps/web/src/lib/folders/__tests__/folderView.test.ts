import { describe, expect, it } from 'vitest';
import type { FolderDetailResponse } from '@patto-md/shared';
import {
  applyChildren,
  createFolderTree,
  type TreeFolder,
} from '../folderTree';
import {
  buildFolderPath,
  isFolderSlug,
  parseFolderSlugFromPath,
  describeFolderCounts,
  findFolderPath,
  FOLDER_VISIBILITY_HINTS,
  FOLDER_VISIBILITY_LABELS,
  parseFolderView,
  withTagQuery,
  withViewQuery,
} from '../folderView';

/** テスト用の子フォルダ。 */
function child(id: string, parentId: string, depth: number) {
  return {
    id,
    slug: id,
    title: `フォルダ ${id}`,
    description: null,
    parentId,
    depth,
    visibility: 'public' as const,
    effectiveVisibility: 'public' as const,
    acceptSubmissions: false,
    documentCount: 0,
    createdAt: '2026-12-01T00:00:00.000Z',
    childCount: 0,
  };
}

/** 根 > a > a1 と、根 > b のツリーを作る(a1 は読み込み済み)。 */
function sampleTree() {
  const detail = {
    id: 'root',
    slug: 'root',
    title: '根',
    description: null,
    effectiveVisibility: 'public',
    acceptSubmissions: false,
    children: [child('a', 'root', 1), child('b', 'root', 1)],
  } as unknown as FolderDetailResponse;
  return applyChildren(createFolderTree(detail), 'a', [child('a1', 'a', 2)]);
}

/** テスト用のフォルダ。 */
function folder(overrides: Partial<TreeFolder>): TreeFolder {
  return {
    id: 'x',
    slug: 'x',
    title: 'x',
    description: null,
    effectiveVisibility: 'public',
    acceptSubmissions: false,
    documentCount: 0,
    childCount: 0,
    ...overrides,
  };
}

describe('フォルダの経路(`findFolderPath`)', () => {
  it('根自身なら、根だけの経路を返す。', () => {
    expect(findFolderPath(sampleTree(), 'root')?.map((f) => f.id)).toEqual([
      'root',
    ]);
  });

  it('深いフォルダなら、根から順に並べた経路を返す。', () => {
    expect(findFolderPath(sampleTree(), 'a1')?.map((f) => f.id)).toEqual([
      'root',
      'a',
      'a1',
    ]);
    expect(findFolderPath(sampleTree(), 'b')?.map((f) => f.id)).toEqual([
      'root',
      'b',
    ]);
  });

  it('ツリーにないフォルダなら、null を返す。', () => {
    expect(findFolderPath(sampleTree(), 'zzz')).toBeNull();
  });
});

describe('件数の文言(`describeFolderCounts`)', () => {
  it('文書と子フォルダの件数を、「・」でつなぐ。', () => {
    expect(
      describeFolderCounts(folder({ documentCount: 3, childCount: 2 })),
    ).toBe('文書 3 件 ・ 子フォルダ 2 件');
  });

  it('文書が 0 件でも、件数が分かっていれば出す。', () => {
    expect(describeFolderCounts(folder({ documentCount: 0 }))).toBe(
      '文書 0 件',
    );
  });

  it('子フォルダが無ければ、文書の件数だけを返す。', () => {
    expect(describeFolderCounts(folder({ documentCount: 5 }))).toBe(
      '文書 5 件',
    );
  });
});

describe('フォルダのページのパス(`buildFolderPath`)', () => {
  it('slug を符号化して、`/f/` に続ける。', () => {
    expect(buildFolderPath('abc-12')).toBe('/f/abc-12');
    expect(buildFolderPath('日本 語')).toBe(
      '/f/%E6%97%A5%E6%9C%AC%20%E8%AA%9E',
    );
  });
});

describe('公開範囲の表示名(`FOLDER_VISIBILITY_LABELS`)', () => {
  it('公開範囲ごとに、利用者へ見せる表示名を持つ。', () => {
    expect(FOLDER_VISIBILITY_LABELS).toEqual({
      public: '全体公開',
      unlisted: '限定公開',
      protected: 'パスコード保護',
    });
  });
});

describe('公開範囲の補足(`FOLDER_VISIBILITY_HINTS`)', () => {
  it('公開範囲ごとに、選択肢の補足を持つ。', () => {
    expect(FOLDER_VISIBILITY_HINTS).toEqual({
      public: '一覧に載り、URLを知る人なら誰でも見られます。',
      unlisted: '一覧には載らず、URLを知る人だけが見られます。',
      protected: 'パスコードを知る人だけが見られます。',
    });
  });
});

describe('クエリ文字列のタグの差し替え(`withTagQuery`)', () => {
  it('タグを追加し、ほかのパラメータは保つ。', () => {
    expect(withTagQuery('', 'go')).toBe('?tag=go');
    expect(withTagQuery('?x=1', 'go')).toBe('?x=1&tag=go');
  });

  it('既存のタグを差し替える。式の記号は符号化する。', () => {
    expect(withTagQuery('?tag=old', 'a b|c')).toBe('?tag=a+b%7Cc');
  });

  it('タグの式が空なら、tag だけを消す。', () => {
    expect(withTagQuery('?tag=go&x=1', '')).toBe('?x=1');
    expect(withTagQuery('?tag=go', '')).toBe('');
    expect(withTagQuery('', '')).toBe('');
  });
});

describe('表示の判定(`parseFolderView`)', () => {
  it('settings のときだけ設定、それ以外は文書にする。', () => {
    expect(parseFolderView('settings')).toBe('settings');
    expect(parseFolderView('documents')).toBe('documents');
    expect(parseFolderView('')).toBe('documents');
    expect(parseFolderView('Settings')).toBe('documents');
    expect(parseFolderView(null)).toBe('documents');
    expect(parseFolderView(undefined)).toBe('documents');
  });
});

describe('クエリ文字列の表示の差し替え(`withViewQuery`)', () => {
  it('設定なら view を足し、文書なら view を消す。', () => {
    expect(withViewQuery('', 'settings')).toBe('?view=settings');
    expect(withViewQuery('?view=settings', 'documents')).toBe('');
    expect(withViewQuery('', 'documents')).toBe('');
  });

  it('ほかのパラメータは保つ。', () => {
    expect(withViewQuery('?tag=go', 'settings')).toBe('?tag=go&view=settings');
    expect(withViewQuery('?tag=go&view=settings', 'documents')).toBe('?tag=go');
  });

  it('すでに設定のときに設定を指定しても、重ねない。', () => {
    expect(withViewQuery('?view=settings', 'settings')).toBe('?view=settings');
  });
});

describe('フォルダのページのパスからの slug の取り出し(`parseFolderSlugFromPath`)', () => {
  it.each([
    ['/f/team-notes', 'team-notes'],
    ['/f/team-notes/', 'team-notes'],
    ['/f/abc', 'abc'],
  ])('「%s」から「%s」を取り出す。', (path, expected) => {
    expect(parseFolderSlugFromPath(path)).toBe(expected);
  });

  it.each([
    '/',
    '/f',
    '/f/',
    '/f/ab',
    '/f/Team',
    '/f/team_notes',
    '/f/team-notes/extra',
    '/f/%E0%A4%A',
    '/p/team-notes',
    `/f/${'a'.repeat(41)}`,
  ])('「%s」は、取り出せずに `null` を返す。', (path) => {
    expect(parseFolderSlugFromPath(path)).toBeNull();
  });

  it('slug の形式を、長さと文字種で判定する。', () => {
    expect(isFolderSlug('a-1')).toBe(true);
    expect(isFolderSlug('a'.repeat(40))).toBe(true);
    expect(isFolderSlug('a'.repeat(41))).toBe(false);
    expect(isFolderSlug('-ab')).toBe(false);
  });
});
