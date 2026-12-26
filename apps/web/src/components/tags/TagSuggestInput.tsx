import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FC,
  type KeyboardEvent,
} from 'react';
import { splitTagList } from '@patto-md/shared';
import {
  applyTagSuggestion,
  findActiveTagRange,
  suggestTags,
} from '../../lib/publish/tagSuggest';
import { TOUCH_TARGET_CLASS } from '../ui/classes';

/** `TagSuggestInput` の `props` 定義。 */
export interface TagSuggestInputProps {
  /** 入力欄の `id`。ラベルの `htmlFor` と対にする。 */
  id: string;
  /** 入力欄の文字列。空白かカンマで区切ったタグの並び。 */
  value: string;
  /** 入力欄を書き換える。候補を選んだときも、このコールバックで新しい文字列を渡す。 */
  onChange: (value: string) => void;
  /** 提案の元になる候補のタグ。件数の多い順で渡す。 */
  candidates: readonly string[];
  /** 入力欄にフォーカスが入ったときに呼ぶ。候補の取得を始める契機に使う。 */
  onFocusRequest?: () => void;
  /** プレースホルダー。 */
  placeholder?: string;
  /** 入力欄を止めるか。 */
  disabled?: boolean;
  /** 入力が誤りか。`aria-invalid` に渡す。 */
  invalid?: boolean;
  /** 入力欄を説明する要素の `id`。 */
  describedBy?: string;
  /** 外枠 (入力欄と候補の一覧を包む要素) に足すクラス。幅の指定に使う。 */
  className?: string;
}

/** 入力欄のスタイル。 */
const INPUT_CLASS = `w-full rounded-control border border-line-strong bg-surface px-2.5 py-1.5 text-xs text-fg placeholder:text-fg-subtle focus:border-focus focus:ring-1 focus:ring-focus focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 ${TOUCH_TARGET_CLASS}`;

/**
 * 入力中のタグに合う候補を、入力欄の下に提案するテキスト入力。
 *
 * - 空白かカンマで区切ったタグのうち、カーソルの位置の語に合う候補を出す。前方一致、部分一致の順で、最大 8 件。
 * - 入力済みのタグは出さない。候補は件数を添えず、タグだけを並べる。
 * - 候補は、クリックか、矢印キーと Enter で選ぶ。選ぶと、入力中の語が候補に置き換わる。
 * - 日本語の変換中は候補を出さず、変換を確定した後に出す。変換中の矢印キー、Enter、Escape は変換の操作であり、
 *   候補の操作に使えないため、見えているのに選べない状態を作らない。
 * - 候補を選んでいない Enter、日本語の変換中のキー、候補が閉じているときの Escape は、入力欄の通常の動作に任せる。
 * - 候補の一覧は WAI-ARIA の combobox と listbox として公開する。
 */
