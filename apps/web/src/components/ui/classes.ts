/**
 * 複数の画面で共有する、見た目のクラス。
 *
 * Tailwind が検出できるよう、クラス名は完全な文字列で持つ。
 *
 * @module
 */

/** フォルダの作成と設定の入力欄。 */
export const FOLDER_FORM_INPUT_CLASS =
  'mt-1.5 w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm text-neutral-100 placeholder:text-fg-subtle focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none';

/** フォームの確定のボタン。 */
export const FOLDER_FORM_PRIMARY_BUTTON_CLASS =
  'rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary-hover disabled:opacity-50';

/** フォームの取り消しのボタン。 */
export const FOLDER_FORM_SECONDARY_BUTTON_CLASS =
  'rounded-lg border border-neutral-700 px-4 py-2 text-sm text-neutral-200 hover:bg-neutral-800 disabled:opacity-50';
