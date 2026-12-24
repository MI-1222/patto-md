import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  Fragment,
  type FC,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type Ref,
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
  /** 項目を選んだときのコールバック。メニューを閉じた後に呼ぶ。リンクの項目では省く。 */
  onSelect?: () => void;
  /** 取り返しのつかない操作か。真のとき、配色を変え、手前に区切り線を引く。 */
  isDestructive?: boolean;
  /** 別の画面へ移る項目の移動先。指定すると、項目はリンクになる。 */
  href?: string;
  /** 一時的に選べない項目か。 */
  isDisabled?: boolean;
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
  /** 開閉のボタンのクラス。省略すると、一覧の行に置く小さいボタンにする。 */
  triggerClassName?: string;
  /** メニューを開閉のボタンのどちらの端にそろえるか。 */
  align?: 'start' | 'end';
  /** 開閉のボタンが処理中かどうか。`aria-busy` に出す。 */
  isBusy?: boolean;
  /** 開閉のボタンの参照。メニューから開いた画面を閉じた後に、フォーカスを戻す場合に使う。 */
  triggerRef?: Ref<HTMLButtonElement>;
}

/** 開閉のボタンのクラス。 */
const TRIGGER_CLASS =
  'flex size-7 items-center justify-center rounded-lg border border-neutral-800 bg-neutral-950/70 text-neutral-300 transition-colors hover:border-neutral-700 hover:bg-neutral-800 hover:text-neutral-100 aria-expanded:border-neutral-700 aria-expanded:bg-neutral-800';

/** 項目のクラス。640px 未満とタッチ端末では、押せる範囲を 44px 以上にする。 */
const ITEM_CLASS =
  'flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm transition-colors focus:outline-none max-sm:min-h-11 pointer-coarse:min-h-11 disabled:cursor-not-allowed disabled:text-fg-subtle';

/** メニューと画面の端の間に残す幅 (px)。 */
const VIEWPORT_MARGIN_PX = 8;

/**
 * 項目の状態に応じたクラスを返す。
 *
 * @param item - メニューの項目。
 * @returns クラス名。
 */
function itemClass(item: RowActionMenuItem): string {
  return `${ITEM_CLASS} ${
    item.isDestructive
      ? 'text-red-300 hover:bg-red-500/10 focus:bg-red-500/10'
      : 'text-neutral-200 hover:bg-neutral-800 focus:bg-neutral-800'
  }`;
}

/**
 * 操作をまとめるメニュー。一覧の行と閲覧ページの「⋯」、閲覧ページの「ダウンロード」に使う。
 *
 * 開閉のボタンは `aria-haspopup`、`aria-expanded`、`aria-controls` を持つ。
 * 開くと最初の項目へフォーカスを移し、矢印キー (上下、Home、End) で項目を移動する。
 * Esc キー、項目の選択、メニューの外の押下で閉じる。Esc キーと項目の選択では、開閉のボタンへフォーカスを戻す。
 * Tab キーでは、開閉のボタンへフォーカスを戻してから閉じ、通常のフォーカス移動に任せる。
 * 開いたメニューが画面の左右にはみ出す場合は、内側へ寄せる。
 *
 * 呼び出し側の行が `relative` であれば、行の全面のリンクより前に出るよう、開いている間は `z-30` を持つ。
 */
export const RowActionMenu: FC<RowActionMenuProps> = ({
  label,
  title,
  trigger,
  items,
  triggerClassName = TRIGGER_CLASS,
  align = 'end',
  isBusy,
  triggerRef: externalTriggerRef,
}) => {
  const [isOpen, setIsOpen] = useState<boolean>(false);
  const menuId = useId();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  /** 開閉のボタンの要素を、内部と呼び出し側の両方の参照に入れる。 */
  const setTriggerElement = useCallback(
    (element: HTMLButtonElement | null) => {
      triggerRef.current = element;
      if (typeof externalTriggerRef === 'function') {
        externalTriggerRef(element);
      } else if (externalTriggerRef) {
        externalTriggerRef.current = element;
      }
    },
    [externalTriggerRef],
  );

  /** メニューの中の、選べる項目を順に返す。 */
  const getItemElements = useCallback(
    (): HTMLElement[] =>
      Array.from(
        wrapperRef.current?.querySelectorAll<HTMLElement>(
          '[role="menuitem"]:not(:disabled)',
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

  /**
   * 描画の前に、メニューの左右の位置を決める。指定の端にそろえ、画面の左右にはみ出す場合は内側へ寄せる。
   *
   * 位置を決める前のメニューは、開閉のボタンの右端にそろえて置く。左端にそろえて置くと、
   * 右にはみ出した幅がモバイルのブラウザの表示領域を広げ、寄せた後も戻らないためである。
   */
  useLayoutEffect(() => {
    const menu = menuRef.current;
    const wrapper = wrapperRef.current;
    if (!isOpen || !menu || !wrapper) return;
    menu.style.translate = '';
    const rect = menu.getBoundingClientRect();
    const preferredLeft =
      align === 'start' ? wrapper.getBoundingClientRect().left : rect.left;
    const maxLeft =
      document.documentElement.clientWidth - VIEWPORT_MARGIN_PX - rect.width;
    // 両側にはみ出す場合は、左端を優先する。
    const left = Math.max(VIEWPORT_MARGIN_PX, Math.min(preferredLeft, maxLeft));
    if (left !== rect.left) {
      menu.style.translate = `${left - rect.left}px 0`;
    }
  }, [isOpen, items.length, align, isBusy]);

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
      document.activeElement as HTMLElement,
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
   * リンクの項目で Space キーを押したときに、ボタンの項目と同じく選択する。
   *
   * @param event - キーボードイベント。
   */
  const handleLinkKeyDown = (event: ReactKeyboardEvent<HTMLAnchorElement>) => {
    if (event.key === ' ') {
      event.preventDefault();
      event.currentTarget.click();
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
        ref={setTriggerElement}
        type="button"
        onClick={() => setIsOpen((previous) => !previous)}
        onKeyDown={handleTriggerKeyDown}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-controls={isOpen ? menuId : undefined}
        aria-label={label}
        aria-busy={isBusy}
        title={title ?? label}
        className={triggerClassName}
      >
        {trigger}
      </button>

      {isOpen && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={label}
          onKeyDown={handleMenuKeyDown}
          className="absolute top-full right-0 z-30 mt-1 w-max min-w-56 animate-fade-in rounded-lg border border-neutral-800 bg-neutral-900 p-1 shadow-xl"
        >
          {items.map((item, index) => (
            <Fragment key={item.key}>
              {item.isDestructive && index > 0 && (
                <div
                  role="separator"
                  className="my-1 border-t border-neutral-800"
                />
              )}
              {item.href !== undefined ? (
                <a
                  href={item.href}
                  role="menuitem"
                  tabIndex={-1}
                  title={item.description}
                  onClick={closeAndRestoreFocus}
                  onKeyDown={handleLinkKeyDown}
                  className={itemClass(item)}
                >
                  {item.icon}
                  {item.label}
                </a>
              ) : (
                <button
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  title={item.description}
                  disabled={item.isDisabled}
                  onClick={() => {
                    closeAndRestoreFocus();
                    item.onSelect?.();
                  }}
                  className={itemClass(item)}
                >
                  {item.icon}
                  {item.label}
                </button>
              )}
            </Fragment>
          ))}
        </div>
      )}
    </div>
  );
};
