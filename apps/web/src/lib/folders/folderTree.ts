/**
 * フォルダの階層ツリーの状態と、表示する行の組み立て、キー操作の判定。
 *
 * ツリーはエクスプローラーの形で、フォルダを先、文書を葉として 1 本に並べる。
 * フォルダは開いたときだけ、子フォルダと文書(1 回に 10 件まで)を読み込み、結果は覚える。
 * 通信は呼び出し側が行い、この module は、取得の結果を状態へ反映する純粋な関数だけを持つ。
 */
import type {
  DocumentListItem,
  FolderChild,
  FolderDetailResponse,
} from '@patto-md/shared';

/** ツリーの 1 回の文書の読み込み件数。 */
export const TREE_DOCUMENTS_PAGE_SIZE = 10;

/** 読み込みの状態。 */
export type LoadStatus = 'idle' | 'loading' | 'loaded' | 'error';

/** ツリーに表示するフォルダの情報。 */
export interface TreeFolder {
  /** フォルダの ID。 */
  id: string;
  /** 正規の slug。 */
  slug: string;
  /** フォルダの名前。 */
  title: string;
  /** フォルダの説明。 */
  description: string | null;
  /** 実効の公開範囲。 */
  effectiveVisibility: FolderChild['effectiveVisibility'];
  /** 他のユーザーからの投稿を受け付けているか。 */
  acceptSubmissions: boolean;
  /** フォルダ自身の文書の件数(子フォルダの文書は含めない)。応答に含まれない根のフォルダは `null`。 */
  documentCount: number | null;
  /** 閲覧者に見せてよい、直下の子フォルダの数。 */
  childCount: number;
}

/** ツリーの 1 つのフォルダの、読み込んだ中身。 */
export interface FolderTreeEntry {
  /** フォルダの情報。 */
  folder: TreeFolder;
  /** 子フォルダの読み込みの状態。 */
  childrenStatus: LoadStatus;
  /** 子フォルダの ID。名前の順。 */
  childIds: string[];
  /** 文書の読み込みの状態。 */
  documentsStatus: LoadStatus;
  /** 読み込んだ文書。 */
  documents: DocumentListItem[];
  /** 読み込んだ文書のページ数。 */
  documentPage: number;
  /** 続きの文書があるか。 */
  hasMoreDocuments: boolean;
  /** 続きの文書を読み込み中か。 */
  isLoadingMore: boolean;
  /** 子フォルダの読み込みの失敗の理由。 */
  childrenError: string | null;
  /** 文書の最初のページの読み込みの失敗の理由。 */
  documentsError: string | null;
  /** 続きの文書の読み込みの失敗の理由。 */
  moreError: string | null;
}

/** ツリーの状態。 */
export interface FolderTreeState {
  /** ツリーの根のフォルダの ID。 */
  rootId: string;
  /** フォルダの ID から、中身への対応。 */
  entries: Record<string, FolderTreeEntry>;
  /** 開いているフォルダの ID。 */
  expanded: ReadonlySet<string>;
}

/** 表示する 1 行。 */
export type TreeRow =
  | {
      type: 'folder';
      key: string;
      depth: number;
      folderId: string;
      folder: TreeFolder;
      expanded: boolean;
      loading: boolean;
    }
  | {
      type: 'document';
      key: string;
      depth: number;
      folderId: string;
      document: DocumentListItem;
    }
  | {
      type: 'more';
      key: string;
      depth: number;
      folderId: string;
      loading: boolean;
      /** 続きの読み込みに失敗したときの理由。 */
      errorMessage: string | null;
    }
  | {
      type: 'note';
      key: string;
      depth: number;
      folderId: string;
      note: 'loading' | 'empty' | 'error';
      message: string | null;
    };

/**
 * 子フォルダの 1 件を、ツリーのフォルダの情報にする。
 *
 * @param child - API の子フォルダ。
 * @returns ツリーのフォルダの情報。
 */
export function toTreeFolder(child: FolderChild): TreeFolder {
  return {
    id: child.id,
    slug: child.slug,
    title: child.title,
    description: child.description,
    effectiveVisibility: child.effectiveVisibility,
    acceptSubmissions: child.acceptSubmissions,
    documentCount: child.documentCount,
    childCount: child.childCount,
  };
}

/**
 * 空の中身を作る。
 *
 * @param folder - フォルダの情報。
 * @returns 何も読み込んでいない中身。
 */
function createEntry(folder: TreeFolder): FolderTreeEntry {
  return {
    folder,
    childrenStatus: 'idle',
    childIds: [],
    documentsStatus: 'idle',
    documents: [],
    documentPage: 0,
    hasMoreDocuments: false,
    isLoadingMore: false,
    childrenError: null,
    documentsError: null,
    moreError: null,
  };
}

