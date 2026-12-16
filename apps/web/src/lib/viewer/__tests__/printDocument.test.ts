import { describe, expect, it, vi } from 'vitest';
import { printDocumentAsPdf, type PrintHost } from '../printDocument';

/** テスト用の印刷の環境を作る。`afterprint` のリスナーは、呼び出し側で発火させる。 */
function createHost(initialTitle: string) {
  const listeners: Array<() => void> = [];
  const titleDuringPrint: string[] = [];
  const host: PrintHost = {
    document: { title: initialTitle },
    print: vi.fn(() => {
      titleDuringPrint.push(host.document.title);
    }),
    addEventListener: vi.fn((_type: 'afterprint', listener: () => void) => {
      listeners.push(listener);
    }),
    removeEventListener: vi.fn(),
  };
  return {
    host,
    titleDuringPrint,
    fireAfterPrint: () => listeners.forEach((listener) => listener()),
  };
}

describe('PDF 保存のための印刷 (`printDocumentAsPdf`)', () => {
  it('印刷の間は、ページの題名を文書の題名にする。', () => {
    const { host, titleDuringPrint } = createHost('サイト名');

    printDocumentAsPdf(host, '設計メモ');

    expect(titleDuringPrint).toEqual(['設計メモ']);
  });

  it('印刷の後に、元のページの題名へ戻す。', () => {
    const { host, fireAfterPrint } = createHost('サイト名');

    printDocumentAsPdf(host, '設計メモ');
    expect(host.document.title).toBe('設計メモ');
    fireAfterPrint();

    expect(host.document.title).toBe('サイト名');
    // 登録したものと同じ関数を外す。
    expect(host.removeEventListener).toHaveBeenCalledTimes(1);
    const added = vi.mocked(host.addEventListener).mock.calls[0];
    expect(host.removeEventListener).toHaveBeenCalledWith(added[0], added[1]);
  });

  it('題名が空白だけなら、ページの題名を変えずに印刷する。', () => {
    const { host, titleDuringPrint } = createHost('サイト名');

    printDocumentAsPdf(host, '   ');

    expect(titleDuringPrint).toEqual(['サイト名']);
  });

  it('印刷が例外で失敗したら、題名を戻して例外をそのまま投げる。', () => {
    const { host } = createHost('サイト名');
    host.print = vi.fn(() => {
      throw new Error('印刷に失敗。');
    });

    expect(() => printDocumentAsPdf(host, '設計メモ')).toThrow('印刷に失敗。');
    expect(host.document.title).toBe('サイト名');
  });

  it('`afterprint` が複数回届いても、題名を戻すのは 1 回だけである。', () => {
    const { host, fireAfterPrint } = createHost('サイト名');

    printDocumentAsPdf(host, '設計メモ');
    fireAfterPrint();
    host.document.title = '別の題名';
    fireAfterPrint();

    expect(host.document.title).toBe('別の題名');
  });

  it('ブラウザが題名の連続する空白をまとめて返しても、元の題名へ戻す。', () => {
    const { host, fireAfterPrint } = createHost('サイト名');
    let title = 'サイト名';
    Object.defineProperty(host.document, 'title', {
      get: () => title.replace(/ {2,}/g, ' '),
      set: (value: string) => {
        title = value;
      },
    });

    printDocumentAsPdf(host, 'A  B');
    fireAfterPrint();

    expect(host.document.title).toBe('サイト名');
  });
});
