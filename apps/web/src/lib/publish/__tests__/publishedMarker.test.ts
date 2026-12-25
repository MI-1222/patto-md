// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { consumePublishedMarker, markPublished } from '../publishedMarker';

describe('公開直後の印 (`publishedMarker`)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    window.sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('記録した文書で、1 回だけ真を返す。', () => {
    markPublished('doc-1');

    expect(consumePublishedMarker('doc-1')).toBe(true);
    expect(consumePublishedMarker('doc-1')).toBe(false);
  });

  it('別の文書では偽を返し、印は残す。', () => {
    markPublished('doc-1');

    expect(consumePublishedMarker('doc-2')).toBe(false);
    expect(consumePublishedMarker('doc-1')).toBe(true);
  });

  it('保存と読み取りに失敗しても、例外を投げない。', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fail = () => {
      throw new Error('利用できません。');
    };
    vi.stubGlobal('window', {
      sessionStorage: { getItem: fail, setItem: fail, removeItem: fail },
    });

    expect(() => markPublished('doc-1')).not.toThrow();
    expect(consumePublishedMarker('doc-1')).toBe(false);
  });
});