/**
 * ページのフォルダを根にして、ツリーを作る。
 *
 * 根は、開いた状態で、子フォルダまで読み込み済みとする(フォルダの取得の応答に含まれるため)。
 * 文書は未読み込みで、呼び出し側が最初のページを読み込む。
 *
 * @param detail - 根のフォルダの取得の応答。
 * @returns 初期状態のツリー。
 */
export function createFolderTree(
  detail: FolderDetailResponse,
): FolderTreeState {
  const root: TreeFolder = {
    id: detail.id,
    slug: detail.slug,
    title: detail.title,
    description: detail.description,
    effectiveVisibility: detail.effectiveVisibility,
    acceptSubmissions: detail.acceptSubmissions,
    documentCount: null,
    childCount: detail.children.length,
  };
  return applyChildren(
    {
      rootId: detail.id,
      entries: { [detail.id]: createEntry(root) },
      expanded: new Set([detail.id]),
    },
    detail.id,
    detail.children,
  );
}

/**
 * 中身を 1 つ更新した、新しい状態を返す。存在しないフォルダは何もしない。
 *
 * @param state - もとの状態。
 * @param folderId - 更新するフォルダの ID。
 * @param update - 新しい中身を返す関数。
 * @returns 新しい状態。
 */
function updateEntry(
  state: FolderTreeState,
  folderId: string,
  update: (entry: FolderTreeEntry) => FolderTreeEntry,
): FolderTreeState {
  const entry = state.entries[folderId];
  if (!entry) return state;
  return {
    ...state,
    entries: { ...state.entries, [folderId]: update(entry) },
  };
}

/**
 * 子フォルダの読み込みの結果を反映する。子フォルダは、まだ中身のない状態で加える。
 *
 * すでに読み込み済みの子は、中身を保つ(再取得で、開いた子の読み込み結果を失わないため)。
 *
 * @param state - もとの状態。
 * @param folderId - 子を読み込んだフォルダの ID。
 * @param children - 子フォルダ。
 * @returns 新しい状態。
 */
export function applyChildren(
  state: FolderTreeState,
  folderId: string,
  children: FolderChild[],
): FolderTreeState {
  if (!state.entries[folderId]) return state;
  const entries = { ...state.entries };
  for (const child of children) {
    const existing = entries[child.id];
    entries[child.id] = existing
      ? { ...existing, folder: toTreeFolder(child) }
      : createEntry(toTreeFolder(child));
  }
  entries[folderId] = {
    ...entries[folderId],
    childrenStatus: 'loaded',
    childIds: children.map((child) => child.id),
    childrenError: null,
  };
  return { ...state, entries };
}

/**
 * 文書の読み込みの結果を反映する。
 *
 * @param state - もとの状態。
 * @param folderId - 文書を読み込んだフォルダの ID。
 * @param items - 読み込んだ文書。
 * @param hasNext - 続きの文書があるか。
 * @param append - `true` なら、読み込み済みの文書の後ろへ足す(「さらに読み込む」)。`false` なら置き換える。
 *   足すときは、読み込み済みの文書を除く。ページ番号で読む間に文書が増えると、同じ文書が次のページにも現れるためである。
 * @returns 新しい状態。
 */
export function applyDocuments(
  state: FolderTreeState,
  folderId: string,
  items: DocumentListItem[],
  hasNext: boolean,
  append: boolean,
): FolderTreeState {
  return updateEntry(state, folderId, (entry) => ({
    ...entry,
    documentsStatus: 'loaded',
    documents: append
      ? [
          ...entry.documents,
          ...items.filter(
            (item) => !entry.documents.some((loaded) => loaded.id === item.id),
          ),
        ]
      : items,
    documentPage: append ? entry.documentPage + 1 : 1,
    hasMoreDocuments: hasNext,
    isLoadingMore: false,
    documentsError: null,
    moreError: null,
  }));
}

/**
 * 読み込みの開始を反映する。
 *
 * @param state - もとの状態。
 * @param folderId - 読み込むフォルダの ID。
 * @param target - 読み込む対象。`children` は子フォルダ、`documents` は文書の最初のページ、`more` は続きの文書。
 * @returns 新しい状態。
 */
export function markLoading(
  state: FolderTreeState,
  folderId: string,
  target: 'children' | 'documents' | 'more',
): FolderTreeState {
  return updateEntry(state, folderId, (entry) => {
    if (target === 'children') {
      return { ...entry, childrenStatus: 'loading', childrenError: null };
    }
    if (target === 'documents') {
      return { ...entry, documentsStatus: 'loading', documentsError: null };
    }
    return { ...entry, isLoadingMore: true, moreError: null };
  });
}