export const TagSuggestInput: FC<TagSuggestInputProps> = ({
  id,
  value,
  onChange,
  candidates,
  onFocusRequest,
  placeholder,
  disabled = false,
  invalid = false,
  describedBy,
  className = '',
}) => {
  const listboxId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  /** 候補の確定の後に、カーソルを戻す位置。描画の後に反映する。 */
  const pendingCaretRef = useRef<number | null>(null);
  const [caret, setCaret] = useState(value.length);
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  /** 日本語などの変換中か。変換中は候補を出さない。 */
  const [isComposing, setIsComposing] = useState(false);

  const range = useMemo(() => findActiveTagRange(value, caret), [value, caret]);
  const suggestions = useMemo(() => {
    // 入力中の語を除いた、入力済みのタグ。
    const entered = splitTagList(
      `${value.slice(0, range.start)} ${value.slice(range.end)}`,
    );
    return suggestTags(candidates, range.query, { exclude: entered });
  }, [candidates, value, range]);
  const isListVisible =
    isOpen && !isComposing && !disabled && suggestions.length > 0;

  /** 選択の位置 (`activeIndex`) が指している候補の一覧。 */
  const [indexedSuggestions, setIndexedSuggestions] = useState(suggestions);

  // 候補が入れ替わったら、描画の途中で選択を外す。
  if (indexedSuggestions !== suggestions) {
    setIndexedSuggestions(suggestions);
    setActiveIndex(-1);
  }

  // 候補を確定した後のカーソルは、値が反映されてから戻す。
  useEffect(() => {
    if (pendingCaretRef.current === null) return;
    const position = pendingCaretRef.current;
    pendingCaretRef.current = null;
    inputRef.current?.setSelectionRange(position, position);
  }, [value]);

  /** 入力欄のカーソルの位置を読み取る。 */
  const syncCaret = (element: HTMLInputElement) => {
    setCaret(element.selectionStart ?? element.value.length);
  };

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    syncCaret(event.target);
    setIsOpen(true);
    onChange(event.target.value);
  };

  /** 候補を確定する。 */
  const select = (tag: string) => {
    const applied = applyTagSuggestion(value, range, tag);
    pendingCaretRef.current = applied.caret;
    setCaret(applied.caret);
    setIsOpen(false);
    setActiveIndex(-1);
    onChange(applied.text);
    inputRef.current?.focus();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // 日本語の変換中のキーは、変換の操作として扱う。
    // Safari は、変換を確定する Enter を `isComposing` が偽の状態で送るため、`keyCode` の 229 でも見分ける。
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape' && isListVisible) {
      // 候補を閉じるだけにして、外側のモーダルを閉じさせない。
      event.stopPropagation();
      setIsOpen(false);
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (suggestions.length === 0) return;
      event.preventDefault();
      if (!isListVisible) {
        setIsOpen(true);
        return;
      }
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActiveIndex((current) => {
        if (current === -1) {
          return step === 1 ? 0 : suggestions.length - 1;
        }
        return (current + step + suggestions.length) % suggestions.length;
      });
      return;
    }
    if (event.key === 'Enter' && isListVisible && activeIndex >= 0) {
      // フォームの送信より先に、選んだ候補を確定する。
      event.preventDefault();
      select(suggestions[activeIndex]);
    }
  };

  return (
    <div className={`relative ${className}`}>
      <input
        ref={inputRef}
        id={id}
        type="text"
        role="combobox"
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
        aria-autocomplete="list"
        aria-expanded={isListVisible}
        aria-controls={listboxId}
        aria-activedescendant={
          isListVisible && activeIndex >= 0
            ? `${listboxId}-${activeIndex}`
            : undefined
        }
        aria-invalid={invalid}
        aria-describedby={describedBy}
        onChange={handleChange}
        onCompositionStart={() => setIsComposing(true)}
        onCompositionEnd={(event) => {
          setIsComposing(false);
          syncCaret(event.currentTarget);
          setIsOpen(true);
        }}
        onFocus={(event) => {
          syncCaret(event.currentTarget);
          setIsOpen(true);
          onFocusRequest?.();
        }}
        onBlur={() => setIsOpen(false)}
        onClick={(event) => syncCaret(event.currentTarget)}
        onKeyUp={(event) => syncCaret(event.currentTarget)}
        onSelect={(event) => syncCaret(event.currentTarget)}
        onKeyDown={handleKeyDown}
        className={INPUT_CLASS}
      />
      <ul
        id={listboxId}
        role="listbox"
        aria-label="タグの候補"
        hidden={!isListVisible}
        // 項目の外 (スクロールバーなど) を押しても、入力欄のフォーカスが外れて一覧が閉じないようにする。
        onMouseDown={(event) => event.preventDefault()}
        className="absolute top-full left-0 z-20 mt-1 max-h-52 w-full overflow-y-auto rounded-surface border border-line-strong bg-surface py-1 shadow-lg"
      >
        {isListVisible &&
          suggestions.map((tag, index) => (
            <li
              key={tag}
              id={`${listboxId}-${index}`}
              role="option"
              aria-selected={index === activeIndex}
              onClick={() => select(tag)}
              className={`cursor-pointer truncate px-2.5 py-1.5 text-xs text-fg max-sm:py-3.5 pointer-coarse:py-3.5 ${
                index === activeIndex
                  ? 'bg-surface-strong'
                  : 'hover:bg-surface-strong'
              }`}
            >
              {tag}
            </li>
          ))}
      </ul>
    </div>
  );
};
