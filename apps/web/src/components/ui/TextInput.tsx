/**
 * 共通の 1 行の入力欄。
 *
 * @module
 */

import type { ComponentProps } from 'react';
import { TEXT_INPUT_CLASS } from './classes';

/**
 * 共通の見た目の入力欄。
 *
 * ラベルと説明、誤りの文は呼び出し側で置く。誤りがある場合は `aria-invalid` を指定すると、枠の色が変わる。
 * 幅は親の要素に合わせる。`className` は外側の余白などの配置だけに使う。
 */
export function TextInput({ className, ...props }: ComponentProps<'input'>) {
  return (
    <input
      className={
        className ? `${TEXT_INPUT_CLASS} ${className}` : TEXT_INPUT_CLASS
      }
      {...props}
    />
  );
}
