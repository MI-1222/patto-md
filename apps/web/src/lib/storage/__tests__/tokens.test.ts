import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  DOCUMENT_TOKENS_STORAGE_KEY,
  getAllDocumentTokens,
  getDocumentTokens,
  saveDocumentTokens,
  removeDocumentTokens,
  discardCapabilityTokens,
  getDocumentTokenRole,
  hasEditPermission,
  hasModifyPermission,
  clearStaleTokens,
  consumeTokenFromUrlHash,
  savePasscodeViewToken,
  saveFolderPasscodeViewToken,
  getFolderPasscodeViewToken,
  getPasscodeViewToken,
  removePasscodeViewToken,
} from '../tokens.ts';
import { getMyDocumentIds } from '../myDocuments.ts';

/** インメモリの `localStorage` モック。 */
class MemoryStorage {
  private store: Map<string, string> = new Map();

  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }

  removeItem(key: string): void {
    this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }
}

describe('クライアント側トークン管理 (`tokens`)', () => {
  let mockStorage: MemoryStorage;
  let mockCookie = '';
  /** `document.cookie` へ最後に代入された文字列 (属性を含む)。 */
  let lastCookieAssignment = '';
  const validEditToken = `pt_edt_${'a'.repeat(43)}`;
  const validModifyToken = `pt_mod_${'b'.repeat(43)}`;
  const validSlug = 'abc123def456';

  beforeEach(() => {
    mockStorage = new MemoryStorage();
    mockCookie = '';
    lastCookieAssignment = '';
    (
      globalThis as unknown as {
        document?: { cookie: string };
        window?: {
          localStorage: MemoryStorage;
          location: {
            hash: string;
            pathname: string;
            search: string;
            protocol: string;
          };
          history: {
            replaceState: (
              data: unknown,
              unused: string,
              url?: string | URL | null,
            ) => void;
          };
        };
      }
    ).document = {
      get cookie() {
        return mockCookie;
      },
      set cookie(val: string) {
        // 簡易 Cookie ストア実装
        lastCookieAssignment = val;
        const [cookiePair] = val.split(';');
        const [k, v] = cookiePair.split('=');
        if (val.includes('Max-Age=0')) {
          mockCookie = mockCookie
            .split(';')
            .filter((c) => !c.trim().startsWith(`${k}=`))
            .join(';');
        } else {
          mockCookie = `${mockCookie ? `${mockCookie}; ` : ''}${k}=${v}`;
        }
      },
    };
    (
      globalThis as unknown as {
        window?: {
          localStorage: MemoryStorage;
          location: {
            hash: string;
            pathname: string;
            search: string;
            protocol: string;
          };
          history: {
            replaceState: (
              data: unknown,
              unused: string,
              url?: string | URL | null,
            ) => void;
          };
        };
      }
    ).window = {
      localStorage: mockStorage,
      location: {
        hash: '',
        pathname: `/p/${validSlug}`,
        search: '',
        protocol: 'https:',
      },
      history: {
        replaceState: vi.fn(),
      },
    };
  });

  afterEach(() => {
    delete (globalThis as unknown as { window?: unknown }).window;
    delete (globalThis as unknown as { document?: unknown }).document;
    vi.restoreAllMocks();
  });

  it('初期状態ではトークンが未保持(`null`)であること。', () => {
    expect(getDocumentTokens(validSlug)).toBeNull();
    expect(getDocumentTokenRole(validSlug)).toBeNull();
    expect(hasEditPermission(validSlug)).toBe(false);
    expect(hasModifyPermission(validSlug)).toBe(false);
  });

  it('有効な `editToken` / `modifyToken` を正常に保存および取得できること。', () => {
    saveDocumentTokens(validSlug, {
      editToken: validEditToken,
      modifyToken: validModifyToken,
    });

    const tokens = getDocumentTokens(validSlug);
    expect(tokens).not.toBeNull();
    expect(tokens?.editToken).toBe(validEditToken);
    expect(tokens?.modifyToken).toBe(validModifyToken);
    expect(tokens?.savedAt).toBeDefined();

    expect(getDocumentTokenRole(validSlug)).toBe('edit');
    expect(hasEditPermission(validSlug)).toBe(true);
    expect(hasModifyPermission(validSlug)).toBe(true);

    expect(getMyDocumentIds()).toContain(validSlug);
  });

  it('既存レコードが存在する場合、後から渡されたトークンとマージされること。', () => {
    saveDocumentTokens(validSlug, { modifyToken: validModifyToken });
    expect(getDocumentTokenRole(validSlug)).toBe('modify');
    expect(hasEditPermission(validSlug)).toBe(false);
    expect(hasModifyPermission(validSlug)).toBe(true);

    saveDocumentTokens(validSlug, { editToken: validEditToken });
    const merged = getDocumentTokens(validSlug);
    expect(merged?.editToken).toBe(validEditToken);
    expect(merged?.modifyToken).toBe(validModifyToken);
    expect(getDocumentTokenRole(validSlug)).toBe('edit');
  });

  it('無効な `slug` や無効なトークン形式は保存されないこと。', () => {
    saveDocumentTokens('invalid_short', { editToken: validEditToken });
    expect(getDocumentTokens('invalid_short')).toBeNull();

    saveDocumentTokens(validSlug, { editToken: 'invalid_token' });
    expect(getDocumentTokens(validSlug)).toBeNull();
  });

  it('指定したドキュメントのトークンを正常に破棄できること。', () => {
    saveDocumentTokens(validSlug, { editToken: validEditToken });
    expect(getDocumentTokens(validSlug)).not.toBeNull();

    removeDocumentTokens(validSlug);
    expect(getDocumentTokens(validSlug)).toBeNull();
    expect(getDocumentTokenRole(validSlug)).toBeNull();
  });

  it('`clearStaleTokens` で指定リスト外のトークンが一括消去されること。', () => {
    const slug1 = 'slug11111111';
    const slug2 = 'slug22222222';
    saveDocumentTokens(slug1, { editToken: validEditToken });
    saveDocumentTokens(slug2, { editToken: validEditToken });

    clearStaleTokens([slug1]);

    expect(getDocumentTokens(slug1)).not.toBeNull();
    expect(getDocumentTokens(slug2)).toBeNull();
  });

  describe('保存内容の解析結果の再利用', () => {
    it('保存内容が前回と同じ文字列の間は、JSON の解析を繰り返さないことに成功。', () => {
      // 他のテストと同じ文字列にならないよう、固有の `savedAt` を使う。
      const stored = JSON.stringify({
        [validSlug]: {
          editToken: validEditToken,
          savedAt: '2026-12-02T03:04:05.678Z',
        },
      });
      mockStorage.setItem(DOCUMENT_TOKENS_STORAGE_KEY, stored);
      const parseSpy = vi.spyOn(JSON, 'parse');

      getDocumentTokens(validSlug);
      getDocumentTokens(validSlug);
      getDocumentTokenRole(validSlug);

      const parsedStoredCount = parseSpy.mock.calls.filter(
        ([text]) => text === stored,
      ).length;
      parseSpy.mockRestore();
      expect(parsedStoredCount).toBe(1);
    });

    it('取得した記録を書き換えても、次の取得の結果に影響しないことに成功。', () => {
      saveDocumentTokens(validSlug, { editToken: validEditToken });

      const first = getDocumentTokens(validSlug);
      first!.editToken = undefined;
      first!.savedAt = 'tampered';

      const second = getDocumentTokens(validSlug);
      expect(second?.editToken).toBe(validEditToken);
      expect(second?.savedAt).not.toBe('tampered');
    });

    it('保存内容が外から書き換わったときは、新しい内容を返すことに成功。', () => {
      saveDocumentTokens(validSlug, { editToken: validEditToken });
      expect(getDocumentTokens(validSlug)?.editToken).toBe(validEditToken);

      mockStorage.setItem(
        DOCUMENT_TOKENS_STORAGE_KEY,
        JSON.stringify({
          [validSlug]: {
            modifyToken: validModifyToken,
            savedAt: '2026-12-01T00:00:00.000Z',
          },
        }),
      );

      const tokens = getDocumentTokens(validSlug);
      expect(tokens?.editToken).toBeUndefined();
      expect(tokens?.modifyToken).toBe(validModifyToken);
    });

    it('すべての記録の取得結果を書き換えても、次の取得の結果に影響しないことに成功。', () => {
      saveDocumentTokens(validSlug, { editToken: validEditToken });

      const all = getAllDocumentTokens();
      delete all[validSlug];

      expect(getAllDocumentTokens()[validSlug]?.editToken).toBe(validEditToken);
      expect(getDocumentTokens(validSlug)?.editToken).toBe(validEditToken);
    });

    it('壊れた保存内容から正しい内容に変わったとき、新しい内容を返すことに成功。', () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      mockStorage.setItem(DOCUMENT_TOKENS_STORAGE_KEY, '{broken');
      expect(getDocumentTokens(validSlug)).toBeNull();

      mockStorage.setItem(
        DOCUMENT_TOKENS_STORAGE_KEY,
        JSON.stringify({
          [validSlug]: {
            editToken: validEditToken,
            savedAt: '2026-12-01T00:00:00.000Z',
          },
        }),
      );

      expect(getDocumentTokens(validSlug)?.editToken).toBe(validEditToken);
    });

    it('保存内容が消えたときは、直前の内容を返さず、同じ内容が再び書かれたときは返すことに成功。', () => {
      const content = JSON.stringify({
        [validSlug]: {
          editToken: validEditToken,
          savedAt: '2026-12-01T00:00:00.000Z',
        },
      });
      mockStorage.setItem(DOCUMENT_TOKENS_STORAGE_KEY, content);
      expect(getDocumentTokens(validSlug)?.editToken).toBe(validEditToken);

      mockStorage.removeItem(DOCUMENT_TOKENS_STORAGE_KEY);
      expect(getDocumentTokens(validSlug)).toBeNull();

      mockStorage.setItem(DOCUMENT_TOKENS_STORAGE_KEY, content);
      expect(getDocumentTokens(validSlug)?.editToken).toBe(validEditToken);
    });

    it('保存に失敗した更新と削除が、解析結果の再利用の内容を書き換えないことに成功。', () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      saveDocumentTokens(validSlug, { editToken: validEditToken });
      expect(getDocumentTokens(validSlug)?.modifyToken).toBeUndefined();
      vi.spyOn(mockStorage, 'setItem').mockImplementation(() => {
        throw new Error('容量の上限');
      });

      saveDocumentTokens(validSlug, { modifyToken: validModifyToken });
      expect(getDocumentTokens(validSlug)?.modifyToken).toBeUndefined();

      removeDocumentTokens(validSlug);
      expect(getDocumentTokens(validSlug)?.editToken).toBe(validEditToken);
    });

    it('取得に続く更新が、キャッシュの内容を壊さず、保存内容に反映されることに成功。', () => {
      saveDocumentTokens(validSlug, { editToken: validEditToken });
      getDocumentTokens(validSlug);

      saveDocumentTokens(validSlug, { modifyToken: validModifyToken });
      expect(getDocumentTokens(validSlug)?.editToken).toBe(validEditToken);
      expect(getDocumentTokens(validSlug)?.modifyToken).toBe(validModifyToken);

      removeDocumentTokens(validSlug);
      expect(getDocumentTokens(validSlug)).toBeNull();
    });
  });

  describe('保存の上限 (閲覧トークンのみの記録を対象とする整理)', () => {
    /** 連番から、形式の正しい文書の ID を作る。 */
    const makeSlug = (prefix: string, index: number): string =>
      `${prefix}${index.toString().padStart(12 - prefix.length, '0')}`;

    it('編集トークンの記録は、100件を超えても古いものから捨てられないこと。', () => {
      const initialMap: Record<string, { editToken: string; savedAt: string }> =
        {};
      for (let i = 0; i < 100; i++) {
        initialMap[makeSlug('edt', i)] = {
          editToken: validEditToken,
          savedAt: new Date(2026, 0, 1, 0, 0, i).toISOString(),
        };
      }
      mockStorage.setItem(
        DOCUMENT_TOKENS_STORAGE_KEY,
        JSON.stringify(initialMap),
      );

      saveDocumentTokens('slugnew99999', { editToken: validEditToken });

      const parsed = JSON.parse(
        mockStorage.getItem(DOCUMENT_TOKENS_STORAGE_KEY)!,
      );
      expect(Object.keys(parsed).length).toBe(101);
      expect(parsed[makeSlug('edt', 0)].editToken).toBe(validEditToken);
      expect(parsed['slugnew99999']).toBeDefined();
    });

    it('共同編集トークンだけの古い記録も、100件を超えて捨てられないこと。', () => {
      const initialMap: Record<
        string,
        { modifyToken: string; savedAt: string }
      > = {};
      for (let i = 0; i < 100; i++) {
        initialMap[makeSlug('mod', i)] = {
          modifyToken: validModifyToken,
          savedAt: new Date(2026, 0, 1, 0, 0, i).toISOString(),
        };
      }
      mockStorage.setItem(
        DOCUMENT_TOKENS_STORAGE_KEY,
        JSON.stringify(initialMap),
      );

      saveDocumentTokens('slugnew99999', { editToken: validEditToken });

      expect(getDocumentTokens(makeSlug('mod', 0))?.modifyToken).toBe(
        validModifyToken,
      );
    });

    it('他人の保護文書を100件を超えて解錠しても、先に保存した編集トークンが失われないこと。', () => {
      vi.useFakeTimers();
      try {
        vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
        saveDocumentTokens(validSlug, { editToken: validEditToken });

        for (let i = 0; i < 150; i++) {
          vi.setSystemTime(new Date(Date.UTC(2026, 0, 2, 0, 0, i)));
          savePasscodeViewToken(makeSlug('vew', i), `view-token-${i}`);
        }
      } finally {
        vi.useRealTimers();
      }

      expect(getDocumentTokens(validSlug)?.editToken).toBe(validEditToken);
      expect(hasEditPermission(validSlug)).toBe(true);
    });

    it('編集トークンを持つ文書の閲覧トークンは、閲覧トークンのみの記録の整理で消えないこと。', () => {
      vi.useFakeTimers();
      try {
        vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
        saveDocumentTokens(validSlug, { editToken: validEditToken });
        savePasscodeViewToken(validSlug, 'own-view-token');

        for (let i = 0; i < 150; i++) {
          vi.setSystemTime(new Date(Date.UTC(2026, 0, 2, 0, 0, i)));
          savePasscodeViewToken(makeSlug('vew', i), `view-token-${i}`);
        }
      } finally {
        vi.useRealTimers();
      }

      const tokens = getDocumentTokens(validSlug);
      expect(tokens?.editToken).toBe(validEditToken);
      expect(tokens?.viewToken).toBe('own-view-token');
    });

    it('閲覧トークンのみの記録の整理は、保存の順ではなく保存日時の新しい順で残すこと。', () => {
      vi.useFakeTimers();
      try {
        for (let i = 0; i < 100; i++) {
          vi.setSystemTime(new Date(Date.UTC(2026, 0, 2, 0, 0, i)));
          savePasscodeViewToken(makeSlug('vew', i), `view-token-${i}`);
        }
        // 先頭の文書を、最も新しい時刻で解錠し直す。
        vi.setSystemTime(new Date(Date.UTC(2026, 0, 2, 1, 0, 0)));
        savePasscodeViewToken(makeSlug('vew', 0), 'view-token-again');
        vi.setSystemTime(new Date(Date.UTC(2026, 0, 2, 1, 0, 1)));
        savePasscodeViewToken(makeSlug('vew', 100), 'view-token-100');
      } finally {
        vi.useRealTimers();
      }

      const parsed = JSON.parse(
        mockStorage.getItem(DOCUMENT_TOKENS_STORAGE_KEY)!,
      );
      expect(parsed[makeSlug('vew', 0)].viewToken).toBe('view-token-again');
      expect(parsed[makeSlug('vew', 1)]).toBeUndefined();
    });

    it('閲覧トークンのみの記録の上限は、編集トークンの記録の数に影響されないこと。', () => {
      const initialMap: Record<string, { editToken: string; savedAt: string }> =
        {};
      for (let i = 0; i < 100; i++) {
        initialMap[makeSlug('edt', i)] = {
          editToken: validEditToken,
          savedAt: new Date(2026, 0, 1, 0, 0, i).toISOString(),
        };
      }
      mockStorage.setItem(
        DOCUMENT_TOKENS_STORAGE_KEY,
        JSON.stringify(initialMap),
      );

      vi.useFakeTimers();
      try {
        for (let i = 0; i < 100; i++) {
          vi.setSystemTime(new Date(Date.UTC(2026, 0, 2, 0, 0, i)));
          savePasscodeViewToken(makeSlug('vew', i), `view-token-${i}`);
        }
      } finally {
        vi.useRealTimers();
      }

      const parsed = JSON.parse(
        mockStorage.getItem(DOCUMENT_TOKENS_STORAGE_KEY)!,
      );
      expect(Object.keys(parsed).length).toBe(200);
      expect(parsed[makeSlug('vew', 0)].viewToken).toBe('view-token-0');
    });

    it('閲覧トークンのみの記録は100件までとし、超えた分は古いものから捨てること。', () => {
      vi.useFakeTimers();
      try {
        for (let i = 0; i < 101; i++) {
          vi.setSystemTime(new Date(Date.UTC(2026, 0, 2, 0, 0, i)));
          savePasscodeViewToken(makeSlug('vew', i), `view-token-${i}`);
        }
      } finally {
        vi.useRealTimers();
      }

      const parsed = JSON.parse(
        mockStorage.getItem(DOCUMENT_TOKENS_STORAGE_KEY)!,
      );
      expect(Object.keys(parsed).length).toBe(100);
      expect(parsed[makeSlug('vew', 0)]).toBeUndefined();
      expect(parsed[makeSlug('vew', 100)].viewToken).toBe('view-token-100');
    });
  });

  describe('`saveFolderPasscodeViewToken` (保護のフォルダの閲覧トークン)', () => {
    it('API が確認に使う名前の Cookie へ、閲覧トークンを保存すること。', () => {
      saveFolderPasscodeViewToken('folder-root-1', 'header.payload.signature');
      expect(mockCookie).toContain(
        'patto_doc_auth_folder_folder-root-1=header.payload.signature',
      );
    });

    it('どのページの SSR にも届くよう、Path=/ と有効期間を付けて保存すること。', () => {
      saveFolderPasscodeViewToken('folder-root-1', 'header.payload.signature');
      expect(lastCookieAssignment).toContain('; Path=/;');
      expect(lastCookieAssignment).toContain('Max-Age=86400');
      expect(lastCookieAssignment).toContain('SameSite=Lax');
    });

    it('Cookie 名を壊せるフォルダの ID と、空のトークンは保存しないこと。', () => {
      saveFolderPasscodeViewToken('a=b; Path=/x', 'token');
      saveFolderPasscodeViewToken('', 'token');
      saveFolderPasscodeViewToken('folder-root-1', '');
      expect(mockCookie).toBe('');
    });

    it('保存したフォルダの閲覧トークンを、Cookie から取得できること。', () => {
      saveFolderPasscodeViewToken('folder-root-1', 'header.payload.signature');
      saveFolderPasscodeViewToken('folder-root-2', 'other.token.value');

      expect(getFolderPasscodeViewToken('folder-root-1')).toBe(
        'header.payload.signature',
      );
    });

    it('URL エンコードされた値はデコードし、デコードできない値はそのまま返すこと。', () => {
      mockCookie =
        'patto_doc_auth_folder_folder-root-1=a%2Bb%3D; patto_doc_auth_folder_folder-root-2=%E0%A4%A';

      expect(getFolderPasscodeViewToken('folder-root-1')).toBe('a+b=');
      expect(getFolderPasscodeViewToken('folder-root-2')).toBe('%E0%A4%A');
    });

    it('保存されていないフォルダと、不正なフォルダの ID では null を返すこと。', () => {
      expect(getFolderPasscodeViewToken('folder-root-1')).toBeNull();
      expect(getFolderPasscodeViewToken('a=b; Path=/x')).toBeNull();
      expect(getFolderPasscodeViewToken('')).toBeNull();
    });
  });

  describe('`discardCapabilityTokens` (無効なトークンの破棄)', () => {
    it('編集トークンと共同編集トークンの双方を破棄し、レコードが空になれば削除すること。', () => {
      saveDocumentTokens(validSlug, { editToken: validEditToken });
      saveDocumentTokens(validSlug, { modifyToken: validModifyToken });

      discardCapabilityTokens(validSlug);

      expect(getDocumentTokens(validSlug)).toBeNull();
      expect(getDocumentTokenRole(validSlug)).toBeNull();
    });

    it('パスコード照合済みの閲覧トークンは残すこと。', () => {
      saveDocumentTokens(validSlug, { editToken: validEditToken });
      savePasscodeViewToken(validSlug, 'header.payload.signature');

      discardCapabilityTokens(validSlug);

      const stored = getDocumentTokens(validSlug);
      expect(stored?.editToken).toBeUndefined();
      expect(stored?.modifyToken).toBeUndefined();
      expect(stored?.viewToken).toBe('header.payload.signature');
    });

    it('ほかの文書のトークンには影響しないこと。', () => {
      const otherSlug = 'zzz999yyy888';
      saveDocumentTokens(validSlug, { editToken: validEditToken });
      saveDocumentTokens(otherSlug, { modifyToken: validModifyToken });

      discardCapabilityTokens(validSlug);

      expect(getDocumentTokens(otherSlug)?.modifyToken).toBe(validModifyToken);
    });

    it('未保存の文書と不正なIDでは何も起きないこと。', () => {
      saveDocumentTokens(validSlug, { editToken: validEditToken });

      expect(() => discardCapabilityTokens('zzz999yyy888')).not.toThrow();
      expect(() => discardCapabilityTokens('../invalid')).not.toThrow();

      expect(getDocumentTokens(validSlug)?.editToken).toBe(validEditToken);
    });
  });

  describe('`consumeTokenFromUrlHash` (URLハッシュ自動サニタイズ)', () => {
    it('`#edit_token=...` からトークンを取り込み、URLハッシュを除去すること。', () => {
      window.location.hash = `#edit_token=${validEditToken}`;

      const result = consumeTokenFromUrlHash(validSlug);
      expect(result).not.toBeNull();
      expect(result?.editToken).toBe(validEditToken);

      expect(getDocumentTokens(validSlug)?.editToken).toBe(validEditToken);

      expect(window.history.replaceState).toHaveBeenCalledWith(
        null,
        '',
        `/p/${validSlug}`,
      );
    });

    it('`#modify_token=...` からトークンを取り込めること。', () => {
      window.location.hash = `#modify_token=${validModifyToken}`;

      const result = consumeTokenFromUrlHash(validSlug);
      expect(result?.modifyToken).toBe(validModifyToken);
      expect(getDocumentTokenRole(validSlug)).toBe('modify');
    });

    it('不正なトークン形式のハッシュは無視され、消去も行われないこと。', () => {
      window.location.hash = '#edit_token=malicious_fake_token';

      const result = consumeTokenFromUrlHash(validSlug);
      expect(result).toBeNull();
      expect(getDocumentTokens(validSlug)).toBeNull();
      expect(window.history.replaceState).not.toHaveBeenCalled();
    });

    it('ハッシュが存在しない場合は `null` を返却すること。', () => {
      window.location.hash = '';
      const result = consumeTokenFromUrlHash(validSlug);
      expect(result).toBeNull();
    });
  });

  describe('パスコード閲覧トークン (`savePasscodeViewToken` / `getPasscodeViewToken` / `removePasscodeViewToken`)', () => {
    const dummyJwt = 'header.payload.signature';

    it('閲覧トークンを保存すると `Cookie` と `localStorage` の双方に反映されること。', () => {
      savePasscodeViewToken(validSlug, dummyJwt);

      // Cookie からの取得確認。
      expect(document.cookie).toContain(`patto_doc_auth_${validSlug}=`);
      expect(getPasscodeViewToken(validSlug)).toBe(dummyJwt);

      // localStorage 側の viewToken 保持確認。
      const stored = getDocumentTokens(validSlug);
      expect(stored?.viewToken).toBe(dummyJwt);
    });

    it('`Cookie` が存在しない場合でも `localStorage` からフォールバック取得できること。', () => {
      // localStorage への直接設定。
      mockStorage.setItem(
        DOCUMENT_TOKENS_STORAGE_KEY,
        JSON.stringify({
          [validSlug]: {
            viewToken: dummyJwt,
            savedAt: new Date().toISOString(),
          },
        }),
      );

      mockCookie = '';
      expect(getPasscodeViewToken(validSlug)).toBe(dummyJwt);
    });

    it('`removePasscodeViewToken` で `Cookie` と `localStorage` からクリアされること。', () => {
      savePasscodeViewToken(validSlug, dummyJwt);
      expect(getPasscodeViewToken(validSlug)).toBe(dummyJwt);

      removePasscodeViewToken(validSlug);
      expect(getPasscodeViewToken(validSlug)).toBeNull();
    });
  });
});
