import {
  folderSlugSchema,
  folderTitleSchema,
  MAX_PASSCODE_LENGTH,
  MIN_PASSCODE_LENGTH,
  type FolderCreateRequest,
  type FolderVisibility,
} from '@patto-md/shared';

/** フォルダの作成フォームの入力値。 */
export interface FolderCreateFormValues {
  /** 親のフォルダの ID。最上位に作るときは `null`。 */
  parentId: string | null;
  /** フォルダの名前。 */
  title: string;
  /** URL の slug。空なら、API がランダムに発行する。 */
  slug: string;
  /** 公開範囲。 */
  visibility: FolderVisibility;
  /** パスコード。公開範囲が保護のときだけ使う。 */
  passcode: string;
}

/** 入力の項目ごとの、誤りの説明。誤りの無い項目は含めない。 */
export interface FolderFormErrors {
  /** 名前の誤り。 */
  title?: string;
  /** URL の誤り。 */
  slug?: string;
  /** パスコードの誤り。 */
  passcode?: string;
}

/** 作成フォームの検証の結果。 */
export type FolderCreateFormResult =
  | { ok: true; request: FolderCreateRequest }
  | { ok: false; errors: FolderFormErrors };

/**
 * フォルダの作成フォームを検証し、API へ送る要求を作る。
 *
 * 名前と URL は、API と同じ共有のスキーマで検査する。名前は前後の空白を除き、URL は小文字にそろえる。
 * URL が空なら要求に含めず、API のランダムな発行に任せる。
 * パスコードは、API と同じく前後の空白を除いて検査する。公開範囲が保護のときだけ必須とし、それ以外では要求に含めない。
 *
 * @param values - フォームの入力値。
 * @returns 検証に成功したときは要求、失敗したときは項目ごとの誤り。
 */
export function validateFolderCreateForm(
  values: FolderCreateFormValues,
): FolderCreateFormResult {
  const errors: FolderFormErrors = {};

  const title = folderTitleSchema.safeParse(values.title);
  if (!title.success) errors.title = title.error.issues[0]?.message;

  let slug: string | undefined;
  if (values.slug.trim() !== '') {
    const checked = folderSlugSchema.safeParse(values.slug);
    if (checked.success) {
      slug = checked.data;
    } else {
      errors.slug = checked.error.issues[0]?.message;
    }
  }

  const isProtected = values.visibility === 'protected';
  const passcode = values.passcode.trim();
  if (
    isProtected &&
    (passcode.length < MIN_PASSCODE_LENGTH ||
      passcode.length > MAX_PASSCODE_LENGTH)
  ) {
    errors.passcode = `パスコードは ${MIN_PASSCODE_LENGTH}〜${MAX_PASSCODE_LENGTH} 文字で入力してください。`;
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };

  const request: FolderCreateRequest = {
    title: values.title.trim(),
    visibility: values.visibility,
  };
  if (slug !== undefined) request.slug = slug;
  if (isProtected) request.passcode = passcode;
  if (values.parentId !== null) request.parentId = values.parentId;
  return { ok: true, request };
}
