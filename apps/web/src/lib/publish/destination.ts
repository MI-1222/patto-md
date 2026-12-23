/**
 * 公開の画面で選ぶ、投稿先 (フォルダとタグ) の純粋なロジック。
 *
 * 入力の解釈と検査、選択肢の組み立てだけを持ち、通信と描画は呼び出し側が行う。
 *
 * @module
 */
import {
  MAX_TAG_LENGTH,
  MAX_TAGS_PER_DOCUMENT,
  splitTagList,
  validateTag,
  type FolderCreateResponse,
  type FolderListItem,
} from '@patto-md/shared';

/** 投稿先として選べるフォルダ。 */
export interface DestinationFolder {
  /** フォルダの ID。登録の要求の `folderId` になる。 */
  id: string;
  /** 正規の slug。 */
  slug: string;
  /** フォルダの名前。 */
  title: string;
  /** 祖先を含めた表示名 (`親 / 子`)。 */
  label: string;
  /** 自分が所有するフォルダか。 */
  isOwned: boolean;
  /** 他のユーザーからの投稿を受け付けているか。 */
  acceptSubmissions: boolean;
  /** 閲覧がパスコードで保護されているか (祖先の保護を引き継ぐ場合を含む)。保護のフォルダの文書には、OGP 画像を付けられない。 */
  isProtected: boolean;
}

/** タグの入力の検査の結果。 */
export interface TagInputResult {
  /** 正規化し、重複を除いたタグ。`error` があるときは、検査を通ったものだけ。 */
  tags: string[];
  /** 入力の誤りの説明。誤りが無ければ `null`。 */
  error: string | null;
}

/** 表示名で、祖先と自分をつなぐ区切り。 */
const LABEL_SEPARATOR = ' / ';

/**
 * 自分のフォルダの一覧から、投稿先の選択肢を作る。
 *
 * 階層の順 (親の直後に子。同じ親の下は名前の順) に並べ、表示名に祖先の名前を含める。
 * 親が一覧に無いフォルダは、最上位として扱う。
 *
 * @param folders - 自分のフォルダの一覧。
 * @returns 投稿先の選択肢。
 */
export function buildOwnedDestinationFolders(
  folders: readonly FolderListItem[],
): DestinationFolder[] {
  const ids = new Set(folders.map((folder) => folder.id));
  const children = new Map<string | null, FolderListItem[]>();
  for (const folder of folders) {
    const parentId =
      folder.parentId !== null && ids.has(folder.parentId)
        ? folder.parentId
        : null;
    const siblings = children.get(parentId) ?? [];
    siblings.push(folder);
    children.set(parentId, siblings);
  }
  for (const siblings of children.values()) {
    siblings.sort(
      (a, b) =>
        a.title.localeCompare(b.title, 'ja') || a.id.localeCompare(b.id),
    );
  }

  const result: DestinationFolder[] = [];
  const visit = (parentId: string | null, parentLabel: string) => {
    for (const folder of children.get(parentId) ?? []) {
      const label = parentLabel
        ? `${parentLabel}${LABEL_SEPARATOR}${folder.title}`
        : folder.title;
      result.push({
        id: folder.id,
        slug: folder.slug,
        title: folder.title,
        label,
        isOwned: true,
        acceptSubmissions: folder.acceptSubmissions,
        isProtected: folder.effectiveVisibility === 'protected',
      });
      visit(folder.id, label);
    }
  };
  visit(null, '');
  return result;
}

/**
 * 作成したフォルダの応答を、自分のフォルダの一覧の 1 件の形にする。
 *
 * 公開の画面で作ったフォルダを、一覧を取り直さずに選択肢へ加えるために使う。作ったばかりのため、文書の数は 0 とする。
 *
 * @param created - フォルダの作成の応答。
 * @returns 自分のフォルダの一覧の 1 件。
 */
export function createdFolderToListItem(
  created: FolderCreateResponse,
): FolderListItem {
  return {
    id: created.id,
    slug: created.slug,
    title: created.title,
    description: created.description,
    parentId: created.parentId,
    depth: created.depth,
    visibility: created.visibility,
    effectiveVisibility: created.effectiveVisibility,
    acceptSubmissions: created.acceptSubmissions,
    documentCount: 0,
    createdAt: created.createdAt,
  };
}

/**
 * タグの入力欄の文字列を検査し、登録に使うタグの一覧にする。
 *
 * 空白、カンマ、読点で区切り、API と同じ規則で正規化する。重複は 1 件にまとめる。
 * 形式の誤りのタグがあっても、残りのタグは `tags` に含める。誤りの説明は `error` に入れ、公開の可否の判定に使う。
 *
 * @param input - タグの入力欄の文字列。
 * @param options - 検査の設定。`enforceLimit` を偽にすると、1 文書の上限 (件数) を検査しない。外すタグのように、
 *   複数の文書から外すタグを並べる入力で使う。既定は検査する。
 * @returns 検査を通ったタグと、誤りの説明。
 */