/**
 * 読み込みの失敗を反映する。
 *
 * @param state - もとの状態。
 * @param folderId - 読み込んだフォルダの ID。
 * @param target - 失敗した対象。
 * @param message - 失敗の理由。
 * @returns 新しい状態。
 */
export function markError(
  state: FolderTreeState,
  folderId: string,
  target: 'children' | 'documents' | 'more',
  message: string,
): FolderTreeState {
  return updateEntry(state, folderId, (entry) => {
    if (target === 'children') {
      return { ...entry, childrenStatus: 'error', childrenError: message };
    }
    if (target === 'documents') {
      return { ...entry, documentsStatus: 'error', documentsError: message };
    }
    return { ...entry, isLoadingMore: false, moreError: message };
  });
}

/**
 * 文書の読み込み結果を、すべて捨てる。タグの絞り込みが変わったときに使う。
 *
 * 子フォルダの読み込み結果と、開閉の状態は保つ。
 *
 * @param state - もとの状態。
 * @returns 新しい状態。
 */
export function resetDocuments(state: FolderTreeState): FolderTreeState {
  const entries: Record<string, FolderTreeEntry> = {};
  for (const [id, entry] of Object.entries(state.entries)) {
    entries[id] = {
      ...entry,
      documentsStatus: 'idle',
      documents: [],
      documentPage: 0,
      hasMoreDocuments: false,
      isLoadingMore: false,
      documentsError: null,
      moreError: null,
    };
  }
  return { ...state, entries };
}

/**
 * フォルダの開閉を切り替える。
 *
 * @param state - もとの状態。
 * @param folderId - 切り替えるフォルダの ID。
 * @returns 新しい状態。
 */
export function toggleExpanded(
  state: FolderTreeState,
  folderId: string,
): FolderTreeState {
  if (!state.entries[folderId]) return state;
  const expanded = new Set(state.expanded);
  if (expanded.has(folderId)) {
    expanded.delete(folderId);
  } else {
    expanded.add(folderId);
  }
  return { ...state, expanded };
}

/**
 * フォルダを開いた状態にする。すでに開いていれば、何もしない。
 *
 * @param state - もとの状態。
 * @param folderId - 開くフォルダの ID。
 * @returns 新しい状態。
 */
export function expandFolder(
  state: FolderTreeState,
  folderId: string,
): FolderTreeState {
  if (!state.entries[folderId] || state.expanded.has(folderId)) return state;
  return { ...state, expanded: new Set([...state.expanded, folderId]) };
}

/** 開いたフォルダのうち、これから読み込みが要る対象。 */
export interface PendingLoad {
  /** 読み込むフォルダの ID。 */
  folderId: string;
  /** 子フォルダを読み込むか。 */
  children: boolean;
  /** 文書の最初のページを読み込むか。 */
  documents: boolean;
}

/**
 * 画面に出ているフォルダのうち、まだ読み込んでいないものを返す。
 *
 * 根から、開いているフォルダだけをたどる。子の一覧から消えたフォルダと、閉じた親の下のフォルダは対象にしない。
 * 読み込み中と読み込み済みは含めない。閉じて開き直しても、読み込み済みなら取り直さない。
 * 失敗したものは、既定では含めない。状態が変わるたびに呼ぶと、失敗した読み込みを繰り返すためである。
 * 利用者が再試行を求めたときだけ、`includeFailed` を指定して含める。
 *
 * @param state - ツリーの状態。
 * @param includeFailed - 失敗した読み込みも対象にするか。
 * @returns 読み込みが要るフォルダ。
 */
export function listPendingLoads(
  state: FolderTreeState,
  includeFailed = false,
): PendingLoad[] {
  const pending: PendingLoad[] = [];
  const visit = (folderId: string): void => {
    const entry = state.entries[folderId];
    if (!entry || !state.expanded.has(folderId)) return;
    const children =
      entry.childrenStatus === 'idle' ||
      (includeFailed && entry.childrenStatus === 'error');
    const documents =
      entry.documentsStatus === 'idle' ||
      (includeFailed && entry.documentsStatus === 'error');
    if (children || documents) {
      pending.push({ folderId, children, documents });
    }
    for (const childId of entry.childIds) {
      visit(childId);
    }
  };
  visit(state.rootId);
  return pending;
}

/**
 * 表示する行を、上から順に組み立てる。
 *
 * 各フォルダは、子フォルダを先に、文書を後に並べる。開いたフォルダの読み込み中、空、失敗は、注記の行で示す。
 * 続きの文書があるときは、文書の後ろに「さらに読み込む」の行を置く。
 *
 * @param state - ツリーの状態。
 * @returns 表示する行。
 */
