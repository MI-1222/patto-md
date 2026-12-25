/**
 * 幅の狭い画面で、本文の目次を開くボタンと一覧。
 *
 * @module
 */
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FocusEvent as ReactFocusEvent,
} from 'react';
import { APP_ELEMENT_ID_PREFIX } from '../../lib/ui/elementIds';
import { ChevronRightIcon } from '../svg/ActionIcons';
import { OutlineList } from './OutlineList';
import { useDocumentOutline } from './useDocumentOutline';

/** `OutlineMenu` の `props`。 */
export interface OutlineMenuProps {
  /** ボタンに足すクラス。置く場所の高さに合わせる。 */
  buttonClassName: string;
}

/**
 * 「目次」のボタンを出し、押すと一覧を開く。幅 1280px 以上は横の目次があるため出さない。
 *
 * 一覧は、項目を選んだとき、`Esc`、一覧の外の押下、フォーカスが外へ移ったときに閉じる。
 * 見出しが 2 つ未満の文書と、本文を隠している間は、何も出さない。
 */
export function OutlineMenu({ buttonClassName }: OutlineMenuProps) {
  const items = useDocumentOutline();
  const [isOpen, setIsOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelId = `${APP_ELEMENT_ID_PREFIX}outline-menu-${useId()}`;
  const hasItems = items.length > 0;

  // 本文を隠して一覧が消えた後は、閉じた状態に戻す。
  useEffect(() => {
    if (!hasItems) setIsOpen(false);
  }, [hasItems]);

  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    // ボタンを押してもフォーカスが移らないブラウザがあるため、`document` で受ける。
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      // ページをスクロールした後に閉じても、表示の位置を保つ。
      buttonRef.current?.focus({ preventScroll: true });
      setIsOpen(false);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  if (!hasItems) return null;

  /** フォーカスが一覧の外の要素へ移ったら閉じる。 */
  const handleBlur = (event: ReactFocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget;
    if (next && !event.currentTarget.contains(next)) setIsOpen(false);
  };

  return (
    <div
      ref={wrapperRef}
      onBlur={handleBlur}
      className="relative ml-auto flex-none xl:hidden print:hidden"
    >
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={isOpen}
        aria-controls={panelId}
        onClick={() => setIsOpen(!isOpen)}
        className={`inline-flex items-center gap-1 rounded-control border border-line bg-surface px-2.5 text-xs font-semibold text-fg outline-focus hover:bg-surface-strong hover:text-heading focus-visible:outline-2 ${buttonClassName}`}
      >
        目次
        <ChevronRightIcon
          className={`size-3.5 ${isOpen ? '-rotate-90' : 'rotate-90'}`}
        />
      </button>
      <nav
        id={panelId}
        aria-label="目次"
        hidden={!isOpen}
        className="absolute top-full right-0 z-30 mt-1.5 max-h-[60dvh] w-[min(20rem,calc(100vw-2rem))] overflow-y-auto overscroll-contain rounded-surface border border-line-strong bg-surface p-1.5"
      >
        <OutlineList items={items} onSelect={() => setIsOpen(false)} />
      </nav>
    </div>
  );
}
