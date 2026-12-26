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
  /** 項目の補足の説明。表示名の下と `title` に出し、項目の説明 (`aria-describedby`) にする。 */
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

/**
 * 開閉のボタンのクラス。
 *
 * 640px 未満とタッチ端末では、見た目と行の高さを変えずに、押せる範囲だけを疑似要素で 44px に広げる。
 */
const TRIGGER_CLASS =
  'relative flex size-7 items-center justify-center rounded-control border border-line bg-canvas/70 text-fg-muted outline-focus transition-colors hover:border-line-strong hover:bg-surface-strong hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 aria-expanded:border-line-strong aria-expanded:bg-surface-strong max-sm:after:absolute max-sm:after:-inset-2.25 pointer-coarse:after:absolute pointer-coarse:after:-inset-2.25';

/**
 * 項目のクラス。640px 未満とタッチ端末では、押せる範囲を 44px 以上にする。
 *
 * 補足がある項目は、枠の 2 行に広げ、表示名を上の行に置く。補足は、下の行に重ねる。
 */
const ITEM_CLASS =
  'col-start-1 row-span-full row-start-1 flex w-full items-center gap-2.5 rounded-control px-2.5 py-1.5 text-left text-sm transition-colors focus:outline-none max-sm:min-h-11 pointer-coarse:min-h-11 disabled:cursor-not-allowed disabled:text-fg-subtle';

/** メニューと画面の端の間に残す幅 (px)。 */
const VIEWPORT_MARGIN_PX = 8;

/** 画面の上端に固定するヘッダーの高さ (px)。上に開くメニューを、ヘッダーに隠さないために使う。 */
const HEADER_HEIGHT_PX = 56;

/**
 * 項目の状態に応じたクラスを返す。
 *
 * @param item - メニューの項目。
 * @returns クラス名。
 */
function itemClass(item: RowActionMenuItem): string {
  return `${ITEM_CLASS} ${item.description ? 'flex-wrap content-start' : ''} ${
    item.isDestructive
      ? 'text-danger hover:bg-danger/10 focus:bg-danger/10'
      : 'text-fg hover:bg-surface-strong focus:bg-surface-strong'
  }`;
}

/**
 * 操作をまとめるメニュー。一覧の行と閲覧ページの「⋯」、閲覧ページの「ダウンロード」に使う。
 *
 * 開閉のボタンは `aria-haspopup`、`aria-expanded`、`aria-controls` を持つ。
 * 開くと最初の項目へフォーカスを移し、矢印キー (上下、Home、End) で項目を移動する。
 * Esc キー、項目の選択、メニューの外の押下で閉じる。Esc キーと項目の選択では、開閉のボタンへフォーカスを戻す。
 * Tab キーでは、開閉のボタンへフォーカスを戻してから閉じ、通常のフォーカス移動に任せる。
 * 開いたメニューが画面の左右にはみ出す場合は、内側へ寄せる。画面の下に収まらない場合は、上に開く。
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
   * 描画の前に、メニューの位置を決める。左右は指定の端にそろえ、画面にはみ出す場合は内側へ寄せる。
   * 上下は、画面の下に収まらず、上に収まる場合だけ、上に開く。どちらにも収まらなければ、スクロールで届く下に開く。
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
    const wrapperRect = wrapper.getBoundingClientRect();
    const preferredLeft = align === 'start' ? wrapperRect.left : rect.left;
    const maxLeft =
      document.documentElement.clientWidth - VIEWPORT_MARGIN_PX - rect.width;
    // 両側にはみ出す場合は、左端を優先する。
    const left = Math.max(VIEWPORT_MARGIN_PX, Math.min(preferredLeft, maxLeft));
    /** 上に開く場合の上端。ボタンとの間隔は、下に開く場合とそろえる。 */
    const topWhenAbove =
      wrapperRect.top - (rect.top - wrapperRect.bottom) - rect.height;
    const opensAbove =
      rect.bottom > window.innerHeight - VIEWPORT_MARGIN_PX &&
      topWhenAbove >= HEADER_HEIGHT_PX + VIEWPORT_MARGIN_PX;
    if (left !== rect.left || opensAbove) {
      menu.style.translate = `${left - rect.left}px ${
        opensAbove ? `${topWhenAbove - rect.top}px` : '0'
      }`;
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

  /** 項目の補足の `id`。補足が無ければ `undefined`。 */
  const descriptionId = (item: RowActionMenuItem) =>
    item.description ? `${menuId}-${item.key}` : undefined;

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
          className="absolute top-full right-0 z-30 mt-1 w-max max-w-[calc(100vw-1rem)] min-w-56 animate-fade-in rounded-surface border border-line bg-surface p-1 shadow-xl"
        >
          {items.map((item, index) => (
            <Fragment key={item.key}>
              {item.isDestructive && index > 0 && (
                <div role="separator" className="my-1 border-t border-line" />
              )}
              <div
                role="none"
                className={
                  item.description ? 'grid grid-rows-[1.75rem_auto]' : undefined
                }
              >
                {item.href !== undefined ? (
                  <a
                    href={item.href}
                    role="menuitem"
                    tabIndex={-1}
                    title={item.description}
                    aria-describedby={descriptionId(item)}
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
                    aria-describedby={descriptionId(item)}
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
                {item.description && (
                  // 読み上げで表示名と説明を分けるため、項目の外に置いて重ねる。押すと、下の項目が受け取る。
                  <span
                    id={descriptionId(item)}
                    className="pointer-events-none col-start-1 row-start-2 pr-2.5 pb-1.5 pl-9 text-xs text-fg-muted"
                  >
                    {item.description}
                  </span>
                )}
              </div>
            </Fragment>
          ))}
        </div>
      )}
    </div>
  );
};
