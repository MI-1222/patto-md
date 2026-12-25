/**
 * 目次の項目の一覧。横の目次と、狭い画面の目次のメニューで共有する。
 *
 * @module
 */
import { focusHeading, type OutlineItem } from '../../lib/viewer/outline';

/** 見出しの段階の差ごとの字下げ。 */
const DEPTH_CLASSES = ['pl-3', 'pl-6', 'pl-9'];

/** `OutlineList` の `props`。 */
export interface OutlineListProps {
  /** 目次の項目。 */
  items: OutlineItem[];
  /** 項目を選んだときに呼ぶ。 */
  onSelect?: () => void;
}

/** 目次の項目をリンクで並べる。選ぶと、見出しへ移動してフォーカスを移す。 */
export function OutlineList({ items, onSelect }: OutlineListProps) {
  // 最も浅い見出しを左端にそろえる。
  const baseLevel = Math.min(...items.map((item) => item.level));
  return (
    <ul className="text-[13px] leading-snug">
      {items.map((item) => (
        <li key={item.id}>
          <a
            href={`#${item.id}`}
            onClick={() => {
              onSelect?.();
              focusHeading(item.id);
            }}
            className={`flex items-center rounded-sm py-1.5 pr-2 wrap-anywhere text-fg outline-focus hover:bg-surface-strong hover:text-heading focus-visible:outline-2 focus-visible:-outline-offset-2 max-sm:min-h-11 pointer-coarse:min-h-11 ${DEPTH_CLASSES[item.level - baseLevel]}`}
          >
            {item.text}
          </a>
        </li>
      ))}
    </ul>
  );
}
