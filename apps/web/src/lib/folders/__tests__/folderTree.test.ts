import { describe, expect, it } from 'vitest';
import type {
  DocumentListItem,
  FolderChild,
  FolderDetailResponse,
} from '@patto-md/shared';
import {
  applyChildren,
  applyDocuments,
  createFolderTree,
  expandFolder,
  flattenTree,
  listPendingLoads,
  markError,
  markLoading,
  resetDocuments,
  resolveTreeKey,
  toggleExpanded,
  type FolderTreeState,
} from '../folderTree';

/** テスト用の子フォルダを作る。 */
const child = (
  id: string,
  overrides: Partial<FolderChild> = {},
): FolderChild => ({
  id,
  slug: id,
  title: `フォルダ ${id}`,
  description: null,
  parentId: 'root',
  depth: 1,
  visibility: 'public',
  effectiveVisibility: 'public',
  acceptSubmissions: false,
  documentCount: 3,
  createdAt: '2026-12-01T00:00:00.000Z',
  childCount: 0,
  ...overrides,
});

/** テスト用の文書を作る。 */
const doc = (id: string): DocumentListItem => ({
  id,
  title: `文書 ${id}`,
  description: null,
  expiresAt: null,
  visibility: 'public',
  createdAt: '2026-12-01T00:00:00.000Z',
  attachmentCount: 0,
  tags: [],
  folder: null,
});

/** テスト用の根のフォルダの取得の応答。 */
const detail = (children: FolderChild[]): FolderDetailResponse =>
  ({
    id: 'root',
    slug: 'root',
    title: '根',
    description: null,
    parentId: null,
    depth: 0,
    visibility: 'public',
    effectiveVisibility: 'public',
    isProtected: false,
    acceptSubmissions: true,
    documentCount: 5,
    tagLimit: null,
    ownerUserId: null,
    ownerProvider: null,
    aliases: [],
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ancestors: [],
    children,
  }) as FolderDetailResponse;

/** 根に子 2 つ(a、b)があり、根の文書を読み込み済みのツリー。 */
const sampleTree = (): FolderTreeState =>
  applyDocuments(
    createFolderTree(detail([child('a'), child('b')])),
    'root',
    [doc('d1'), doc('d2')],
    false,
    false,
  );

/** 行のキーの並び。 */
const keys = (state: FolderTreeState) =>
  flattenTree(state).map((row) => row.key);

