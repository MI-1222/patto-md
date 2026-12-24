/**
 * パスコードで保護された文書とフォルダの、解除のフォームの部品。
 *
 * @module
 */

import { useState, type FC } from 'react';
import { EyeIcon, EyeSlashIcon } from '../svg/ActionIcons';
import { SpinnerSvg } from '../svg/FileIcons';

/** `PasscodeField` の `props`。 */
export interface PasscodeFieldProps {
  /** 入力欄の `id`。 */
  id: string;
  /** 入力中のパスコード。 */
  value: string;
  /** 入力を書き換えたときに呼ぶ。 */
  onChange: (value: string) => void;
  /** 照合中など、入力を受け付けないか。 */
  disabled: boolean;
  /** 入力欄の `autocomplete` 属性。 */
  autoComplete?: string;
  /** 表示の切り替えボタンを、Tab キーの移動先から外すか。 */
  skipToggleInTabOrder?: boolean;
}

/** 表示を切り替えられる、パスコードの入力欄。開いたときにフォーカスを受ける。 */
export const PasscodeField: FC<PasscodeFieldProps> = ({
  id,
  value,
  onChange,
  disabled,
  autoComplete,
  skipToggleInTabOrder = false,
}) => {
  const [isVisible, setIsVisible] = useState(false);

  return (
    <div>
      <label
        htmlFor={id}
        className="block text-xs font-medium text-neutral-300"
      >
        パスコード
      </label>
      <div className="relative mt-1.5 flex items-center">
        <input
          id={id}
          type={isVisible ? 'text' : 'password'}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder="パスコードを入力"
          disabled={disabled}
          autoFocus
          autoComplete={autoComplete}
          className="w-full rounded-xl border border-neutral-700 bg-neutral-950 px-3.5 py-2.5 pr-10 text-sm text-neutral-100 placeholder:text-fg-subtle focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
        />
        <button
          type="button"
          onClick={() => setIsVisible(!isVisible)}
          aria-label={isVisible ? 'パスコードを隠す' : 'パスコードを表示'}
          className="absolute right-3 text-neutral-400 hover:text-neutral-200"
          tabIndex={skipToggleInTabOrder ? -1 : undefined}
        >
          {isVisible ? (
            <EyeSlashIcon className="size-4" />
          ) : (
            <EyeIcon className="size-4" />
          )}
        </button>
      </div>
    </div>
  );
};

/** `PasscodeSubmitButton` の `props`。 */
export interface PasscodeSubmitButtonProps {
  /** 照合中か。 */
  isVerifying: boolean;
  /** 入力中のパスコード。空白だけの間は押せない。 */
  passcode: string;
}

/** パスコードを送って解除するボタン。 */
export const PasscodeSubmitButton: FC<PasscodeSubmitButtonProps> = ({
  isVerifying,
  passcode,
}) => (
  <button
    type="submit"
    disabled={passcode.trim().length === 0 || isVerifying}
    className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-white shadow-md transition-[color,background-color,scale] hover:bg-primary-hover enabled:active:scale-98 disabled:cursor-not-allowed disabled:bg-neutral-800 disabled:text-fg-subtle"
  >
    {isVerifying ? (
      <>
        <SpinnerSvg className="size-4" />
        <span>照合中...</span>
      </>
    ) : (
      <span>解除して閲覧する</span>
    )}
  </button>
);
