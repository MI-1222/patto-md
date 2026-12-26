// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { consumeFolderNotice, markFolderNotice } from '../folderNotice';

describe('フォルダの操作の完了の印 (`folderNotice`)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    window.sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('記録したフォルダで、1 回だけ操作を返す。', () => {
    markFolderNotice('saved', 'notes');

    expect(consumeFolderNotice('notes')).toBe('saved');
    expect(consumeFolderNotice('notes')).toBeNull();
  });

  it('別のフォルダでは `null` を返し、印は残す。', () => {
    markFolderNotice('deleted', 'notes');

    expect(consumeFolderNotice('other')).toBeNull();
    expect(consumeFolderNotice('notes')).toBe('deleted');
  });

  it('保存と読み取りに失敗しても、例外を投げない。', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fail = () => {
      throw new Error('利用できません。');
    };
    vi.stubGlobal('window', {
      sessionStorage: { getItem: fail, setItem: fail, removeItem: fail },
    });

    expect(() => markFolderNotice('saved', 'notes')).not.toThrow();
    expect(consumeFolderNotice('notes')).toBeNull();
  });
});
