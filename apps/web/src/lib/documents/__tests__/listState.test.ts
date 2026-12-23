import { describe, it, expect } from 'vitest';
import type { DocumentListResponse } from '@patto-md/shared';
import {
  NO_FOLDER_SCOPE,
  createListDataState,
  listDataReducer,
  makeListKey,
  needsReloadOnSwitch,
  type ListDataState,
} from '../listState';

/** 1 ページ目の空の応答。 */
const PAGE_ONE: DocumentListResponse = {
  items: [],
  page: 1,
  limit: 12,
  hasNext: false,
};

/** 取得の途中と結果を持つ状態。イベントで変わる値と、保つ値を見分ける。 */
const BEFORE: ListDataState = {
  results: { all: { key: 'all-key', data: PAGE_ONE }, mine: null },
  isLoading: true,
  errorMessage: '前回のエラー',
  unclaimedDocs: [],
};

describe('makeListKey', () => {
  it('フォルダが無ければ、子孫を含めるかの違いを区別しないことに成功。', () => {
    expect(makeListKey('rust', { ...NO_FOLDER_SCOPE, descendants: true })).toBe(
      makeListKey('rust', NO_FOLDER_SCOPE),
    );
  });

  it('タグ、フォルダ、子孫、期限の状態の違いを、別の鍵にすることに成功。', () => {
    const folder = { folder: 'f', descendants: false, expiry: '' } as const;
    const keys = [
      makeListKey('', NO_FOLDER_SCOPE),
      makeListKey('rust', NO_FOLDER_SCOPE),
      makeListKey('', folder),
      makeListKey('', { ...folder, descendants: true }),
      makeListKey('', { ...NO_FOLDER_SCOPE, expiry: 'grace' }),
    ];

    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('createListDataState', () => {
  it('初期データがあれば、絞り込みの無い全体の一覧の結果にすることに成功。', () => {
    expect(createListDataState(PAGE_ONE, false)).toEqual({
      results: {
        all: { key: makeListKey('', NO_FOLDER_SCOPE), data: PAGE_ONE },
        mine: null,
      },
      isLoading: false,
      errorMessage: null,
      unclaimedDocs: [],
    });
  });

  it.each([
    { label: '自分の文書で開く', data: PAGE_ONE, initialMine: true },
    { label: '初期データが無い', data: undefined, initialMine: false },
  ])(
    '$labelときは、結果を持たず、読み込み中にすることに成功。',
    ({ data, initialMine }) => {
      const state = createListDataState(data, initialMine);

      expect(state.results).toEqual({ all: null, mine: null });
      expect(state.isLoading).toBe(true);
    },
  );
});

describe('listDataReducer', () => {
  it('取得の開始で、読み込み中にしてエラーを消すことに成功。', () => {
    const after = listDataReducer(
      { ...BEFORE, isLoading: false },
      { type: 'started' },
    );

    expect(after).toEqual({ ...BEFORE, errorMessage: null });
  });

  it('取得した結果を、その対象にだけ入れることに成功。', () => {
    const after = listDataReducer(BEFORE, {
      type: 'loaded',
      tab: 'mine',
      key: 'mine-key',
      data: PAGE_ONE,
    });

    expect(after.results).toEqual({
      all: BEFORE.results.all,
      mine: { key: 'mine-key', data: PAGE_ONE },
    });
    expect(after.isLoading).toBe(true);
  });

  it('未保存の文書を置き換えることに成功。', () => {
    const documents = [
      {
        id: 'a',
        title: 'a',
        description: null,
        expiresAt: null,
        createdAt: '2026-12-01T00:00:00.000Z',
        attachmentCount: 0,
      },
    ];

    const after = listDataReducer(BEFORE, {
      type: 'unclaimedFound',
      documents,
    });

    expect(after).toEqual({ ...BEFORE, unclaimedDocs: documents });
  });

  it('失敗では、理由を持ち、前の結果を残すことに成功。', () => {
    const after = listDataReducer(BEFORE, {
      type: 'failed',
      message: '取得に失敗しました。',
    });

    expect(after).toEqual({ ...BEFORE, errorMessage: '取得に失敗しました。' });
  });

  it('取得の終了で、読み込み中を解くことに成功。', () => {
    const after = listDataReducer(BEFORE, { type: 'finished' });

    expect(after).toEqual({ ...BEFORE, isLoading: false });
  });
});

describe('needsReloadOnSwitch', () => {
  const key = makeListKey('rust', NO_FOLDER_SCOPE);

  it.each([
    { label: '結果が無い', result: null, expected: true },
    {
      label: '1 ページ目でない',
      result: { key, data: { ...PAGE_ONE, page: 2 } },
      expected: true,
    },
    {
      label: '別の絞り込みの結果',
      result: { key: 'other', data: PAGE_ONE },
      expected: true,
    },
    {
      label: '同じ絞り込みの 1 ページ目',
      result: { key, data: PAGE_ONE },
      expected: false,
    },
  ])('$labelの場合の取り直しの判定に成功。', ({ result, expected }) => {
    expect(needsReloadOnSwitch(result, 'rust')).toBe(expected);
  });
});
