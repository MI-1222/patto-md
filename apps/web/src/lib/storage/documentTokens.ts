/**
 * クライアント側の `localStorage` を用いたケイパビリティトークンの永続化および管理ユーティリティ。
 *
 * 匿名ユーザーが公開・更新したドキュメントの特権トークン(`editToken`)および
 * 本文更新専用トークン(`modifyToken`)をブラウザへ保持し、権限ロールを判定する。
 * パスコード保護の閲覧用署名トークンの保存と取得は、`passcodeViewTokens.ts` に置く。
 *
 * @module
 */
import {
  EDIT_TOKEN_PATTERN,
  MODIFY_TOKEN_PATTERN,
  SLUG_PATTERN,
} from '@patto-md/shared';
import { addMyDocumentId } from './myDocuments.ts';

/** `localStorage` の保存キー名。 */
export const DOCUMENT_TOKENS_STORAGE_KEY = 'patto_md_document_tokens';

/**
 * 閲覧トークンのみの記録の最大保持件数(LRUパージ上限)。
 *
 * 編集トークンや共同編集トークンを持つ記録は、LRU パージの対象にしない。
 * 失うと匿名で公開した文書を編集・管理できなくなり、取り戻す手段が無いためである。
 * 別のオリジンからの取り込み (`mergeImportedDocumentTokens`) では、この値を、
 * 編集用か更新用のトークンを持つ記録の上限にも使う。
 */
const MAX_STORED_COUNT = 100;

/** ストレージに保持するドキュメントごとのトークンレコード定義。 */
export interface StoredDocumentTokens {
  /** 特権管理トークン(本文更新・有効期限延長・削除が可能)。 */
  editToken?: string;
  /** 本文更新専用トークン(本文更新のみ可能)。 */
  modifyToken?: string;
  /** パスコード照合済み閲覧認可トークン(JWT)。 */
  viewToken?: string;
  /** 保存・更新日時文字列(ISO 8601形式)。 */
  savedAt: string;
}

/** ドキュメントID(`slug`)をキーとするトークンマップ型。 */
export type DocumentTokenMap = Record<string, StoredDocumentTokens>;

/** ドキュメントに対する有効な権限ロール種別。 */
export type DocumentTokenRole = 'edit' | 'modify' | null;

/**
 * 保存内容の文字列を解析し、形式が正しい記録だけのトークンマップにする。
 *
 * `savedAt` が無い記録は、解析した時刻で補う。同じ文字列の間は解析結果を使い回すため、補った時刻も変わらない。
 *
 * @param raw - `localStorage` に保存されている JSON 文字列。
 * @returns 検証を通った記録だけのトークンマップ。形式が不正な場合は空オブジェクト。
 */
function parseTokenMap(raw: string): DocumentTokenMap {
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {};
  }

  const validMap: DocumentTokenMap = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (!SLUG_PATTERN.test(key) || !value || typeof value !== 'object') {
      continue;
    }

    const record = value as Partial<StoredDocumentTokens>;
    const editToken =
      typeof record.editToken === 'string' &&
      EDIT_TOKEN_PATTERN.test(record.editToken)
        ? record.editToken
        : undefined;
    const modifyToken =
      typeof record.modifyToken === 'string' &&
      MODIFY_TOKEN_PATTERN.test(record.modifyToken)
        ? record.modifyToken
        : undefined;
    const viewToken =
      typeof record.viewToken === 'string' && record.viewToken.length > 0
        ? record.viewToken
        : undefined;

    if (!editToken && !modifyToken && !viewToken) {
      continue;
    }

    const savedAt =
      typeof record.savedAt === 'string'
        ? record.savedAt
        : new Date().toISOString();

    validMap[key] = {
      editToken,
      modifyToken,
      viewToken,
      savedAt,
    };
  }

  return validMap;
}

/** 直前に解析した保存内容の文字列と、その結果。同じ文字列の間は、解析し直さずに結果を使い回す。 */
let parsedTokenMapCache: { raw: string; map: DocumentTokenMap } | null = null;

/**
 * `localStorage` からトークンマップ全体を、読み取り専用で取得する。
 *
 * 保存内容の文字列が直前と同じなら、解析済みの結果をそのまま返す。
 * 返すオブジェクトは使い回すため、呼び出し側は書き換えてはならない。
 *
 * 閲覧トークンの保存(`passcodeViewTokens.ts`)からも使う。入口の `tokens.ts` からは再エクスポートしない。
 *
 * @returns 保持されているトークンマップ。読み込み失敗時は空オブジェクト。
 */
