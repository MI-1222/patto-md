import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  Fragment,
  type FC,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';

/** メニューの 1 項目の定義。 */
export interface RowActionMenuItem {
  /** 項目を区別するキー。 */
  key: string;
  /** 項目の表示名。 */
  label: string;
  /** 項目の補足の説明。`title` に出す。 */
  description?: string;
  /** 項目の先頭に置くアイコン。 */
  icon: ReactNode;
  /** 項目を選んだときのコールバック。メニューを閉じた後に呼ぶ。 */
  onSelect: () => void;
  /** 取り返しのつかない操作か。真のとき、配色を変え、手前に区切り線を引く。 */
  isDestructive?: boolean;
}

/** `RowActionMenu` の `props` 定義。 */
export interface RowActionMenuProps {
  /** 開閉のボタンの `aria-label`。 */
  label: string;
  /** 開閉のボタンの `title`。 */
  title?: string;
  /** 開閉のボタンの中身。アイコンを渡す。 */
  trigger: ReactNode;
  /** メニューの項目。空の場合は何も描画しない。 */
  items: readonly RowActionMenuItem[];
}

/** 開閉のボタンのクラス。 */
const TRIGGER_CLASS =
  'flex size-7 items-center justify-center rounded-lg border border-neutral-800 bg-neutral-950/70 text-neutral-300 transition-colors hover:border-neutral-700 hover:bg-neutral-800 hover:text-neutral-100 aria-expanded:border-neutral-700 aria-expanded:bg-neutral-800';

/** 項目のクラス。 */
const ITEM_CLASS =
  'flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors focus:outline-none';

/**
 * 行ごとの操作をまとめる「⋯」のメニュー。
 *
 * 開閉のボタンは `aria-haspopup`、`aria-expanded`、`aria-controls` を持つ。
 * 開くと最初の項目へフォーカスを移し、矢印キー (上下、Home、End) で項目を移動する。
 * Esc キー、項目の選択、メニューの外の押下で閉じる。Esc キーと項目の選択では、開閉のボタンへフォーカスを戻す。
 * Tab キーでは、開閉のボタンへフォーカスを戻してから閉じ、通常のフォーカス移動に任せる。
 *
 * 呼び出し側の行が `relative` であれば、行の全面のリンクより前に出るよう、開いている間は `z-30` を持つ。
 */
export const RowActionMenu: FC<RowActionMenuProps> = ({
  label,
  title,
  trigger,
  items,
}) => {
  const [isOpen, setIsOpen] = useState<boolean>(false);
  const menuId = useId();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  /** メニューの中の、項目のボタンを順に返す。 */
  const getItemElements = useCallback(
    (): HTMLButtonElement[] =>
      Array.from(
        wrapperRef.current?.querySelectorAll<HTMLButtonElement>(
          '[role="menuitem"]',
        ) ?? [],
      ),
    [],
  );

  /** 開いたら最初の項目へフォーカスを移す。 */
  useEffect(() => {
    if (isOpen) {
      getItemElements()[0]?.focus();
    }
  }, [isOpen, getItemElements]);

  /** 開いている間、メニューの外の押下で閉じる。 */
  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [isOpen]);

  /** 開閉のボタンへフォーカスを戻して、メニューを閉じる。 */
  const closeAndRestoreFocus = useCallback(() => {
    triggerRef.current?.focus();
    setIsOpen(false);
  }, []);

  /**
   * メニューの中のキー操作を扱う。
   *
   * @param event - キーボードイベント。
   */
  const handleMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) return;
    const elements = getItemElements();
    const currentIndex = elements.indexOf(
      document.activeElement as HTMLButtonElement,
    );
    switch (event.key) {
      case 'Escape':
        event.preventDefault();
        event.stopPropagation();
        closeAndRestoreFocus();
        break;
      case 'Tab':
        triggerRef.current?.focus();
        setIsOpen(false);
        break;
      case 'ArrowDown':
        event.preventDefault();
        elements[(currentIndex + 1) % elements.length]?.focus();
        break;
      case 'ArrowUp':
        event.preventDefault();
        elements[
          (currentIndex - 1 + elements.length) % elements.length
        ]?.focus();
        break;
      case 'Home':
        event.preventDefault();
        elements[0]?.focus();
        break;
      case 'End':
        event.preventDefault();
        elements[elements.length - 1]?.focus();
        break;
    }
  };

  /**
   * 開閉のボタンで下矢印キーを押したときに、メニューを開く。
   *
   * @param event - キーボードイベント。
   */
  const handleTriggerKeyDown = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
  ) => {
    if (event.key === 'ArrowDown' && !isOpen) {
      event.preventDefault();
      setIsOpen(true);
    }
  };

  if (items.length === 0) return null;

  return (
    <div ref={wrapperRef} className={`relative ${isOpen ? 'z-30' : 'z-10'}`}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setIsOpen((previous) => !previous)}
        onKeyDown={handleTriggerKeyDown}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-controls={isOpen ? menuId : undefined}
        aria-label={label}
        title={title ?? label}
        className={TRIGGER_CLASS}
      >
        {trigger}
      </button>

      {isOpen && (
        <div
          id={menuId}
          role="menu"
          aria-label={label}
          onKeyDown={handleMenuKeyDown}
          className="absolute top-full right-0 z-30 mt-1 w-56 animate-fade-in rounded-lg border border-neutral-800 bg-neutral-900 p-1 shadow-xl"
        >
          {items.map((item, index) => (
            <Fragment key={item.key}>
              {item.isDestructive && index > 0 && (
                <div
                  role="separator"
                  className="my-1 border-t border-neutral-800"
                />
              )}
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                title={item.description}
                onClick={() => {
                  closeAndRestoreFocus();
                  item.onSelect();
                }}
                className={`${ITEM_CLASS} ${
                  item.isDestructive
                    ? 'text-red-300 hover:bg-red-500/10 focus:bg-red-500/10'
                    : 'text-neutral-200 hover:bg-neutral-800 focus:bg-neutral-800'
                }`}
              >
                {item.icon}
                {item.label}
              </button>
            </Fragment>
          ))}
        </div>
      )}
    </div>
  );
};
