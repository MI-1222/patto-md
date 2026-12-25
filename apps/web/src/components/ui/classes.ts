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

/** 共通のボタンの種類。 */
export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'text';

/**
 * 共通のボタンの、種類によらないクラス。
 *
 * ホバーの指定は、押せないボタンに効かないよう `not-disabled:` を付ける。
 * `enabled:` は `<a>` に当たらないため使わない。
 * 640px 未満とタッチ端末では、押せる範囲を 44px 以上にする。
 * 文字は折り返さず、縮めない。ラベルは短くし、ボタンを横に並べる親の要素は `flex-wrap` にする。
 * 狭い画面で文言を隠して 1 行に収める場合は除く。
 */
const BUTTON_BASE_CLASS =
  'inline-flex shrink-0 items-center justify-center gap-2 rounded-control border py-2 text-sm font-semibold whitespace-nowrap outline-focus transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 max-sm:min-h-11 max-sm:min-w-11 pointer-coarse:min-h-11 pointer-coarse:min-w-11 disabled:cursor-not-allowed disabled:text-fg-subtle';

/** 共通のボタンの、種類ごとのクラス。 */
const BUTTON_VARIANT_CLASS: Record<ButtonVariant, string> = {
  primary:
    'border-transparent bg-primary px-4 text-white not-disabled:hover:bg-primary-hover disabled:bg-surface-strong',
  secondary:
    'border-line-strong bg-surface px-4 text-fg not-disabled:hover:bg-surface-strong disabled:bg-surface-strong',
  danger:
    'border-transparent bg-danger-solid px-4 text-white not-disabled:hover:bg-danger-solid-hover disabled:bg-surface-strong',
  text: 'border-transparent px-2 text-fg not-disabled:hover:bg-surface-strong',
};

/**
 * 共通のボタンのクラスを返す。
 *
 * ボタンの見た目のリンクには、この戻り値を直接指定する。
 * 文字は折り返さず縮めないため、ラベルは短くし、横に並べる親の要素は `flex-wrap` にする。
 *
 * @param variant - ボタンの種類。
 * @param className - 配置と、押下の縮小のような動きのために足すクラス。色の上書きには使わない。
 *   余白は、狭い画面で文言を隠してアイコンだけにする場合にだけ変える。
 *   `hidden` は `inline-flex` に負けるため、隠す場合は `max-sm:hidden` のように条件を付ける。
 * @returns クラス名。
 */
export function buttonClass(
  variant: ButtonVariant,
  className?: string,
): string {
  return [BUTTON_BASE_CLASS, BUTTON_VARIANT_CLASS[variant], className]
    .filter(Boolean)
    .join(' ');
}

/**
 * 共通の 1 行の入力欄のクラス。
 *
 * 640px 未満とタッチ端末では、押せる範囲を 44px 以上にする。
 */
export const TEXT_INPUT_CLASS =
  'w-full rounded-control border border-line-strong bg-surface px-3 py-2 text-sm text-fg outline-focus placeholder:text-fg-subtle focus-visible:outline-2 focus-visible:outline-offset-2 aria-invalid:border-danger max-sm:min-h-11 pointer-coarse:min-h-11 disabled:cursor-not-allowed disabled:bg-surface-strong disabled:text-fg-subtle';
