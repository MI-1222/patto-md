import { describe, expect, it } from 'vitest';
import { MAX_TAGS_PER_DOCUMENT } from '@patto-md/shared';
import { planBulkOrganize } from '../bulkOrganize';
import { KEEP_FOLDER_VALUE } from '../destination';

const base = {
  selectedFolderId: KEEP_FOLDER_VALUE,
  currentFolderId: null,
  currentTags: ['設計'],
  addTags: [],
  removeTags: [],
};

describe('複数の文書の整理(src/lib/publish/bulkOrganize.ts)', () => {
  it('何も変えない選択なら、要求を作らない。', () => {
    expect(planBulkOrganize(base)).toEqual({ request: null, error: null });
  });

  it('追加するタグを、今のタグに加えた全体として送る。', () => {
    const plan = planBulkOrganize({ ...base, addTags: ['運用', '設計'] });

    expect(plan.request).toEqual({ tags: ['設計', '運用'] });
  });

  it('外すタグを除き、付いていないタグを外しても変更にしない。', () => {
    expect(planBulkOrganize({ ...base, removeTags: ['設計'] }).request).toEqual(
      { tags: [] },
    );
    expect(
      planBulkOrganize({ ...base, removeTags: ['無い'] }).request,
    ).toBeNull();
  });

  it('追加と削除を同時に行える。', () => {
    const plan = planBulkOrganize({
      ...base,
      addTags: ['運用'],
      removeTags: ['設計'],
    });

    expect(plan.request).toEqual({ tags: ['運用'] });
  });

  it('フォルダの移動と、フォルダから外す操作を、変わる文書にだけ要求にする。', () => {
    expect(
      planBulkOrganize({ ...base, selectedFolderId: 'folder-1' }).request,
    ).toEqual({ folderId: 'folder-1' });
    expect(
      planBulkOrganize({
        ...base,
        selectedFolderId: 'folder-1',
        currentFolderId: 'folder-1',
      }).request,
    ).toBeNull();
    expect(
      planBulkOrganize({
        ...base,
        selectedFolderId: '',
        currentFolderId: 'folder-1',
      }).request,
    ).toEqual({ folderId: null });
    expect(
      planBulkOrganize({ ...base, selectedFolderId: '' }).request,
    ).toBeNull();
  });

  it('フォルダとタグを同時に変える。', () => {
    const plan = planBulkOrganize({
      ...base,
      selectedFolderId: 'folder-1',
      addTags: ['運用'],
    });

    expect(plan.request).toEqual({
      folderId: 'folder-1',
      tags: ['設計', '運用'],
    });
  });

  it('今のタグが分からない文書は、タグを触るときだけ整理できない。', () => {
    const unknownTags = { ...base, currentTags: undefined };

    expect(
      planBulkOrganize({ ...unknownTags, addTags: ['運用'] }).error,
    ).toContain('タグが分からない');
    expect(
      planBulkOrganize({ ...unknownTags, selectedFolderId: 'folder-1' }),
    ).toEqual({ request: { folderId: 'folder-1' }, error: null });
  });

  it('付け替え後のタグが上限を超える文書は、整理できない。', () => {
    const full = Array.from(
      { length: MAX_TAGS_PER_DOCUMENT },
      (_, index) => `タグ${index}`,
    );

    const plan = planBulkOrganize({
      ...base,
      currentTags: full,
      addTags: ['超過'],
    });

    expect(plan.request).toBeNull();
    expect(plan.error).toContain(`${MAX_TAGS_PER_DOCUMENT} 件まで`);
  });
});