export function flattenTree(state: FolderTreeState): TreeRow[] {
  const rows: TreeRow[] = [];

  const visit = (folderId: string, depth: number): void => {
    const entry = state.entries[folderId];
    if (!entry) return;
    const expanded = state.expanded.has(folderId);
    const loading =
      entry.childrenStatus === 'loading' || entry.documentsStatus === 'loading';
    rows.push({
      type: 'folder',
      key: `f:${folderId}`,
      depth,
      folderId,
      folder: entry.folder,
      expanded,
      loading,
    });
    if (!expanded) return;

    for (const childId of entry.childIds) {
      visit(childId, depth + 1);
    }
    for (const document of entry.documents) {
      rows.push({
        type: 'document',
        key: `d:${document.id}`,
        depth: depth + 1,
        folderId,
        document,
      });
    }
    if (entry.hasMoreDocuments) {
      rows.push({
        type: 'more',
        key: `m:${folderId}`,
        depth: depth + 1,
        folderId,
        loading: entry.isLoadingMore,
        errorMessage: entry.moreError,
      });
    }

    const failed =
      entry.childrenStatus === 'error' || entry.documentsStatus === 'error';
    const settled =
      entry.childrenStatus === 'loaded' && entry.documentsStatus === 'loaded';
    if (failed) {
      rows.push({
        type: 'note',
        key: `n:${folderId}`,
        depth: depth + 1,
        folderId,
        note: 'error',
        message:
          entry.childrenStatus === 'error'
            ? entry.childrenError
            : entry.documentsError,
      });
    } else if (loading || !settled) {
      rows.push({
        type: 'note',
        key: `n:${folderId}`,
        depth: depth + 1,
        folderId,
        note: 'loading',
        message: null,
      });
    } else if (entry.childIds.length === 0 && entry.documents.length === 0) {
      rows.push({
        type: 'note',
        key: `n:${folderId}`,
        depth: depth + 1,
        folderId,
        note: 'empty',
        message: null,
      });
    }
  };

  visit(state.rootId, 0);
  return rows;
}

/** キー操作の結果。 */
export type TreeKeyAction =
  | { type: 'focus'; key: string }
  | { type: 'toggle'; folderId: string }
  | { type: 'activate'; key: string }
  | { type: 'none' };

/**
 * ツリーのキー操作を、行動に変える。
 *
 * 上下で移動し、Home と End で先頭と末尾へ移る。右はフォルダを開くか、開いていれば最初の子へ移る。
 * 左はフォルダを閉じるか、閉じていれば親へ移る。Enter と空白は、行を選ぶ。
 * 移動の対象は、フォルダと文書の行だけで、注記と「さらに読み込む」の行は飛ばす。
 *
 * @param rows - 表示している行。
 * @param currentKey - いまフォーカスのある行のキー。
 * @param key - 押されたキー(`KeyboardEvent.key`)。
 * @returns 行うべき行動。
 */
export function resolveTreeKey(
  rows: TreeRow[],
  currentKey: string,
  key: string,
): TreeKeyAction {
  const items = rows.filter(
    (row) => row.type === 'folder' || row.type === 'document',
  );
  const index = items.findIndex((row) => row.key === currentKey);
  if (index < 0) return { type: 'none' };
  const current = items[index];

  switch (key) {
    case 'ArrowDown':
      return items[index + 1]
        ? { type: 'focus', key: items[index + 1].key }
        : { type: 'none' };
    case 'ArrowUp':
      return items[index - 1]
        ? { type: 'focus', key: items[index - 1].key }
        : { type: 'none' };
    case 'Home':
      return { type: 'focus', key: items[0].key };
    case 'End':
      return { type: 'focus', key: items[items.length - 1].key };
    case 'ArrowRight': {
      if (current.type !== 'folder') return { type: 'none' };
      if (!current.expanded) {
        return { type: 'toggle', folderId: current.folderId };
      }
      const next = items[index + 1];
      return next && next.depth > current.depth
        ? { type: 'focus', key: next.key }
        : { type: 'none' };
    }
    case 'ArrowLeft': {
      if (current.type === 'folder' && current.expanded) {
        return { type: 'toggle', folderId: current.folderId };
      }
      for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
        if (items[cursor].depth < current.depth) {
          return { type: 'focus', key: items[cursor].key };
        }
      }
      return { type: 'none' };
    }
    case 'Enter':
    case ' ':
      return { type: 'activate', key: current.key };
    default:
      return { type: 'none' };
  }
}
