/**
 * 狭い画面だけで開閉する表示領域。
 *
 * @module
 */

import { useId, useRef, useState, type FC, type ReactNode } from 'react';
import { ChevronRightIcon } from '../svg/ActionIcons';

/** `NarrowDisclosure` の `props`。 */
export interface NarrowDisclosureProps {
  /** 開閉のボタンの先頭に置くアイコン。 */
  icon: ReactNode;
  /** 開閉のボタンの表示。閉じていても中身の状態が分かる文言にする。 */
  label: string;
  /** 閉じていても知らせる問題。開閉のボタンに添える。 */
  alert?: string;
  /** 開いているときだけ、中身の枠に付けるクラス。 */
  openClassName?: string;
  /**
   * 中身。引数の関数を呼ぶと、狭い画面で開いていれば閉じ、隠れる操作部から開閉のボタンへフォーカスを移す。
   */
  children: (close: () => void) => ReactNode;
}

/**
 * 900px 未満では閉じておき、ボタンで開く。900px 以上ではボタンを出さず、中身を常に表示する。
 *
 * 切り替えは CSS で行い、画面幅を判定しない。
 *
 * @param props - ボタンの表示と中身。
 */
export const NarrowDisclosure: FC<NarrowDisclosureProps> = ({
  icon,
  label,
  alert,
  openClassName = '',
  children,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const panelId = useId();
  const openerRef = useRef<HTMLButtonElement>(null);

  const close = () => {
    if (!isOpen) return;
    setIsOpen(false);
    openerRef.current?.focus();
  };

  return (
    <>
      <button
        ref={openerRef}
        type="button"
        onClick={() => setIsOpen((current) => !current)}
        aria-expanded={isOpen}
        aria-controls={panelId}
        className="flex w-full items-center gap-2 rounded-control border border-line bg-surface px-3 py-2 text-left text-xs text-fg max-sm:min-h-11 min-[900px]:hidden pointer-coarse:min-h-11"
      >
        {icon}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {alert && <span className="shrink-0 text-danger">{alert}</span>}
        <ChevronRightIcon
          className={`size-3 shrink-0 transition-transform ${isOpen ? 'rotate-90' : ''}`}
        />
      </button>
      <div
        id={panelId}
        className={`min-[900px]:mt-0 min-[900px]:block min-[900px]:max-h-none ${
          isOpen ? `mt-2 ${openClassName}` : 'hidden'
        }`}
      >
        {children(close)}
      </div>
    </>
  );
};
