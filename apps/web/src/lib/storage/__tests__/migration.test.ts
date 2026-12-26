import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  collectMigrationPayload,
  decodeMigrationHash,
  encodeMigrationHash,
  hasMigrationHash,
  importMigrationPayload,
  MAX_MIGRATION_ENTRIES,
  MIGRATION_HASH_KEY,
  type MigrationPayload,
} from '../migration.ts';
import { getMyDocumentIds, MY_DOCUMENTS_STORAGE_KEY } from '../myDocuments.ts';
import {
  DOCUMENT_TOKENS_STORAGE_KEY,
  getDocumentTokens,
  savePasscodeViewToken,
  saveDocumentTokens,
} from '../tokens.ts';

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

const EDIT_TOKEN = `pt_edt_${'a'.repeat(43)}`;
const MODIFY_TOKEN = `pt_mod_${'b'.repeat(43)}`;
const FIRST_ID = 'AbCdEf123456';
const SECOND_ID = 'ZyXwVu987654';

/**
 * JSON をフラグメントの形 (`migrate=<base64url>`) にする。テストで不正な形式を作るために使う。
 *
 * @param value - フラグメントに載せる値。
 */
function toHash(value: unknown): string {
  const base64 = btoa(JSON.stringify(value))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
  return `#${MIGRATION_HASH_KEY}=${base64}`;
}

describe('移す情報のフラグメントへの変換', () => {
  it('変換した情報を、そのまま取り出せる。', () => {
    const payload: MigrationPayload = {
      documents: [
        { id: FIRST_ID, editToken: EDIT_TOKEN },
        { id: SECOND_ID, modifyToken: MODIFY_TOKEN },
      ],
      documentIds: [SECOND_ID, FIRST_ID],
    };

    const hash = encodeMigrationHash(payload);

    expect(hash.startsWith(`${MIGRATION_HASH_KEY}=`)).toBe(true);
    expect(hash).toMatch(/^migrate=[A-Za-z0-9_-]+$/);
    expect(decodeMigrationHash(`#${hash}`)).toEqual(payload);
    expect(decodeMigrationHash(hash)).toEqual(payload);
  });

  it('保存の日時は、解釈できる値だけを残す。', () => {
    const hash = toHash({
      version: 1,
      documents: [
        {
          id: FIRST_ID,
          editToken: EDIT_TOKEN,
          savedAt: '2026-01-01T00:00:00.000Z',
        },
        { id: SECOND_ID, editToken: EDIT_TOKEN, savedAt: 'not a date' },
      ],
      documentIds: [],
    });

    expect(decodeMigrationHash(hash)?.documents).toEqual([
      {
        id: FIRST_ID,
        editToken: EDIT_TOKEN,
        savedAt: '2026-01-01T00:00:00.000Z',
      },
      { id: SECOND_ID, editToken: EDIT_TOKEN },
    ]);
  });

  it('移す情報のフラグメントかを判定する (`hasMigrationHash`)。', () => {
    expect(hasMigrationHash(`#${MIGRATION_HASH_KEY}=broken`)).toBe(true);
    expect(hasMigrationHash(`${MIGRATION_HASH_KEY}=`)).toBe(true);
    expect(hasMigrationHash('#L10')).toBe(false);
    expect(hasMigrationHash('')).toBe(false);
  });

  it('空の情報も、変換して取り出せる。', () => {
    const payload: MigrationPayload = { documents: [], documentIds: [] };

    expect(decodeMigrationHash(encodeMigrationHash(payload))).toEqual(payload);
  });

  it.each([
    { label: '空', hash: '' },
    { label: '# だけ', hash: '#' },
    { label: '行番号のフラグメント', hash: '#L10-L20' },
    { label: '別の名前', hash: '#edit_token=x' },
    { label: 'base64 でない値', hash: `#${MIGRATION_HASH_KEY}=!!!` },
    { label: 'JSON でない値', hash: `#${MIGRATION_HASH_KEY}=${btoa('x')}` },
    { label: '版の無い情報', hash: toHash({ documents: [], documentIds: [] }) },
    {
      label: '版の異なる情報',
      hash: toHash({ version: 2, documents: [], documentIds: [] }),
    },
    { label: '配列', hash: toHash([]) },
    {
      label: '一覧が配列でない情報',
      hash: toHash({ version: 1, documents: {}, documentIds: [] }),
    },
  ])('「$label」は null。', ({ hash }) => {
    expect(decodeMigrationHash(hash)).toBeNull();
  });

  it('形式の正しくない文書とトークンは捨てる。', () => {
    const hash = toHash({
      version: 1,
      documents: [
        { id: FIRST_ID, editToken: EDIT_TOKEN, modifyToken: 'pt_mod_short' },
        { id: 'bad id', editToken: EDIT_TOKEN },
        { id: SECOND_ID, editToken: MODIFY_TOKEN },
        { id: SECOND_ID },
        null,
        'x',
      ],
      documentIds: [FIRST_ID, 'bad id', 123, SECOND_ID, FIRST_ID],
    });

    expect(decodeMigrationHash(hash)).toEqual({
      documents: [{ id: FIRST_ID, editToken: EDIT_TOKEN }],
      documentIds: [FIRST_ID, SECOND_ID],
    });
  });

  it(`文書と一覧は、それぞれ先頭から ${MAX_MIGRATION_ENTRIES} 件までとする。`, () => {
    const ids = Array.from(
      { length: MAX_MIGRATION_ENTRIES + 1 },
      (_, index) => `doc${String(index).padStart(9, '0')}`,
    );
    const hash = toHash({
      version: 1,
      documents: ids.map((id) => ({ id, editToken: EDIT_TOKEN })),
      documentIds: ids,
    });

    const payload = decodeMigrationHash(hash);

    expect(payload?.documents).toHaveLength(MAX_MIGRATION_ENTRIES);
    expect(payload?.documentIds).toEqual(ids.slice(0, MAX_MIGRATION_ENTRIES));
  });
});

