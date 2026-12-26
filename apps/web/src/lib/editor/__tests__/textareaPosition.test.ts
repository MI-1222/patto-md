// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import {
  findFirstConflictOffset,
  revealTextareaOffset,
} from '../textareaPosition';

describe('最初の衝突の印の位置 (`findFirstConflictOffset`)', () => {
  it('最初の開始の行の先頭を返すことに成功。', () => {
    const text = 'A\n<<<<<<< 自分の編集\nB\n=======\nC\n>>>>>>> 最新の本文\n';

    expect(findFirstConflictOffset(text)).toBe(2);
  });

  it('行の途中の記号と、印の無い本文では、`null` を返すことに成功。', () => {
    expect(findFirstConflictOffset('A <<<<<<< B\n')).toBeNull();
    expect(findFirstConflictOffset('')).toBeNull();
  });
});

describe('入力欄の位置の表示 (`revealTextareaOffset`)', () => {
  /** 1 行 20px、欄の高さ 90px の入力欄を作る。 */
  function createTextarea(value: string): HTMLTextAreaElement {
    const textarea = document.createElement('textarea');
    textarea.value = value;
    Object.defineProperty(textarea, 'clientHeight', { value: 90 });
    Object.defineProperty(textarea, 'scrollHeight', {
      get: () => Math.max(90, textarea.value.split('\n').length * 20),
    });
    return textarea;
  }

  it('欄に収まらない行は、上から 3 分の 1 に置き、値を保つことに成功。', () => {
    const value = `${'行\n'.repeat(20)}対象\n${'行\n'.repeat(20)}`;
    const textarea = createTextarea(value);

    revealTextareaOffset(textarea, 40);

    expect(textarea.value).toBe(value);
    expect(textarea.selectionStart).toBe(40);
    expect(textarea.selectionEnd).toBe(40);
    expect(textarea.scrollTop).toBe(21 * 20 - 30);
  });

  it('欄に収まる行は、先頭から表示することに成功。', () => {
    const textarea = createTextarea('A\nB\n');
    textarea.scrollTop = 50;

    revealTextareaOffset(textarea, 2);

    expect(textarea.scrollTop).toBe(0);
  });
});