export function parseTagInput(
  input: string,
  options: { enforceLimit?: boolean } = {},
): TagInputResult {
  const { enforceLimit = true } = options;
  const tags: string[] = [];
  const invalid: string[] = [];
  for (const raw of splitTagList(input)) {
    const result = validateTag(raw);
    if (!result.ok) {
      if (!invalid.includes(raw)) invalid.push(raw);
      continue;
    }
    if (!tags.includes(result.tag)) tags.push(result.tag);
  }

  if (invalid.length > 0) {
    const shown = invalid
      .slice(0, 3)
      .map((tag) => `「${tag}」`)
      .join('');
    const rest = invalid.length > 3 ? ` ほか ${invalid.length - 3} 件` : '';
    return {
      tags,
      error: `使えないタグがあります: ${shown}${rest}。タグは 1〜${MAX_TAG_LENGTH} 文字で、先頭のハイフン、括弧、縦棒、見えない文字は使えません。`,
    };
  }
  if (enforceLimit && tags.length > MAX_TAGS_PER_DOCUMENT) {
    return {
      tags,
      error: `タグは ${MAX_TAGS_PER_DOCUMENT} 件までです。(現在 ${tags.length} 件)`,
    };
  }
  return { tags, error: null };
}

/** 公開の画面の URL で、投稿先のフォルダの slug を引き継ぐクエリのキー。 */
export const DESTINATION_FOLDER_QUERY_KEY = 'folder';

/**
 * 公開の画面へ、投稿先のフォルダを引き継ぐ URL を返す。
 *
 * フォルダのページの「このフォルダへ投稿」が使う。公開の画面は、クエリの `folder` を最初の選択にする。
 *
 * @param slug - フォルダの slug。
 * @returns `/?folder=<slug>`。slug は URL 用に符号化する。
 */
export function buildPublishHref(slug: string): string {
  return `/?${DESTINATION_FOLDER_QUERY_KEY}=${encodeURIComponent(slug)}`;
}

/** 整理の入力で、「今の所属のまま」を表す選択肢の値。フォルダの ID とは重ならない。 */
export const KEEP_FOLDER_VALUE = '__keep__';

/** 文書の整理の計画。 */
export interface OrganizePlan {
  /** 整理 API に送る要求。変更が無いときは `null`。 */
  request: { folderId?: string | null; tags?: string[] } | null;
  /** 所属を変えるか。 */
  movesFolder: boolean;
  /** タグを付け替えるか。 */
  changesTags: boolean;
}

/**
 * 整理の入力から、API に送る要求を組み立てる。変わった項目だけを含める。
 *
 * - 所属: 選択が `KEEP_FOLDER_VALUE` なら変えない。空文字列は「フォルダから外す」で、今も所属が無いと分かっているときは変えない。
 *   今の所属が分からない (`undefined`) ときに外す、または選ぶ場合は、そのまま要求に含める。
 * - タグ: 今のタグと、順序と重複を除いた内容が同じなら変えない。
 *
 * @param input - 整理の入力。
 * @param input.selectedFolderId - フォルダの選択の値 (`KEEP_FOLDER_VALUE`、空文字列、フォルダの ID のいずれか)。
 * @param input.currentFolderId - 今の所属先の ID。所属が無いときは `null`、公開されない所属で分からないときは `undefined`。
 * @param input.currentTags - 今のタグ。
 * @param input.nextTags - 付け替え後のタグ (検査と正規化を済ませたもの)。
 * @returns 整理の計画。
 */
export function planOrganize(input: {
  selectedFolderId: string;
  currentFolderId: string | null | undefined;
  currentTags: readonly string[];
  nextTags: readonly string[];
}): OrganizePlan {
  const { selectedFolderId, currentFolderId, currentTags, nextTags } = input;

  let folderId: string | null | undefined;
  if (selectedFolderId === KEEP_FOLDER_VALUE) {
    folderId = undefined;
  } else if (selectedFolderId === '') {
    folderId = currentFolderId === null ? undefined : null;
  } else {
    folderId =
      selectedFolderId === currentFolderId ? undefined : selectedFolderId;
  }

  const current = new Set(currentTags);
  const next = new Set(nextTags);
  const changesTags =
    current.size !== next.size || [...next].some((tag) => !current.has(tag));

  const request: NonNullable<OrganizePlan['request']> = {};
  if (folderId !== undefined) request.folderId = folderId;
  if (changesTags) request.tags = [...next];

  return {
    request: Object.keys(request).length > 0 ? request : null,
    movesFolder: folderId !== undefined,
    changesTags,
  };
}
