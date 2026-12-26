/**
 * ブラウザに保存した情報を、別のオリジンの patto-md へ移すためのユーティリティ。
 *
 * `localStorage` はオリジンごとに分かれるため、`workers.dev` から正規のオリジンへ移った後は、
 * 匿名で公開した文書の編集用・更新用のトークンと、作成した文書の一覧に届かなくなる。
 * 移行の画面は、これらを URL のフラグメント (サーバーへ送られない) に載せて、移行先の画面へ渡す。
 *
 * @module
 */
import {
  EDIT_TOKEN_PATTERN,
  MODIFY_TOKEN_PATTERN,
  SLUG_PATTERN,
} from '@patto-md/shared';
import { appendMyDocumentIds, getMyDocumentIds } from './myDocuments.ts';
import { getAllDocumentTokens, mergeImportedDocumentTokens } from './tokens.ts';

/** フラグメントで情報を渡すときの名前。 */
export const MIGRATION_HASH_KEY = 'migrate';

/** 移す情報の形式の版。 */
const MIGRATION_PAYLOAD_VERSION = 1;

/** 移す文書とトークンの、それぞれの最大件数。 */
export const MAX_MIGRATION_ENTRIES = 100;

/** 1 件の文書のトークン。 */
export interface MigrationDocumentTokens {
  /** 文書の ID。 */
  id: string;
  /** 編集用のトークン。 */
  editToken?: string;
  /** 更新用のトークン。 */
  modifyToken?: string;
  /** 移行元で保存した日時 (ISO 8601)。移行先の保存日時に使う。 */
  savedAt?: string;
}

/** 移す情報。 */
export interface MigrationPayload {
  /** 文書ごとのトークン。閲覧用のトークン (パスコードの解錠) は含めない。 */
  documents: MigrationDocumentTokens[];
  /** 作成した文書の ID の一覧 (新しい順)。 */
  documentIds: string[];
}

/**
 * 移す情報を、フラグメントの文字列 (先頭の `#` を除く) にする。
 *
 * @param payload - 移す情報。
 * @returns `migrate=<base64url の JSON>` の形の文字列。
 */
export function encodeMigrationHash(payload: MigrationPayload): string {
  // ID とトークンは英数字と記号だけのため、JSON は ASCII に収まり、`btoa` で符号化できる。
  const json = JSON.stringify({
    version: MIGRATION_PAYLOAD_VERSION,
    documents: payload.documents,
    documentIds: payload.documentIds,
  });
  const base64Url = btoa(json)
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
  return `${MIGRATION_HASH_KEY}=${base64Url}`;
}

/**
 * フラグメントが、移す情報の名前を持つかを判定する。値を解釈できるかは問わない。
 *
 * @param hash - `location.hash` の値 (先頭の `#` は有っても無くてもよい)。
 */
export function hasMigrationHash(hash: string): boolean {
  const rawParams = hash.startsWith('#') ? hash.slice(1) : hash;
  return new URLSearchParams(rawParams).has(MIGRATION_HASH_KEY);
}

/**
 * フラグメントから、移す情報を取り出す。
 *
 * 形式が正しくない文書やトークンは捨てる。文書と一覧は、それぞれ先頭から `MAX_MIGRATION_ENTRIES` 件までとする。
 *
 * @param hash - `location.hash` の値 (先頭の `#` は有っても無くてもよい)。
 * @returns 移す情報。情報が無い場合や、解釈できない場合、版が異なる場合は `null`。
 */
export function decodeMigrationHash(hash: string): MigrationPayload | null {
  const rawParams = hash.startsWith('#') ? hash.slice(1) : hash;
  const encoded = new URLSearchParams(rawParams).get(MIGRATION_HASH_KEY);
  if (!encoded) {
    return null;
  }

  let parsed: unknown;
  try {
    const base64 = encoded.replaceAll('-', '+').replaceAll('_', '/');
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
    parsed = JSON.parse(atob(padded));
  } catch {
    return null;
  }

  if (!isRecord(parsed) || parsed.version !== MIGRATION_PAYLOAD_VERSION) {
    return null;
  }
  const { documents, documentIds } = parsed;
  if (!Array.isArray(documents) || !Array.isArray(documentIds)) {
    return null;
  }

  return {
    documents: parseDocumentTokens(documents),
    documentIds: parseDocumentIds(documentIds),
  };
}

/**
 * 値が配列でないオブジェクトかを判定する。
 *
 * @param value - 判定する値。
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 文書ごとのトークンの一覧から、形式の正しいものを取り出す。
 *
 * @param items - フラグメントから取り出した一覧。
 * @returns ID が正しく、編集用か更新用のトークンを 1 つ以上持つ文書。同じ ID は先のものを採る。
 */
