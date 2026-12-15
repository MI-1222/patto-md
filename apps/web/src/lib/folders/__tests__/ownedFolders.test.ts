import { describe, expect, it } from 'vitest';
import type { FolderListItem } from '@patto-md/shared';
import { buildOwnedFolderRows, findAncestorIds } from '../ownedFolders';

/**
 * テスト用のフォルダを作る。
 *
 * @param id - フォルダの ID。slug と名前にも使う。
 * @param parentId - 親の ID。
 * @param documentCount - 文書の件数。
 * @returns フォルダ 1 件。
 */
const folder = (
  id: string,
  parentId: string | null = null,
  documentCount = 0,
): FolderListItem => ({
  id,
  slug: `slug-${id}`,
  title: id,
  description: null,
  parentId,
  depth: 0,
  visibility: 'public',
  effectiveVisibility: 'public',
  acceptSubmissions: false,
  documentCount,
  createdAt: '2026-12-15T00:00:00.000Z',
});

describe('自分のフォルダの階層(src/lib/folders/ownedFolders.ts)', () => {
  describe('buildOwnedFolderRows', () => {
    const folders = [
      folder('b'),
      folder('a', null, 2),
      folder('a2', 'a'),
      folder('a1', 'a', 3),
      folder('a1x', 'a1'),
    ];

    it('何も開いていなければ、最上位のフォルダだけを名前の順に返す。', () => {
      const rows = buildOwnedFolderRows(folders, new Set());
      expect(rows.map((row) => row.id)).toEqual(['a', 'b']);
      expect(rows[0]).toMatchObject({
        depth: 0,
        hasChildren: true,
        expanded: false,
        documentCount: 2,
      });
      expect(rows[1].hasChildren).toBe(false);
    });

    it('開いたフォルダの子を、親の直後に名前の順で並べる。', () => {
      const rows = buildOwnedFolderRows(folders, new Set(['a', 'a1']));
      expect(rows.map((row) => [row.id, row.depth])).toEqual([
        ['a', 0],
        ['a1', 1],
        ['a1x', 2],
        ['a2', 1],
        ['b', 0],
      ]);
      expect(rows[0].expanded).toBe(true);
    });

    it('閉じた親の子孫は、子が開いていても出さない。', () => {
      const rows = buildOwnedFolderRows(folders, new Set(['a1']));
      expect(rows.map((row) => row.id)).toEqual(['a', 'b']);
    });

    it('親が一覧に無いフォルダは、最上位として扱う。', () => {
      const rows = buildOwnedFolderRows([folder('x', 'missing')], new Set());
      expect(rows.map((row) => row.id)).toEqual(['x']);
    });

    it('同じ親の下は、名前の五十音順に並べ、同名なら ID の順にする。', () => {
      const named = (id: string, title: string): FolderListItem => ({
        ...folder(id),
        title,
      });
      const rows = buildOwnedFolderRows(
        [named('3', 'さ'), named('2', 'あ'), named('1', 'あ')],
        new Set(),
      );
      expect(rows.map((row) => row.id)).toEqual(['1', '2', '3']);
    });

    it('一覧が空なら、空を返す。', () => {
      expect(buildOwnedFolderRows([], new Set())).toEqual([]);
    });
  });

  describe('findAncestorIds', () => {
    const folders = [
      folder('a'),
      folder('a1', 'a'),
      folder('a1x', 'a1'),
      folder('b'),
    ];

    it('slug のフォルダの祖先の ID を、最上位から親の順に返す。', () => {
      expect(findAncestorIds(folders, 'slug-a1x')).toEqual(['a', 'a1']);
    });

    it('最上位のフォルダと、一覧に無い slug には、空を返す。', () => {
      expect(findAncestorIds(folders, 'slug-b')).toEqual([]);
      expect(findAncestorIds(folders, 'unknown')).toEqual([]);
    });

    it('親をたどる途中で循環していても、止まる。', () => {
      const cyclic = [folder('p', 'q'), folder('q', 'p')];
      expect(findAncestorIds(cyclic, 'slug-p')).toEqual(['q']);
    });
  });
});