export function readSharedTokenMap(): Readonly<
  Record<string, Readonly<StoredDocumentTokens>>
> {
  if (typeof window === 'undefined') {
    return {};
  }

  try {
    const raw = window.localStorage.getItem(DOCUMENT_TOKENS_STORAGE_KEY);
    if (!raw) {
      return {};
    }

    if (parsedTokenMapCache?.raw === raw) {
      return parsedTokenMapCache.map;
    }

    const map = parseTokenMap(raw);
    parsedTokenMapCache = { raw, map };
    return map;
  } catch (error) {
    console.warn('localStorage からのトークンマップ読み込みに失敗。', error);
    return {};
  }
}

/**
 * `localStorage` からトークンマップ全体を取得する。
 *
 * 解析結果は使い回すため、記録を複製して返す。呼び出し側が書き換えても、次の読み出しには影響しない。
 *
 * @returns 保持されているトークンマップ。読み込み失敗時は空オブジェクト。
 */
export function readTokenMap(): DocumentTokenMap {
  const shared = readSharedTokenMap();
  const copy: DocumentTokenMap = {};
  for (const [key, record] of Object.entries(shared)) {
    copy[key] = { ...record };
  }
  return copy;
}

/**
 * 記録が編集トークンまたは共同編集トークンを持つか判定する。
 *
 * @param record - 判定対象のトークンレコード。
 * @returns いずれかを持つ場合は `true`。
 */
function hasCapabilityToken(record: StoredDocumentTokens): boolean {
  return Boolean(record.editToken || record.modifyToken);
}

/**
 * トークンマップ全体を `localStorage` に保存する。
 * 編集トークンまたは共同編集トークンを持つ記録は、件数にかかわらずすべて保持する。
 * 閲覧トークンのみの記録が最大保持件数を超過した場合は、`savedAt` の最も古いものから自動破棄(LRUパージ)する。
 *
 * @param map - 保存対象のトークンマップ。
 */
export function writeTokenMap(map: DocumentTokenMap): void {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    const entries = Object.entries(map);
    const viewOnlyEntries = entries.filter(
      ([, record]) => !hasCapabilityToken(record),
    );

    let keptEntries = entries;
    if (viewOnlyEntries.length > MAX_STORED_COUNT) {
      viewOnlyEntries.sort(
        (a, b) =>
          new Date(b[1].savedAt).getTime() - new Date(a[1].savedAt).getTime(),
      );
      const keptViewOnlyKeys = new Set(
        viewOnlyEntries.slice(0, MAX_STORED_COUNT).map(([key]) => key),
      );
      keptEntries = entries.filter(
        ([key, record]) =>
          hasCapabilityToken(record) || keptViewOnlyKeys.has(key),
      );
    }

    window.localStorage.setItem(
      DOCUMENT_TOKENS_STORAGE_KEY,
      JSON.stringify(Object.fromEntries(keptEntries)),
    );
  } catch (error) {
    console.warn('localStorage へのトークンマップ保存に失敗。', error);
  }
}

/**
 * 保存しているすべての文書のトークンを取得する。
 *
 * @returns 文書の ID をキーとするトークンの一覧。読み込みに失敗した場合は空のオブジェクト。
 */
export function getAllDocumentTokens(): DocumentTokenMap {
  return readTokenMap();
}

/**
 * 指定されたドキュメントIDに対応する保持トークンを取得する。
 *
 * @param id - ドキュメントID(`slug`)。
 * @returns 保持されているトークンレコード。未保持または形式不正時は `null`。
 */
export function getDocumentTokens(id: string): StoredDocumentTokens | null {
  if (!id || !SLUG_PATTERN.test(id)) {
    return null;
  }

  const record = readSharedTokenMap()[id];
  return record ? { ...record } : null;
}

/**
 * 指定されたドキュメントのトークンを保存・更新する。
 * 既存レコードが存在する場合はトークンをマージする。
 * また、一覧画面(自分の投稿)との整合性維持のため `addMyDocumentId` も同期して呼び出す。
 *
 * @param id - ドキュメントID(`slug`)。
 * @param tokens - 保存するトークンペア(`editToken`, `modifyToken`)。
 */
