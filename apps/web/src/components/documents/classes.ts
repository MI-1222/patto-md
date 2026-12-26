/**
 * 文書一覧の、小さいボタンのクラス。
 *
 * @module
 */

/** 小さいボタンの色。 */
export type CompactButtonTone =
  'default' | 'muted' | 'danger' | 'accent' | 'warning';

/** 小さいボタンの、色によらないクラス。640px 未満とタッチ端末では、押せる範囲を 44px 以上にする。 */
const COMPACT_BUTTON_BASE_CLASS =
  'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-control border px-2.5 py-1.5 text-xs whitespace-nowrap outline-focus transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 max-sm:min-h-11 max-sm:min-w-11 pointer-coarse:min-h-11 pointer-coarse:min-w-11';

/** 小さいボタンの、色ごとのクラス。 */
const COMPACT_BUTTON_TONE_CLASS: Record<CompactButtonTone, string> = {
  default:
    'border-line-strong bg-surface text-fg not-disabled:hover:bg-surface-strong disabled:cursor-not-allowed disabled:text-fg-subtle',
  muted:
    'border-line-strong bg-surface text-fg-muted not-disabled:hover:text-fg disabled:cursor-wait',
  danger:
    'border-line-strong bg-surface text-danger not-disabled:hover:border-danger/40 not-disabled:hover:bg-danger/10 disabled:cursor-not-allowed disabled:text-fg-subtle',
  accent: 'border-accent/40 bg-accent/10 text-accent disabled:cursor-wait',
  warning: 'border-warning/40 bg-warning/10 text-warning disabled:cursor-wait',
};

/**
 * 一覧の密度に合わせた、小さいボタンのクラスを返す。
 *
 * 絞り込みの切り替えでは、選んでいない間を `muted`、選んでいる間を `accent` か `warning` にする。
 *
 * @param tone - 色。
 * @returns クラス名。
 */
export function compactButtonClass(tone: CompactButtonTone): string {
  return `${COMPACT_BUTTON_BASE_CLASS} ${COMPACT_BUTTON_TONE_CLASS[tone]}`;
}
