/**
 * 同時編集での、参加者の表示 (名前と色) と、参加者の一覧。
 *
 * 名前と色は、awareness の `user` 項目として、各自が申告する。部屋は内容を検証しないため、
 * 申告された名前は、他の参加者になりすませる。役割などの信頼できる表示には使わない。
 *
 * @module
 */

import type { Awareness } from 'y-protocols/awareness';

/** カーソルと参加者のアイコンの色。色だけに頼らないよう、名前の札も併せて出す。 */
export const CURSOR_COLORS = [
  '#2563eb',
  '#db2777',
  '#059669',
  '#d97706',
  '#7c3aed',
  '#0891b2',
  '#dc2626',
  '#65a30d',
] as const;

/** 他の参加者の名前の、表示する最大の文字数。申告は検証されないため、長すぎる値は切り詰める。 */
const MAX_PEER_NAME_LENGTH = 30;

/** 色として受け付ける形式。`style` へそのまま入るため、6 桁の 16 進数に限る。 */
const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

/** ゲストの名前を保存する `localStorage` のキー。 */
export const GUEST_NAME_STORAGE_KEY = 'patto_md_collab_guest_name';

/** awareness の `user` 項目。`y-codemirror.next` が、カーソルの名前の札と選択範囲の色に使う。 */
export interface CollabUser {
  name: string;
  color: string;
  /** 選択範囲の背景に使う、薄い色。 */
  colorLight: string;
}

/** 参加者の一覧の 1 件。 */
export interface CollabPeer {
  clientId: number;
  name: string;
  color: string;
  /** 自分自身か。 */
  isSelf: boolean;
}

/**
 * クライアントの識別子から、色を決める。同じ識別子は、いつも同じ色になる。
 *
 * @param clientId - Yjs のクライアントの識別子。
 * @returns `CURSOR_COLORS` のいずれかの色。
 */
export function pickCursorColor(clientId: number): string {
  return CURSOR_COLORS[Math.abs(clientId) % CURSOR_COLORS.length];
}

/**
 * awareness へ申告する、自分の表示を作る。
 *
 * @param name - 表示する名前。
 * @param clientId - 自分の Yjs のクライアントの識別子。
 * @returns 申告する `user` 項目。
 */
export function createCollabUser(name: string, clientId: number): CollabUser {
  const color = pickCursorColor(clientId);
  return { name, color, colorLight: `${color}33` };
}

/**
 * 他の参加者が申告した `user` 項目を、表示してよい形へ直す。
 *
 * 申告は検証されず、`y-codemirror.next` は色を `style` 属性へそのまま入れる。
 * そのため、色は 6 桁の 16 進数に限り、合わなければ識別子から決めた色にする。
 * 名前は文字列に限り、長すぎる場合は切り詰める。
 *
 * @param raw - awareness の `user` 項目 (未検証)。
 * @param clientId - その参加者の Yjs のクライアントの識別子。
 * @returns 表示してよい `user` 項目。名前が無い場合は `null`。
 */
export function sanitizeCollabUser(
  raw: unknown,
  clientId: number,
): CollabUser | null {
  if (typeof raw !== 'object' || raw === null) {
    return null;
  }
  const { name, color } = raw as { name?: unknown; color?: unknown };
  if (typeof name !== 'string' || name.trim() === '') {
    return null;
  }
  const safeColor =
    typeof color === 'string' && HEX_COLOR_PATTERN.test(color)
      ? color
      : pickCursorColor(clientId);
  return {
    name: [...name].slice(0, MAX_PEER_NAME_LENGTH).join(''),
    color: safeColor,
    colorLight: `${safeColor}33`,
  };
}

/** 表示名の候補。上のものほど優先する。 */
export interface DisplayNameSources {
  /** マイページで保存した表示名。 */
  profileName: string | null;
  /** ログイン名 (OAuth のユーザー名)。 */
  username: string | null;
  /** ログインしていない参加者が、この端末に保存した名前。 */
  guestName: string | null;
}

/**
 * 同時編集で使う表示名を決める。マイページの表示名、ログイン名、ゲストの名前の順に使う。
 *
 * @param sources - 表示名の候補。
 * @returns 表示名。候補がすべて空の場合は `null`。
 */
export function resolveDisplayName(sources: DisplayNameSources): string | null {
  for (const candidate of [
    sources.profileName,
    sources.username,
    sources.guestName,
  ]) {
    const trimmed = candidate?.trim();
    if (trimmed) {
      return trimmed;
    }
  }
  return null;
}

/** 保存できない環境で、呼び出しのたびに名前が変わらないよう、このページの間だけ覚えておく名前。 */
let fallbackGuestName: string | null = null;

/**
 * ゲストの名前を、この端末の保存から読む。保存が無い場合は、「ゲスト」に 2 桁の番号を付けて、保存する。
 * 番号は 90 通りのため、同名の参加者が出ることがある。保存できない環境では、このページを開いている間だけ同じ名前を返す。
 *
 * @param storage - 保存先。省略時は `localStorage`。使えない環境では、保存せずに名前だけ返す。
 * @returns ゲストの名前。
 */
export function loadGuestName(
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = safeLocalStorage(),
): string {
  try {
    const stored = storage?.getItem(GUEST_NAME_STORAGE_KEY)?.trim();
    if (stored) {
      return stored;
    }
  } catch {
    /* 保存を読めない環境では、新しい名前を使う。 */
  }
  const name =
    fallbackGuestName ?? `ゲスト ${10 + Math.floor(Math.random() * 90)}`;
  fallbackGuestName = saveGuestName(name, storage) ? null : name;
  return name;
}

/**
 * ゲストの名前を、この端末へ保存する。保存できない環境では、何もしない。
 *
 * @param name - 保存する名前。
 * @param storage - 保存先。省略時は `localStorage`。
 * @returns 保存できた場合は `true`。
 */
export function saveGuestName(
  name: string,
  storage: Pick<Storage, 'setItem'> | null = safeLocalStorage(),
): boolean {
  try {
    if (!storage) {
      return false;
    }
    storage.setItem(GUEST_NAME_STORAGE_KEY, name);
    return true;
  } catch {
    /* 保存できない環境 (容量の超過、プライベートブラウズなど) では、この端末への保存を諦める。 */
    return false;
  }
}

/** `localStorage` を返す。使えない環境では `null`。 */
function safeLocalStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/**
 * awareness から、参加者の一覧を作る。
 *
 * 状態が空の参加者と、名前の無い参加者は含めない。自分を先頭に、他の参加者は名前順に並べる。
 *
 * @param awareness - 同時編集の awareness。
 * @returns 参加者の一覧。
 */
export function listPeers(awareness: Awareness): CollabPeer[] {
  const selfId = awareness.doc.clientID;
  const peers: CollabPeer[] = [];
  for (const [clientId, state] of awareness.getStates()) {
    const user = sanitizeCollabUser(
      (state as { user?: unknown } | null)?.user,
      clientId,
    );
    if (!user) {
      continue;
    }
    peers.push({
      clientId,
      name: user.name,
      color: user.color,
      isSelf: clientId === selfId,
    });
  }
  return peers.sort((left, right) =>
    left.isSelf === right.isSelf
      ? left.name.localeCompare(right.name, 'ja') ||
        left.clientId - right.clientId
      : left.isSelf
        ? -1
        : 1,
  );
}