describe('localStorage との受け渡し', () => {
  let storage: MemoryStorage;

  beforeEach(() => {
    storage = new MemoryStorage();
    (globalThis as unknown as { window?: unknown }).window = {
      localStorage: storage,
      location: { protocol: 'https:' },
    };
    (globalThis as unknown as { document?: unknown }).document = {
      cookie: '',
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete (globalThis as unknown as { window?: unknown }).window;
    delete (globalThis as unknown as { document?: unknown }).document;
  });

  it('編集用・更新用のトークンと一覧を集め、閲覧用のトークンは含めない。', () => {
    saveDocumentTokens(FIRST_ID, { editToken: EDIT_TOKEN });
    saveDocumentTokens(SECOND_ID, { modifyToken: MODIFY_TOKEN });
    savePasscodeViewToken('QwErTy123456', 'header.payload.signature');

    const payload = collectMigrationPayload();

    expect(payload.documents).toEqual(
      expect.arrayContaining([
        { id: FIRST_ID, editToken: EDIT_TOKEN, savedAt: expect.any(String) },
        {
          id: SECOND_ID,
          modifyToken: MODIFY_TOKEN,
          savedAt: expect.any(String),
        },
      ]),
    );
    expect(payload.documents).toHaveLength(2);
    expect(payload.documentIds).toEqual([SECOND_ID, FIRST_ID]);
  });

  it('トークンは、保存日時の新しい順に集める。', () => {
    storage.setItem(
      DOCUMENT_TOKENS_STORAGE_KEY,
      JSON.stringify({
        [FIRST_ID]: {
          editToken: EDIT_TOKEN,
          savedAt: '2026-01-01T00:00:00.000Z',
        },
        [SECOND_ID]: {
          editToken: EDIT_TOKEN,
          savedAt: '2026-06-01T00:00:00.000Z',
        },
      }),
    );

    expect(collectMigrationPayload().documents.map(({ id }) => id)).toEqual([
      SECOND_ID,
      FIRST_ID,
    ]);
  });

  it('何も保存していなければ、空の情報を返す。', () => {
    expect(collectMigrationPayload()).toEqual({
      documents: [],
      documentIds: [],
    });
  });

  it('取り込んだ一覧は、移行先の一覧の後ろに、移す前の順序で加える。', () => {
    storage.setItem(MY_DOCUMENTS_STORAGE_KEY, JSON.stringify(['QwErTy123456']));

    const result = importMigrationPayload({
      documents: [
        { id: FIRST_ID, editToken: EDIT_TOKEN },
        { id: SECOND_ID, modifyToken: MODIFY_TOKEN },
      ],
      documentIds: [SECOND_ID, FIRST_ID],
    });

    expect(result).toEqual({ documentCount: 2, documentIdCount: 2 });
    expect(getDocumentTokens(FIRST_ID)?.editToken).toBe(EDIT_TOKEN);
    expect(getDocumentTokens(SECOND_ID)?.modifyToken).toBe(MODIFY_TOKEN);
    expect(getMyDocumentIds()).toEqual(['QwErTy123456', SECOND_ID, FIRST_ID]);
  });

  it.each([DOCUMENT_TOKENS_STORAGE_KEY, MY_DOCUMENTS_STORAGE_KEY])(
    '「%s」を保存できなければ、取り込みは例外になる。',
    (failingKey) => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const setItem = storage.setItem.bind(storage);
      storage.setItem = (key, value) => {
        if (key === failingKey) {
          throw new Error('保存できません。');
        }
        setItem(key, value);
      };
      const payload: MigrationPayload = {
        documents: [{ id: FIRST_ID, editToken: EDIT_TOKEN }],
        documentIds: [FIRST_ID],
      };

      expect(() => importMigrationPayload(payload)).toThrow();

      storage.setItem = setItem;
      importMigrationPayload(payload);
      expect(getDocumentTokens(FIRST_ID)?.editToken).toBe(EDIT_TOKEN);
      expect(getMyDocumentIds()).toEqual([FIRST_ID]);
    },
  );

  it('トークンだけを受け取った文書は、一覧に加えない。', () => {
    const result = importMigrationPayload({
      documents: [{ id: FIRST_ID, modifyToken: MODIFY_TOKEN }],
      documentIds: [SECOND_ID],
    });

    expect(result).toEqual({ documentCount: 1, documentIdCount: 1 });
    expect(getMyDocumentIds()).toEqual([SECOND_ID]);
  });

  it('既に保存しているトークンは上書きせず、無い種類だけを足す。', () => {
    const otherEditToken = `pt_edt_${'z'.repeat(43)}`;
    saveDocumentTokens(FIRST_ID, { editToken: EDIT_TOKEN });

    const result = importMigrationPayload({
      documents: [
        {
          id: FIRST_ID,
          editToken: otherEditToken,
          modifyToken: MODIFY_TOKEN,
        },
      ],
      documentIds: [],
    });

    expect(result.documentCount).toBe(1);
    expect(getDocumentTokens(FIRST_ID)?.editToken).toBe(EDIT_TOKEN);
    expect(getDocumentTokens(FIRST_ID)?.modifyToken).toBe(MODIFY_TOKEN);
  });

  it('既に同じトークンを持つ文書は、取り込んだ件数に数えない。', () => {
    saveDocumentTokens(FIRST_ID, { editToken: EDIT_TOKEN });

    const result = importMigrationPayload({
      documents: [{ id: FIRST_ID, editToken: `pt_edt_${'z'.repeat(43)}` }],
      documentIds: [FIRST_ID],
    });

    expect(result).toEqual({ documentCount: 0, documentIdCount: 0 });
    expect(getDocumentTokens(FIRST_ID)?.editToken).toBe(EDIT_TOKEN);
  });

  it('上限を超える場合は、移行先の新しいトークンと一覧を残し、古い取り込み分を捨てる。', () => {
    const localIds = Array.from(
      { length: 50 },
      (_, index) => `loc${String(index).padStart(9, '0')}`,
    );
    for (const id of localIds) {
      saveDocumentTokens(id, { editToken: EDIT_TOKEN });
    }
    const importedIds = Array.from(
      { length: MAX_MIGRATION_ENTRIES },
      (_, index) => `imp${String(index).padStart(9, '0')}`,
    );

    const result = importMigrationPayload({
      documents: importedIds.map((id) => ({
        id,
        editToken: EDIT_TOKEN,
        savedAt: '2026-01-01T00:00:00.000Z',
      })),
      documentIds: importedIds,
    });

    for (const id of localIds) {
      expect(getDocumentTokens(id)?.editToken).toBe(EDIT_TOKEN);
    }
    expect(getMyDocumentIds().slice(0, 50)).toEqual([...localIds].reverse());
    expect(getMyDocumentIds()).toHaveLength(MAX_MIGRATION_ENTRIES);
    expect(result.documentIdCount).toBe(50);
    expect(result.documentCount).toBe(50);
  });

  it('移行元の保存日時が新しくても、移行先の既存のトークンを押し出さない。', () => {
    const localIds = Array.from(
      { length: 30 },
      (_, index) => `loc${String(index).padStart(9, '0')}`,
    );
    for (const id of localIds) {
      saveDocumentTokens(id, { editToken: EDIT_TOKEN });
    }
    const importedIds = Array.from(
      { length: MAX_MIGRATION_ENTRIES },
      (_, index) => `imp${String(index).padStart(9, '0')}`,
    );

    const result = importMigrationPayload({
      documents: importedIds.map((id) => ({
        id,
        editToken: EDIT_TOKEN,
        savedAt: '9999-12-31T00:00:00.000Z',
      })),
      documentIds: [],
    });

    expect(result.documentCount).toBe(70);
    for (const id of localIds) {
      expect(getDocumentTokens(id)?.editToken).toBe(EDIT_TOKEN);
    }
  });

  it('未来の保存日時は、現在に丸めて取り込む。', () => {
    const importedIds = Array.from(
      { length: MAX_MIGRATION_ENTRIES },
      (_, index) => `imp${String(index).padStart(9, '0')}`,
    );
    importMigrationPayload({
      documents: importedIds.map((id) => ({
        id,
        editToken: EDIT_TOKEN,
        savedAt: '9999-12-31T00:00:00.000Z',
      })),
      documentIds: [],
    });

    for (const id of importedIds) {
      expect(
        Date.parse(getDocumentTokens(id)?.savedAt ?? ''),
      ).toBeLessThanOrEqual(Date.now());
    }
  });

  it('移行先に閲覧トークンのみの記録が100件あっても、移行元の編集トークンを取り込む。', () => {
    for (let index = 0; index < 100; index++) {
      savePasscodeViewToken(
        `vew${String(index).padStart(9, '0')}`,
        `view-token-${index}`,
      );
    }

    const result = importMigrationPayload({
      documents: [{ id: FIRST_ID, editToken: EDIT_TOKEN }],
      documentIds: [],
    });

    expect(result.documentCount).toBe(1);
    expect(getDocumentTokens(FIRST_ID)?.editToken).toBe(EDIT_TOKEN);
  });

  it('移行元で集めた情報を、移行先でそのまま取り込める。', () => {
    saveDocumentTokens(FIRST_ID, { editToken: EDIT_TOKEN });
    const hash = encodeMigrationHash(collectMigrationPayload());
    storage.clear();

    const payload = decodeMigrationHash(hash);
    expect(payload).not.toBeNull();
    importMigrationPayload(payload!);

    expect(getDocumentTokens(FIRST_ID)?.editToken).toBe(EDIT_TOKEN);
    expect(getMyDocumentIds()).toEqual([FIRST_ID]);
    expect(storage.getItem(DOCUMENT_TOKENS_STORAGE_KEY)).not.toBeNull();
  });
});
