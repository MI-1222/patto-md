/**
 * 本文を飛ばして、後ろの欄へ移るリンク。キーボードの操作向けで、フォーカスを当てたときだけ表示する。
 *
 * @module
 */
import type { MouseEvent } from 'react';
import { DOCUMENT_AFTER_BODY_ID } from '../../lib/ui/elementIds';

/** 「本文の後へ」のリンク。移動先は、閲覧ページの本文の後ろの欄である。 */
export function SkipBodyLink() {
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    const target = document.getElementById(DOCUMENT_AFTER_BODY_ID);
    if (!target) return;
    // ハッシュを書き換えると URL の行の指定が消えるため、フォーカスの移動だけを行う。
    event.preventDefault();
    target.focus();
  };

  return (
    <a
      href={`#${DOCUMENT_AFTER_BODY_ID}`}
      onClick={handleClick}
      className="sr-only text-sm text-accent underline focus:not-sr-only focus:inline-flex focus:min-h-11 focus:items-center print:hidden"
    >
      本文の後へ
    </a>
  );
}