function parseDocumentTokens(items: unknown[]): MigrationDocumentTokens[] {
  const results: MigrationDocumentTokens[] = [];
  const seenIds = new Set<string>();
  for (const item of items) {
    if (results.length >= MAX_MIGRATION_ENTRIES) {
      break;
    }
    if (!isRecord(item) || typeof item.id !== 'string') {
      continue;
    }
    const { id, editToken, modifyToken } = item;
    if (!SLUG_PATTERN.test(id) || seenIds.has(id)) {
      continue;
    }
    const tokens: MigrationDocumentTokens = { id };
    if (typeof editToken === 'string' && EDIT_TOKEN_PATTERN.test(editToken)) {
      tokens.editToken = editToken;
    }
    if (
      typeof modifyToken === 'string' &&
      MODIFY_TOKEN_PATTERN.test(modifyToken)
    ) {
      tokens.modifyToken = modifyToken;
    }
    if (
      typeof item.savedAt === 'string' &&
      !Number.isNaN(Date.parse(item.savedAt))
    ) {
      tokens.savedAt = item.savedAt;
    }
    if (tokens.editToken || tokens.modifyToken) {
      seenIds.add(id);
      results.push(tokens);
    }
  }
  return results;
}

/**
 * 文書の ID の一覧から、形式の正しいものを重複なく取り出す。
 *
 * @param items - フラグメントから取り出した一覧。
 * @returns 正しい ID の一覧 (元の順序)。
 */
function parseDocumentIds(items: unknown[]): string[] {
  const results = new Set<string>();
  for (const item of items) {
    if (results.size >= MAX_MIGRATION_ENTRIES) {
      break;
    }
    if (typeof item === 'string' && SLUG_PATTERN.test(item)) {
      results.add(item);
    }
  }
  return [...results];
}

/**
 * このブラウザの `localStorage` から、移す情報を集める。
 *
 * @returns 移す情報。`documents` は保存日時の新しい順で、編集用・更新用のトークンを持たない文書は含めない。
 */
export function collectMigrationPayload(): MigrationPayload {
  const documents: MigrationDocumentTokens[] = [];
  // 移行先の空きが足りない場合に、新しいものから取り込まれるよう、保存日時の新しい順に並べる。
  const entries = Object.entries(getAllDocumentTokens()).sort(
    ([, a], [, b]) => Date.parse(b.savedAt) - Date.parse(a.savedAt),
  );
  for (const [id, stored] of entries) {
    if (!stored.editToken && !stored.modifyToken) {
      continue;
    }
    const tokens: MigrationDocumentTokens = { id };
    if (stored.editToken) {
      tokens.editToken = stored.editToken;
    }
    if (stored.modifyToken) {
      tokens.modifyToken = stored.modifyToken;
    }
    tokens.savedAt = stored.savedAt;
    documents.push(tokens);
  }
  return {
    documents: documents.slice(0, MAX_MIGRATION_ENTRIES),
    documentIds: getMyDocumentIds().slice(0, MAX_MIGRATION_ENTRIES),
  };
}

/**
 * 移す情報を、このブラウザの `localStorage` へ取り込む。
 *
 * 既に保存している種類のトークンは上書きしない (`mergeImportedDocumentTokens`)。
 * 作成した文書の一覧には `documentIds` だけを、移行先の一覧の後ろに、移す情報の順序で加える。
 * 移行先のトークンは押し出さず、編集用か更新用のトークンを持つ記録が 100 件に達するまでの空きの範囲でだけ足す。
 * 保存の関数は失敗しても例外を投げないため、読み直して確かめる。例外の後も、同じ情報でもう一度呼び出してよい。
 *
 * @param payload - 移す情報。
 * @returns 実際にトークンを足した文書の数と、一覧に加えた件数。
 * @throws 保存の制限や容量の不足で、トークンか一覧を保存できなかった場合。
 */
export function importMigrationPayload(payload: MigrationPayload): {
  documentCount: number;
  documentIdCount: number;
} {
  const addedDocumentIds = mergeImportedDocumentTokens(payload.documents);
  const documentIdCount = appendMyDocumentIds(payload.documentIds);
  if (!isImportStored(payload, new Set(addedDocumentIds))) {
    throw new Error('移す情報を localStorage に保存できませんでした。');
  }
  return { documentCount: addedDocumentIds.length, documentIdCount };
}

/**
 * 取り込んだ情報が、実際に保存されているかを読み直して確かめる。
 *
 * @param payload - 取り込んだ情報。
 * @param addedDocumentIds - トークンを足したはずの文書の ID。
 * @returns 足したはずのトークンがあり、一覧も上限で加えなかった分を除いて揃っていれば `true`。
 */
function isImportStored(
  payload: MigrationPayload,
  addedDocumentIds: ReadonlySet<string>,
): boolean {
  const storedTokens = getAllDocumentTokens();
  const hasTokens = payload.documents
    .filter(({ id }) => addedDocumentIds.has(id))
    .every(
      ({ id, editToken, modifyToken }) =>
        (!editToken || storedTokens[id]?.editToken) &&
        (!modifyToken || storedTokens[id]?.modifyToken),
    );
  const storedIds = getMyDocumentIds();
  return (
    hasTokens &&
    (storedIds.length >= MAX_MIGRATION_ENTRIES ||
      payload.documentIds.every((id) => storedIds.includes(id)))
  );
}
