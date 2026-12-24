/** 投稿先の欄を開くかを決める、投稿先の状態。 */
export interface DestinationOpenState {
  /** 投稿先のフォルダを選んでいるか。 */
  hasFolder: boolean;
  /** 指定されたフォルダの確認中か。 */
  isPending: boolean;
  /** 入力済みのタグの数。 */
  tagCount: number;
  /** フォルダの指定に失敗した理由。 */
  referenceErrorMessage?: string;
  /** タグの入力の誤り。 */
  tagErrorMessage: string | null;
  /** フォルダの指定が必要で、まだ選んでいないか。 */
  isFolderRequiredButMissing: boolean;
}

/**
 * 公開の画面の投稿先の欄を、開いて見せる理由を組み立てる。
 * 指定がある場合と直す点がある場合に、空でない文字列を返す。
 * 指定の確認中と確認後は同じ文字列にして、利用者が閉じた欄を開き直さない。
 */
export function describeDestinationOpenReason(
  state: DestinationOpenState,
): string {
  return [
    (state.hasFolder || state.isPending || state.tagCount > 0) && '指定あり',
    state.referenceErrorMessage,
    state.tagErrorMessage,
    state.isFolderRequiredButMissing && 'フォルダの指定が必要',
  ]
    .filter(Boolean)
    .join('\n');
}
