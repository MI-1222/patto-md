import { useMediaQuery } from '../ui/useMediaQuery';

/** 狭い画面とみなす幅の上限 (ピクセル)。Tailwind の `md` (768px) の手前までを、タブで切り替える配置にする。 */
const NARROW_MAX_WIDTH_PX = 767;

/** 狭い画面の条件。 */
const NARROW_QUERY = `(max-width: ${NARROW_MAX_WIDTH_PX}px)`;

/** 閲覧のみの端末の条件。狭い画面で、かつ主な入力が指である (スマートフォン)。幅だけでは判断しない。 */
const VIEW_ONLY_QUERY = `${NARROW_QUERY} and (pointer: coarse)`;

/**
 * 画面の幅が狭く、タブで切り替える配置か (パソコンで幅を狭めた場合も含む) を返す。
 * 編集の可否は決めない。
 *
 * @returns 狭い配置なら `true`。
 */
export function useNarrowLayout(): boolean {
  return useMediaQuery(NARROW_QUERY);
}

/**
 * この端末が、同時編集では閲覧のみか (スマートフォンか) を返す。
 *
 * 幅が狭いだけでは閲覧のみにしない。パソコンで幅を狭めた場合は、編集できる。
 *
 * @returns 閲覧のみの端末なら `true`。
 */
export function useViewOnlyDevice(): boolean {
  return useMediaQuery(VIEW_ONLY_QUERY);
}