describe('フォルダの階層ツリー(src/lib/folders/folderTree.ts)', () => {
  describe('createFolderTree と flattenTree', () => {
    it('根を開いた状態で作り、子フォルダを先、文書を後に並べる。', () => {
      expect(keys(sampleTree())).toEqual([
        'f:root',
        'f:a',
        'f:b',
        'd:d1',
        'd:d2',
      ]);
    });

    it('各行の深さは、根を 0 とし、中身を 1 段下げる。', () => {
      const depths = flattenTree(sampleTree()).map((row) => row.depth);
      expect(depths).toEqual([0, 1, 1, 1, 1]);
    });

    it('根の文書の件数は応答の値で、子フォルダの数は応答から数える。', () => {
      const root = createFolderTree(detail([child('a')])).entries.root.folder;
      expect(root.documentCount).toBe(5);
      expect(root.childCount).toBe(1);
    });

    it('閉じたフォルダの中身は、並べない。', () => {
      const closed = toggleExpanded(sampleTree(), 'root');
      expect(keys(closed)).toEqual(['f:root']);
    });

    it('根の文書が未読み込みの間は、読み込み中の注記を出す。', () => {
      const rows = flattenTree(createFolderTree(detail([child('a')])));
      expect(rows.at(-1)).toMatchObject({ type: 'note', note: 'loading' });
    });

    it('子も文書も無い読み込み済みのフォルダは、空の注記を出す。', () => {
      let state = createFolderTree(detail([]));
      state = applyDocuments(state, 'root', [], false, false);
      expect(flattenTree(state).at(-1)).toMatchObject({
        type: 'note',
        note: 'empty',
      });
    });

    it('続きの文書があるときは、文書の後ろに「さらに読み込む」の行を置く。', () => {
      const state = applyDocuments(
        createFolderTree(detail([])),
        'root',
        [doc('d1')],
        true,
        false,
      );
      expect(keys(state)).toEqual(['f:root', 'd:d1', 'm:root']);
    });

    it('読み込みに失敗したフォルダは、理由つきの失敗の注記を出す。', () => {
      let state = createFolderTree(detail([child('a')]));
      state = expandFolder(state, 'a');
      state = markError(state, 'a', 'documents', '取得に失敗。');
      const note = flattenTree(state).find((row) => row.key === 'n:a');
      expect(note).toMatchObject({ note: 'error', message: '取得に失敗。' });
    });

    it('子の失敗の後に文書が成功しても、子の失敗の理由を注記に残す。', () => {
      let state = expandFolder(createFolderTree(detail([child('a')])), 'a');
      state = markError(state, 'a', 'children', '子の取得に失敗。');
      state = applyDocuments(state, 'a', [], false, false);
      const note = flattenTree(state).find((row) => row.key === 'n:a');
      expect(note).toMatchObject({
        note: 'error',
        message: '子の取得に失敗。',
      });
    });

    it('続きの文書の読み込みに失敗したときは、「さらに読み込む」の行に理由を持たせる。', () => {
      let state = applyDocuments(
        createFolderTree(detail([])),
        'root',
        [doc('d1')],
        true,
        false,
      );
      state = markError(state, 'root', 'more', '続きの取得に失敗。');
      const more = flattenTree(state).find((row) => row.key === 'm:root');
      expect(more).toMatchObject({
        type: 'more',
        loading: false,
        errorMessage: '続きの取得に失敗。',
      });
      // 続きの失敗は、フォルダの読み込みの失敗の注記にはしない。
      expect(flattenTree(state).some((row) => row.type === 'note')).toBe(false);
      state = markLoading(state, 'root', 'more');
      expect(
        flattenTree(state).find((row) => row.key === 'm:root'),
      ).toMatchObject({ loading: true, errorMessage: null });
    });

    it('開いた子フォルダの中身は、その子の直後に、1 段深く並べる。', () => {
      let state = sampleTree();
      state = expandFolder(state, 'a');
      state = applyChildren(state, 'a', [child('a1', { parentId: 'a' })]);
      state = applyDocuments(state, 'a', [doc('x')], false, false);
      expect(keys(state)).toEqual([
        'f:root',
        'f:a',
        'f:a1',
        'd:x',
        'f:b',
        'd:d1',
        'd:d2',
      ]);
    });
  });

  describe('読み込みの反映', () => {
    it('「さらに読み込む」は、文書を後ろへ足し、ページ数を進める。', () => {
      let state = applyDocuments(
        createFolderTree(detail([])),
        'root',
        [doc('d1')],
        true,
        false,
      );
      state = markLoading(state, 'root', 'more');
      expect(state.entries.root.isLoadingMore).toBe(true);
      state = applyDocuments(state, 'root', [doc('d2')], false, true);
      expect(state.entries.root.documents.map((d) => d.id)).toEqual([
        'd1',
        'd2',
      ]);
      expect(state.entries.root.documentPage).toBe(2);
      expect(state.entries.root.hasMoreDocuments).toBe(false);
      expect(state.entries.root.isLoadingMore).toBe(false);
    });

    it('「さらに読み込む」で、読み込み済みの文書と同じ文書が届いても、重複させない。', () => {
      let state = applyDocuments(
        createFolderTree(detail([])),
        'root',
        [doc('d1'), doc('d2')],
        true,
        false,
      );
      state = applyDocuments(
        state,
        'root',
        [doc('d2'), doc('d3')],
        false,
        true,
      );
      expect(state.entries.root.documents.map((d) => d.id)).toEqual([
        'd1',
        'd2',
        'd3',
      ]);
    });

    it('最初のページを読み込み直すと、文書を置き換える。', () => {
      let state = applyDocuments(
        createFolderTree(detail([])),
        'root',
        [doc('d1'), doc('d2')],
        true,
        false,
      );
      state = applyDocuments(state, 'root', [doc('d9')], false, false);
      expect(state.entries.root.documents.map((d) => d.id)).toEqual(['d9']);
      expect(state.entries.root.documentPage).toBe(1);
    });

    it('子フォルダを再び読み込んでも、読み込み済みの子の中身は失わない。', () => {
      let state = sampleTree();
      state = applyDocuments(state, 'a', [doc('x')], false, false);
      state = applyChildren(state, 'root', [
        child('a', { title: '改名' }),
        child('b'),
      ]);
      expect(state.entries.a.documents).toHaveLength(1);
      expect(state.entries.a.folder.title).toBe('改名');
    });

    it('存在しないフォルダへの反映は、状態を変えない。', () => {
      const state = sampleTree();
      expect(applyDocuments(state, 'none', [], false, false)).toBe(state);
      expect(markLoading(state, 'none', 'children')).toBe(state);
      expect(markError(state, 'none', 'children', 'x')).toBe(state);
      expect(applyChildren(state, 'none', [])).toBe(state);
      expect(toggleExpanded(state, 'none')).toBe(state);
      expect(expandFolder(state, 'none')).toBe(state);
    });

    it('絞り込みが変わったときは、文書の読み込みの状態、ページ数、続き、失敗の理由もすべて初期化する。', () => {
      let state = applyDocuments(sampleTree(), 'root', [doc('d3')], true, true);
      state = markLoading(state, 'root', 'more');
      state = markError(state, 'root', 'more', '続きの失敗');
      state = markError(state, 'root', 'documents', '文書の失敗');
      state = resetDocuments(state);
      expect(state.entries.root).toMatchObject({
        documentsStatus: 'idle',
        documents: [],
        documentPage: 0,
        hasMoreDocuments: false,
        isLoadingMore: false,
        documentsError: null,
        moreError: null,
      });
    });

    it('絞り込みが変わったときは、文書だけを捨て、子と開閉は保つ。', () => {
      let state = expandFolder(sampleTree(), 'a');
      state = resetDocuments(state);
      expect(state.entries.root.documents).toEqual([]);
      expect(state.entries.root.documentsStatus).toBe('idle');
      expect(state.entries.root.childIds).toEqual(['a', 'b']);
      expect(state.expanded.has('a')).toBe(true);
    });
  });

  describe('listPendingLoads', () => {
    it('開いていて、未読み込みのフォルダだけを返す。', () => {
      const state = expandFolder(sampleTree(), 'a');
      expect(listPendingLoads(state)).toEqual([
        { folderId: 'a', children: true, documents: true },
      ]);
    });

    it('読み込み中は返さない。失敗したものは、再試行を求めたときだけ返す。', () => {
      let state = expandFolder(sampleTree(), 'a');
      state = markLoading(state, 'a', 'children');
      state = markLoading(state, 'a', 'documents');
      expect(listPendingLoads(state)).toEqual([]);
      state = markError(state, 'a', 'documents', '失敗');
      state = applyChildren(state, 'a', []);
      expect(listPendingLoads(state)).toEqual([]);
      expect(listPendingLoads(state, true)).toEqual([
        { folderId: 'a', children: false, documents: true },
      ]);
    });

    it('子の読み込みに失敗したフォルダも、再試行を求めたときは対象にする。', () => {
      let state = expandFolder(sampleTree(), 'a');
      state = markError(state, 'a', 'children', '失敗');
      state = applyDocuments(state, 'a', [], false, false);
      expect(listPendingLoads(state)).toEqual([]);
      expect(listPendingLoads(state, true)).toEqual([
        { folderId: 'a', children: true, documents: false },
      ]);
    });

    it('子の一覧から消えたフォルダと、閉じた親の下のフォルダは、対象にしない。', () => {
      let state = expandFolder(expandFolder(sampleTree(), 'a'), 'b');
      state = applyChildren(state, 'a', [child('a1', { parentId: 'a' })]);
      state = applyDocuments(state, 'a', [], false, false);
      state = expandFolder(state, 'a1');
      // a1 は a が閉じると画面に出ない。
      const closedParent = toggleExpanded(state, 'a');
      expect(listPendingLoads(closedParent).map((p) => p.folderId)).toEqual([
        'b',
      ]);
      // 親の更新で a1 が一覧から消えても、開いた状態は残るが対象にしない。
      const removed = applyChildren(state, 'a', []);
      expect(listPendingLoads(removed).map((p) => p.folderId)).toEqual(['b']);
    });

    it('閉じて開き直しても、読み込み済みなら取り直さない。', () => {
      let state = expandFolder(sampleTree(), 'a');
      state = applyChildren(state, 'a', []);
      state = applyDocuments(state, 'a', [], false, false);
      state = toggleExpanded(toggleExpanded(state, 'a'), 'a');
      expect(listPendingLoads(state)).toEqual([]);
    });

    it('絞り込みを変えた後は、開いているフォルダの文書だけを取り直す。', () => {
      const state = resetDocuments(sampleTree());
      expect(listPendingLoads(state)).toEqual([
        { folderId: 'root', children: false, documents: true },
      ]);
    });
  });

  describe('resolveTreeKey', () => {
    const rows = flattenTree(
      (() => {
        let state = sampleTree();
        state = expandFolder(state, 'a');
        state = applyChildren(state, 'a', [child('a1', { parentId: 'a' })]);
        state = applyDocuments(state, 'a', [doc('x')], true, false);
        return state;
      })(),
    );
    // 行の並び: f:root, f:a, f:a1, d:x, m:a, f:b, d:d1, d:d2

    it('上下で、フォルダと文書の行だけを移動し、注記と「さらに読み込む」の行は飛ばす。', () => {
      expect(resolveTreeKey(rows, 'd:x', 'ArrowDown')).toEqual({
        type: 'focus',
        key: 'f:b',
      });
      expect(resolveTreeKey(rows, 'f:b', 'ArrowUp')).toEqual({
        type: 'focus',
        key: 'd:x',
      });
    });

    it('先頭と末尾では、それ以上は動かない。Home と End で端へ移る。', () => {
      expect(resolveTreeKey(rows, 'f:root', 'ArrowUp')).toEqual({
        type: 'none',
      });
      expect(resolveTreeKey(rows, 'd:d2', 'ArrowDown')).toEqual({
        type: 'none',
      });
      expect(resolveTreeKey(rows, 'd:x', 'Home')).toEqual({
        type: 'focus',
        key: 'f:root',
      });
      expect(resolveTreeKey(rows, 'f:root', 'End')).toEqual({
        type: 'focus',
        key: 'd:d2',
      });
    });

    it('右は、閉じたフォルダを開き、開いたフォルダでは最初の子へ移る。', () => {
      expect(resolveTreeKey(rows, 'f:b', 'ArrowRight')).toEqual({
        type: 'toggle',
        folderId: 'b',
      });
      expect(resolveTreeKey(rows, 'f:a', 'ArrowRight')).toEqual({
        type: 'focus',
        key: 'f:a1',
      });
    });

    it('右は、中身の無い開いたフォルダでは、後ろの兄弟へ移らない。', () => {
      let state = createFolderTree(detail([child('a'), child('b')]));
      state = expandFolder(state, 'a');
      state = applyChildren(state, 'a', []);
      state = applyDocuments(state, 'a', [], false, false);
      const siblingRows = flattenTree(state);
      expect(resolveTreeKey(siblingRows, 'f:a', 'ArrowRight')).toEqual({
        type: 'none',
      });
    });

    it('右は、文書の行では何もせず、中身の無い開いたフォルダでも動かない。', () => {
      expect(resolveTreeKey(rows, 'd:d1', 'ArrowRight')).toEqual({
        type: 'none',
      });
      const emptyOpen = flattenTree(
        applyDocuments(createFolderTree(detail([])), 'root', [], false, false),
      );
      expect(resolveTreeKey(emptyOpen, 'f:root', 'ArrowRight')).toEqual({
        type: 'none',
      });
    });

    it('左は、開いたフォルダを閉じる。根でも同じ。', () => {
      expect(resolveTreeKey(rows, 'f:a', 'ArrowLeft')).toEqual({
        type: 'toggle',
        folderId: 'a',
      });
      expect(resolveTreeKey(rows, 'f:root', 'ArrowLeft')).toEqual({
        type: 'toggle',
        folderId: 'root',
      });
    });

    it('左は、閉じたフォルダと文書で、1 段浅い直前の行(親)へ移る。', () => {
      expect(resolveTreeKey(rows, 'f:b', 'ArrowLeft')).toEqual({
        type: 'focus',
        key: 'f:root',
      });
      // d:x は a の文書で、同じ深さの a1 ではなく、a が親になる。
      expect(resolveTreeKey(rows, 'd:x', 'ArrowLeft')).toEqual({
        type: 'focus',
        key: 'f:a',
      });
    });

    it('左は、閉じた根では、移る先が無く動かない。', () => {
      const closedRoot = flattenTree(toggleExpanded(sampleTree(), 'root'));
      expect(resolveTreeKey(closedRoot, 'f:root', 'ArrowLeft')).toEqual({
        type: 'none',
      });
    });

    it('Enter と空白は、その行を選ぶ。', () => {
      expect(resolveTreeKey(rows, 'd:d1', 'Enter')).toEqual({
        type: 'activate',
        key: 'd:d1',
      });
      expect(resolveTreeKey(rows, 'f:b', ' ')).toEqual({
        type: 'activate',
        key: 'f:b',
      });
    });

    it('対象外のキーと、存在しない行では、何もしない。', () => {
      expect(resolveTreeKey(rows, 'f:b', 'a')).toEqual({ type: 'none' });
      expect(resolveTreeKey(rows, 'f:none', 'ArrowDown')).toEqual({
        type: 'none',
      });
    });
  });
});
