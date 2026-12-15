import {
  folderSlugSchema,
  folderTagLimitSchema,
  folderTitleSchema,
  MAX_DESCRIPTION_LENGTH,
  MAX_PASSCODE_LENGTH,
  MIN_PASSCODE_LENGTH,
  normalizeFolderSlug,
  type FolderUpdateRequest,
  type FolderVisibility,
} from '@patto-md/shared';
import type { FolderFormErrors } from './folderForm';

/** タグの上限の入力として受け付ける書式。10 進の数字だけで、符号と小数点以下は許す (範囲と整数かは、スキーマで検査する)。 */
const TAG_LIMIT_PATTERN = /^-?\d+(?:\.\d+)?$/;

/** 設定の画面が編集の起点にする、今のフォルダの値。 */
export interface FolderSettingsOriginal {
  /** フォルダの名前。 */
  title: string;
  /** 正規の URL の slug。 */
  slug: string;
  /** フォルダの説明。無ければ `null`。 */
  description: string | null;
  /** 自分に設定した公開範囲。 */
  visibility: FolderVisibility;
  /** 他のユーザーからの投稿を受け付けているか。 */
  acceptSubmissions: boolean;
  /** タグの種類の上限。既定の上限なら `null`。 */
  tagLimit: number | null;
}

/** 設定の画面の入力値。入力欄の値なので、数も文字列で持つ。 */
export interface FolderSettingsValues {
  /** フォルダの名前。 */
  title: string;
  /** 正規の URL の slug。 */
  slug: string;
  /** フォルダの説明。空なら説明を消す。 */
  description: string;
  /** 自分に設定する公開範囲。 */
  visibility: FolderVisibility;
  /** パスコード。保護へ変えるときは必須、保護のままなら変えるときだけ入れる。 */
  passcode: string;
  /** 他のユーザーからの投稿を受け付けるか。 */
  acceptSubmissions: boolean;
  /** タグの種類の上限。空なら既定の上限。 */
  tagLimit: string;
}

/** 設定の入力の、項目ごとの誤り。 */
export interface FolderSettingsErrors extends FolderFormErrors {
  /** 説明の誤り。 */
  description?: string;
  /** タグの上限の誤り。 */
  tagLimit?: string;
}

/** 設定の検証の結果。`request` が `null` のときは、変更が無い。 */
export type FolderSettingsResult =
  | { ok: true; request: FolderUpdateRequest | null }
  | { ok: false; errors: FolderSettingsErrors };

/**
 * 今のフォルダの値を、設定の画面の入力値にする。
 *
 * @param original - 今のフォルダの値。
 * @returns 入力欄の初期値。パスコードは今の値を取得できないため、空にする。
 */
export function toSettingsValues(
  original: FolderSettingsOriginal,
): FolderSettingsValues {
  return {
    title: original.title,
    slug: original.slug,
    description: original.description ?? '',
    visibility: original.visibility,
    passcode: '',
    acceptSubmissions: original.acceptSubmissions,
    tagLimit: original.tagLimit === null ? '' : String(original.tagLimit),
  };
}

/**
 * 設定の入力を検証し、今の値から変わった項目だけの更新の要求を作る。
 *
 * URL の slug は、API と同じ共有のスキーマで検査する。変えると、古い slug は API が別名として残す。
 * 公開範囲を保護へ変えるときは、パスコードが必須になる。保護のままでパスコードを入力したときは、
 * パスコードだけを送る (公開範囲は送らない)。保護から外すときは、パスコードを送らない。
 *
 * @param original - 今のフォルダの値。
 * @param values - 設定の入力値。
 * @returns 検証に成功したときは更新の要求 (変更が無ければ `null`)、失敗したときは項目ごとの誤り。
 */
export function buildFolderUpdate(
  original: FolderSettingsOriginal,
  values: FolderSettingsValues,
): FolderSettingsResult {
  const errors: FolderSettingsErrors = {};
  const request: FolderUpdateRequest = {};

  const title = folderTitleSchema.safeParse(values.title);
  if (!title.success) {
    errors.title = title.error.issues[0]?.message;
  } else if (title.data !== original.title) {
    request.title = title.data;
  }

  // 変えていない URL は、検査し直さない。あとから予約語が増えても、今の URL で保存できるようにする。
  if (normalizeFolderSlug(values.slug) !== original.slug) {
    const slug = folderSlugSchema.safeParse(values.slug);
    if (!slug.success) {
      errors.slug = slug.error.issues[0]?.message;
    } else {
      request.slug = slug.data;
    }
  }

  const description = values.description.trim();
  if (description.length > MAX_DESCRIPTION_LENGTH) {
    errors.description = `説明は ${MAX_DESCRIPTION_LENGTH} 文字以下で入力してください。`;
  } else if (description !== (original.description ?? '').trim()) {
    request.description = description === '' ? null : description;
  }

  const passcode = values.passcode.trim();
  const isProtected = values.visibility === 'protected';
  const changesVisibility = values.visibility !== original.visibility;
  if (isProtected && (changesVisibility || passcode !== '')) {
    if (
      passcode.length < MIN_PASSCODE_LENGTH ||
      passcode.length > MAX_PASSCODE_LENGTH
    ) {
      errors.passcode = `パスコードは ${MIN_PASSCODE_LENGTH}〜${MAX_PASSCODE_LENGTH} 文字で入力してください。`;
    } else {
      // 保護のままパスコードだけを変えるときは、公開範囲を送らない。
      // 別の画面で公開範囲が変わっていたときに、API が食い違いとして拒否できるようにする。
      if (changesVisibility) request.visibility = 'protected';
      request.passcode = passcode;
    }
  } else if (changesVisibility) {
    request.visibility = values.visibility;
  }

  if (values.acceptSubmissions !== original.acceptSubmissions) {
    request.acceptSubmissions = values.acceptSubmissions;
  }

  const tagLimitText = values.tagLimit.trim();
  if (tagLimitText === '') {
    if (original.tagLimit !== null) request.tagLimit = null;
  } else {
    const tagLimit = folderTagLimitSchema.safeParse(Number(tagLimitText));
    if (!TAG_LIMIT_PATTERN.test(tagLimitText)) {
      errors.tagLimit = 'タグの上限は、数字で入力してください。';
    } else if (!tagLimit.success) {
      errors.tagLimit = tagLimit.error.issues[0]?.message;
    } else if (tagLimit.data !== original.tagLimit) {
      request.tagLimit = tagLimit.data;
    }
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    request: Object.keys(request).length > 0 ? request : null,
  };
}
