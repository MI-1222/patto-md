/**
 * 共通のボタン。
 *
 * @module
 */

import type { ComponentProps } from 'react';
import { buttonClass, type ButtonVariant } from './classes';

export type { ButtonVariant };

/** {@link Button} の引数。 */
export type ButtonProps = ComponentProps<'button'> & {
  /**
   * 見た目の種類。
   *
   * `primary` は画面の主な操作 (1 画面に 1 つ)、`secondary` はそれ以外の操作、
   * `danger` は戻せない操作、`text` は枠の無い控えめな操作。
   */
  variant: ButtonVariant;
};

/**
 * 共通の見た目のボタン。
 *
 * `type` の既定は `button` で、フォームの送信に使う場合は `submit` を指定する。
 * `className` は幅や外側の余白などの配置と、押下の縮小のような動きの指定だけに使う。
 * 文字は折り返さず縮めないため、ラベルは短くし、横に並べる親の要素は `flex-wrap` にする。
 */
export function Button({
  variant,
  type = 'button',
  className,
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={buttonClass(variant, className)}
      {...props}
    />
  );
}