export function saveDocumentTokens(
  id: string,
  tokens: { editToken?: string; modifyToken?: string },
): void {
  if (!id || !SLUG_PATTERN.test(id)) {
    return;
  }

  const validEditToken =
    tokens.editToken && EDIT_TOKEN_PATTERN.test(tokens.editToken)
      ? tokens.editToken
      : undefined;
  const validModifyToken =
    tokens.modifyToken && MODIFY_TOKEN_PATTERN.test(tokens.modifyToken)
      ? tokens.modifyToken
      : undefined;

  if (!validEditToken && !validModifyToken) {
    return;
  }

  const map = readTokenMap();
  const existing = map[id];

  map[id] = {
    editToken: validEditToken ?? existing?.editToken,
    modifyToken: validModifyToken ?? existing?.modifyToken,
    viewToken: existing?.viewToken,
    savedAt: new Date().toISOString(),
  };

  writeTokenMap(map);

  try {
    addMyDocumentId(id);
  } catch (error) {
    console.warn('myDocuments へのドキュメントID追加に失敗。', error);
  }
}

/** 別のオリジンから移した、1 件の文書のトークン。 */
export interface ImportedDocumentTokens {
  /** 文書の ID。 */
  id: string;
  /** 編集用のトークン。 */
  editToken?: string;
  /** 更新用のトークン。 */
  modifyToken?: string;
  /** 移行元で保存した日時 (ISO 8601)。 */
  savedAt?: string;
}

/**
 * 別のオリジンから移したトークンを、まとめて取り込む。
 *
 * 既に保存している種類のトークンは上書きせず、無い種類だけを足す。
 * 悪意のある移行の情報で、正しいトークンを偽の値に置き換えられないようにするためである。
 * 新しい文書の記録は、編集用か更新用のトークンを持つ記録が 100 件に達するまでの空きの範囲でだけ足す。
 * 閲覧用のトークンのみの記録は、空きの数に含めない。移行の情報で保存の量を増やされないようにするためである。
 * 足した記録の保存日時は移行元の `savedAt` とし、解釈できない値は現在、未来の値は現在に丸める。
 * 既存の記録の保存日時は変えない。作成した文書の一覧には加えない。
 *
 * @param entries - 取り込むトークン。
 * @returns トークンを足した文書の ID (重複なし)。
 */
export function mergeImportedDocumentTokens(
  entries: ImportedDocumentTokens[],
): string[] {
  const map = readTokenMap();
  const addedIds: string[] = [];
  const nowMs = Date.now();
  let freeSlots =
    MAX_STORED_COUNT - Object.values(map).filter(hasCapabilityToken).length;

  for (const entry of entries) {
    if (!SLUG_PATTERN.test(entry.id)) {
      continue;
    }
    const existing = map[entry.id];
    if (!existing && freeSlots <= 0) {
      continue;
    }
    const editToken =
      !existing?.editToken &&
      entry.editToken &&
      EDIT_TOKEN_PATTERN.test(entry.editToken)
        ? entry.editToken
        : undefined;
    const modifyToken =
      !existing?.modifyToken &&
      entry.modifyToken &&
      MODIFY_TOKEN_PATTERN.test(entry.modifyToken)
        ? entry.modifyToken
        : undefined;
    if (!editToken && !modifyToken) {
      continue;
    }

    // 移行元の値をそのまま信用せず、未来の日時は現在に丸める。
    const parsedSavedAt = entry.savedAt ? Date.parse(entry.savedAt) : NaN;
    const importedSavedAt = new Date(
      Number.isNaN(parsedSavedAt) ? nowMs : Math.min(parsedSavedAt, nowMs),
    ).toISOString();
    if (!existing) {
      freeSlots--;
    }
    map[entry.id] = {
      editToken: existing?.editToken ?? editToken,
      modifyToken: existing?.modifyToken ?? modifyToken,
      viewToken: existing?.viewToken,
      savedAt: existing?.savedAt ?? importedSavedAt,
    };
    addedIds.push(entry.id);
  }

  if (addedIds.length === 0) {
    return [];
  }
  writeTokenMap(map);
  return [...new Set(addedIds)];
}

/**
 * 指定されたドキュメントIDのトークンレコードを破棄する。
 *
 * @param id - 削除対象のドキュメントID(`slug`)。
 */
export function removeDocumentTokens(id: string): void {
  if (!id || !SLUG_PATTERN.test(id)) {
    return;
  }

  const map = readTokenMap();
  if (id in map) {
    delete map[id];
    writeTokenMap(map);
  }
}

/**
 * 指定されたドキュメントの `editToken` と `modifyToken` を破棄する。
 *
 * API が無効と判定したトークンを取り除くために使う。
 * パスコード照合済みの閲覧用トークン(`viewToken`)は有効なため、残す。
 * 破棄後に保持するトークンが無くなる場合は、レコードごと削除する。
 *
 * @param id - 対象のドキュメントID(`slug`)。
 */
