/**
 * フォルダの操作が、条件に合わず失敗した場合のエラー。
 *
 * 呼び出し側 (ルート、MCP) は、エラーの種類で応答を分ける。
 *
 * @module
 */

import {
  MAX_FOLDER_ALIASES,
  MAX_FOLDER_DEPTH,
  MAX_FOLDERS_PER_OWNER,
} from '@patto-md/shared';

/** 指定した slug が、他のフォルダの slug または別名と重複する場合のエラー。 */
export class FolderSlugTakenError extends Error {
  constructor(message = 'この URL はすでに使われています。') {
    super(message);
    this.name = 'FolderSlugTakenError';
  }
}

/** 所有者のフォルダ数が上限に達している場合のエラー。 */
export class FolderLimitError extends Error {
  constructor(
    message = `作成できるフォルダは ${MAX_FOLDERS_PER_OWNER} 件までです。不要なフォルダを削除してください。`,
  ) {
    super(message);
    this.name = 'FolderLimitError';
  }
}

/** フォルダの別名の数が上限に達している場合のエラー。 */
export class FolderAliasLimitError extends Error {
  constructor(
    message = `別名は ${MAX_FOLDER_ALIASES} 件までです。不要な別名を削除してください。`,
  ) {
    super(message);
    this.name = 'FolderAliasLimitError';
  }
}

/** 文書が残るフォルダを削除しようとした場合のエラー。 */
export class FolderNotEmptyError extends Error {
  constructor(
    message = 'フォルダ内に文書が残っています。文書を移動または削除してから、フォルダを削除してください。',
  ) {
    super(message);
    this.name = 'FolderNotEmptyError';
  }
}

/** 階層の深さの上限を超える操作の場合のエラー。 */
export class FolderDepthError extends Error {
  constructor(message = `フォルダの階層は ${MAX_FOLDER_DEPTH} 段までです。`) {
    super(message);
    this.name = 'FolderDepthError';
  }
}

/** 文書へのタグの付与や文書の移動が、フォルダごとのタグの種類の上限を超える場合に、利用者へ返す文言。 */
export const FOLDER_TAG_LIMIT_MESSAGE =
  'フォルダのタグの種類の上限を超えるため、新しい種類のタグを付けられません。付けるタグを減らすか、すでに使われているタグを選んでください。';

/** タグの種類の上限を超える操作の場合のエラー。 */
export class FolderTagLimitError extends Error {
  constructor(
    message = 'フォルダのタグの種類の上限を超えるため、操作できません。',
  ) {
    super(message);
    this.name = 'FolderTagLimitError';
  }
}

/**
 * D1 のエラーが、フォルダごとのタグの種類の上限を超える書き込みを拒否したものかを判定する。
 * 上限は DB のトリガーが検査するため、書き込みの失敗のメッセージから見分ける。
 *
 * @param error - 捕捉したエラー。
 * @returns タグの種類の上限による拒否の場合は `true`。
 */
export function isFolderTagLimitError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes('folder tag limit exceeded');
}

/** 親にできないフォルダ (所有者のいないフォルダ、別の所有者のフォルダ) を指定した場合のエラー。 */
export class FolderParentInvalidError extends Error {
  constructor(
    message = '親にできないフォルダが指定されました。自分が所有するフォルダだけを、親にできます。',
  ) {
    super(message);
    this.name = 'FolderParentInvalidError';
  }
}

/** 子フォルダが残るフォルダを削除しようとした場合のエラー。 */
export class FolderHasChildrenError extends Error {
  constructor(
    message = 'フォルダ内に子フォルダが残っています。子フォルダを移動または削除してから、フォルダを削除してください。',
  ) {
    super(message);
    this.name = 'FolderHasChildrenError';
  }
}

/** 自分の部分木 (自分、子孫) の下へ移そうとした場合のエラー。 */
export class FolderCycleError extends Error {
  constructor(
    message = 'フォルダを、自分自身や自分の子孫の下へは移動できません。',
  ) {
    super(message);
    this.name = 'FolderCycleError';
  }
}

/** 実効の公開範囲が緩む、または閲覧に要るパスコードが変わる移動に、確認が無い場合のエラー。 */
export class FolderConfirmRequiredError extends Error {
  /** 公開範囲が緩むか、閲覧に要るパスコードが変わるフォルダの数。 */
  readonly loosenedCount: number;

  constructor(loosenedCount: number) {
    super(
      `この移動で、${loosenedCount} 件のフォルダの公開範囲が緩むか、閲覧に要るパスコードが変わります。確認したうえで、やり直してください。`,
    );
    this.name = 'FolderConfirmRequiredError';
    this.loosenedCount = loosenedCount;
  }
}

/** 保護の公開範囲に、パスコードが無い場合のエラー。 */
export class FolderPasscodeRequiredError extends Error {
  constructor(
    message = '公開範囲を保護にするには、パスコードを指定してください。',
  ) {
    super(message);
    this.name = 'FolderPasscodeRequiredError';
  }
}

/** フォルダが見つからない場合のエラー (更新や削除の間に、別の要求が削除した場合など)。 */
export class FolderNotFoundError extends Error {
  constructor(message = 'フォルダが見つかりません。') {
    super(message);
    this.name = 'FolderNotFoundError';
  }
}

/** 読み取った後に、別の要求がフォルダ (または親のフォルダ) を変更していた場合のエラー。 */
export class FolderStaleError extends Error {
  constructor(
    message = 'フォルダが別の操作で変更されました。最新の状態を読み込んでから、やり直してください。',
  ) {
    super(message);
    this.name = 'FolderStaleError';
  }
}
