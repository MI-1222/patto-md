/**
 * 閲覧ページの本文の目次。
 *
 * @module
 */
import { useEffect, useState } from 'react';
import {
  isOutlineOpen,
  saveOutlineOpen,
} from '../../lib/storage/outlinePreference';
import { OUTLINE_SIDE_NAV_ID } from '../../lib/ui/elementIds';
import { OutlineList } from './OutlineList';
import { useDocumentOutline } from './useDocumentOutline';

/**
 * 幅 1280px 以上で、本文の右に目次を出し、スクロールに追従させる。閉じた状態はブラウザに保存する。
 *
 * 本文より広い表やコード (52rem) と重ならない幅が必要なため、境目を `xl` (80rem) にしている。
 * ブラウザの文字の大きさを変えても重ならないように、位置と幅は `rem` で指定する。
 * 親の要素は、`relative` で画面の中央にそろえて置く。
 */
export function DocumentOutline() {
  const items = useDocumentOutline();
  const [isOpen, setIsOpen] = useState(true);

  // サーバーの描画と食い違わないように、保存した状態は描画の後に読む。
  useEffect(() => setIsOpen(isOutlineOpen()), []);

  if (items.length === 0) return null;

  return (
    <aside className="absolute top-6 bottom-0 left-[calc(50%+27rem)] hidden w-[min(15rem,calc(50vw-28.5rem))] xl:block print:hidden">
      <div className="sticky top-28 flex max-h-[calc(100dvh-8rem)] flex-col items-start">
        <button
          type="button"
          aria-expanded={isOpen}
          aria-controls={OUTLINE_SIDE_NAV_ID}
          onClick={() => {
            setIsOpen(!isOpen);
            saveOutlineOpen(!isOpen);
          }}
          className="rounded-control px-2 py-1 text-xs font-semibold text-fg-muted outline-focus hover:bg-surface-strong hover:text-heading focus-visible:outline-2 pointer-coarse:min-h-11"
        >
          {isOpen ? '目次を閉じる' : '目次を開く'}
        </button>
        <nav
          id={OUTLINE_SIDE_NAV_ID}
          aria-label="目次"
          hidden={!isOpen}
          className="mt-1 w-full overflow-y-auto border-l border-line-strong"
        >
          <OutlineList items={items} />
        </nav>
      </div>
    </aside>
  );
}