export function discardCapabilityTokens(id: string): void {
  if (!id || !SLUG_PATTERN.test(id)) {
    return;
  }

  const map = readTokenMap();
  const existing = map[id];
  if (!existing || (!existing.editToken && !existing.modifyToken)) {
    return;
  }

  if (existing.viewToken) {
    map[id] = {
      viewToken: existing.viewToken,
      savedAt: new Date().toISOString(),
    };
  } else {
    delete map[id];
  }
  writeTokenMap(map);
}

/**
 * 指定されたドキュメントに対して保持している有効な権限ロールを判定する。
 *
 * @param id - ドキュメントID(`slug`)。
 * @returns `edit`(特権管理者), `modify`(共同編集者), または `null`(権限なし)。
 */
export function getDocumentTokenRole(id: string): DocumentTokenRole {
  const tokens = getDocumentTokens(id);
  if (!tokens) {
    return null;
  }

  if (tokens.editToken && EDIT_TOKEN_PATTERN.test(tokens.editToken)) {
    return 'edit';
  }

  if (tokens.modifyToken && MODIFY_TOKEN_PATTERN.test(tokens.modifyToken)) {
    return 'modify';
  }

  return null;
}

/**
 * 指定されたドキュメントの特権管理権限(`editToken`)を保持しているか判定する。
 *
 * @param id - ドキュメントID(`slug`)。
 * @returns 特権管理権限を保持していれば `true`、それ以外は `false`。
 */
export function hasEditPermission(id: string): boolean {
  return getDocumentTokenRole(id) === 'edit';
}

/**
 * 指定されたドキュメントの本文更新権限(`editToken` または `modifyToken`)を保持しているか判定する。
 *
 * @param id - ドキュメントID(`slug`)。
 * @returns 本文更新権限を保持していれば `true`、それ以外は `false`。
 */
export function hasModifyPermission(id: string): boolean {
  return getDocumentTokenRole(id) !== null;
}

/**
 * 有効なドキュメントID一覧に含まれない古いトークンを一括パージする。
 *
 * @param validIds - 保持を許可する有効なドキュメントIDの一覧。
 */
export function clearStaleTokens(validIds: string[]): void {
  const map = readTokenMap();
  const validSet = new Set(validIds);
  let changed = false;

  for (const key of Object.keys(map)) {
    if (!validSet.has(key)) {
      delete map[key];
      changed = true;
    }
  }

  if (changed) {
    writeTokenMap(map);
  }
}

/**
 * URLハッシュから管理トークン(`edit_token` または `modify_token`)を抽出し、
 * 正当な形式であれば `localStorage` へ取り込んだ上でアドレスバーからハッシュを消去する。
 *
 * 画面共有やURLコピーによるトークン漏洩を防止するセキュリティ自己サニタイズ処理。
 * ハッシュのキーは、`edit_token` と `modify_token` のほか、`editToken` と `modifyToken` の表記も受け付ける。
 *
 * @param documentId - 対象のドキュメントID(`slug`)。
 * @returns インポートに成功したトークンオブジェクト。検出されなかった場合は `null`。
 */
export function consumeTokenFromUrlHash(
  documentId: string,
): { editToken?: string; modifyToken?: string } | null {
  if (
    typeof window === 'undefined' ||
    !documentId ||
    !SLUG_PATTERN.test(documentId)
  ) {
    return null;
  }

  const hash = window.location.hash;
  if (!hash || hash.length <= 1) {
    return null;
  }

  const rawParams = hash.startsWith('#') ? hash.slice(1) : hash;
  const searchParams = new URLSearchParams(rawParams);

  const editTokenCandidate =
    searchParams.get('edit_token') ?? searchParams.get('editToken');
  const modifyTokenCandidate =
    searchParams.get('modify_token') ?? searchParams.get('modifyToken');

  const editToken =
    editTokenCandidate && EDIT_TOKEN_PATTERN.test(editTokenCandidate)
      ? editTokenCandidate
      : undefined;
  const modifyToken =
    modifyTokenCandidate && MODIFY_TOKEN_PATTERN.test(modifyTokenCandidate)
      ? modifyTokenCandidate
      : undefined;

  if (!editToken && !modifyToken) {
    return null;
  }

  saveDocumentTokens(documentId, { editToken, modifyToken });

  try {
    const cleanUrl = window.location.pathname + window.location.search;
    window.history.replaceState(null, '', cleanUrl);
  } catch (error) {
    console.warn('URLハッシュのサニタイズ消去に失敗。', error);
  }

  return { editToken, modifyToken };
}
