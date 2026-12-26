import React, { useId, useRef, useState } from 'react';
import { useTransientValue } from '../../lib/ui/useTransientValue';
import { CheckIcon, CopyIcon } from '../svg/ActionIcons';
import { Button } from '../ui/Button';
import { TextInput } from '../ui/TextInput';

/** `CopyField` の `props` 定義。 */
export interface CopyFieldProps {
  /** 欄の名前。コピーのボタンの読み上げにも使う。 */
  label: string;
  /** 表示してコピーする値。 */
  value: string;
  /** 入力欄の `id`。省略すると自動で付ける。 */
  id?: string;
}

/**
 * 欄の値を全選択し、先頭側を表示する。値の接頭辞で種類を見分けられるようにするためである。
 *
 * @param input - 対象の入力欄。
 */
function selectFromStart(input: HTMLInputElement): void {
  input.select();
  input.scrollLeft = 0;
}

/**
 * 値を読み取り専用の欄に出し、ボタンでコピーできるようにする。
 *
 * クリップボードへ書けない場合は欄の値を選択し、手動でのコピーを案内する。
 */
export const CopyField: React.FC<CopyFieldProps> = ({ label, value, id }) => {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const inputRef = useRef<HTMLInputElement>(null);
  const { value: copied, show, clear } = useTransientValue<true>(3000);
  const [hasFailed, setHasFailed] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      show(true);
      setHasFailed(false);
    } catch {
      clear();
      // 選択したままコピーのキー操作ができるように、欄へフォーカスを移す。
      inputRef.current?.focus();
      if (inputRef.current) selectFromStart(inputRef.current);
      setHasFailed(true);
    }
  };

  return (
    <div className="space-y-1">
      <label htmlFor={inputId} className="block text-xs font-semibold text-fg">
        {label}
      </label>
      <div className="flex gap-2">
        <TextInput
          ref={inputRef}
          id={inputId}
          type="text"
          readOnly
          autoComplete="off"
          spellCheck={false}
          value={value}
          onFocus={(event) => selectFromStart(event.target)}
          className="min-w-0 flex-1 font-mono"
        />
        <Button variant="secondary" onClick={handleCopy}>
          {copied ? (
            <CheckIcon className="size-4" />
          ) : (
            <CopyIcon className="size-4" />
          )}
          <span>{copied ? 'コピー完了' : 'コピー'}</span>
          <span className="sr-only">({label})</span>
        </Button>
      </div>
      <span role="status" className="sr-only">
        {copied ? `${label}をコピーしました。` : ''}
      </span>
      {hasFailed && (
        <p role="alert" className="text-xs text-warning">
          コピーに失敗しました。選択された文字列を手動でコピーしてください。
        </p>
      )}
    </div>
  );
};
