/**
 * 同時編集の画面に出す、状態の表示 (チップとバナー) の文言と種類の決定。
 *
 * 接続の状態と、保存の状態は、別のチップとして出す。
 * 接続が終了した場合の保存の状態は、部屋から通知が届かないため、確かなことだけを出す。
 *
 * @module
 */

import {
  BYTES_PER_MIB,
  COLLAB_COMMIT_INTERVAL_MS,
  COLLAB_MAX_EDITORS,
  COLLAB_REVISION_INTERVAL_MS,
  COLLAB_SESSION_LIMIT_MS,
  MAX_DOCUMENT_REVISIONS,
  MAX_SINGLE_FILE_SIZE,
  type CollabSaveStatusPayload,
} from '@patto-md/shared';
import type { CollabCloseReason, CollabSnapshot } from './connection';

/** 接続の継続時間の上限を、バナーに出す時間 (時間単位) にしたもの。 */
const SESSION_LIMIT_HOURS = Math.round(COLLAB_SESSION_LIMIT_MS / 3_600_000);

/** 履歴の版が自動で加わる間隔を、案内に出す分にしたもの。 */
const REVISION_INTERVAL_MINUTES = Math.round(
  COLLAB_REVISION_INTERVAL_MS / 60_000,
);

/** 履歴の版 1 つの大きさの上限を、案内に出す MB にしたもの。 */
const REVISION_MAX_SIZE_MB = Math.round(MAX_SINGLE_FILE_SIZE / BYTES_PER_MIB);

/** チップの種類。色だけに頼らず、文言でも状態が分かるようにする。 */
export type ChipTone = 'ok' | 'warn' | 'err' | 'busy';

/** 状態のチップ。 */
export interface StatusChip {
  tone: ChipTone;
  text: string;
}

/** 保存の状態の判断に使う、文書の変更の追跡。 */
export interface SaveTracking {
  /** 部屋へ送った、または部屋から受け取った編集で、保存の通知をまだ受け取っていないものがあるか。 */
  dirty: boolean;
  /** 最後に保存の成功を受け取った時刻。受け取っていなければ `null`。 */
  lastSavedAt: Date | null;
}

/** 保存の追跡へ加える出来事。 */
export type SaveEvent =
  /** 同期が済んだ後に、文書が変わった (自分の編集も、他の参加者の編集も含む)。 */
  | { type: 'edited' }
  /** 部屋から、保存の状態の通知を受け取った。 */
  | { type: 'status'; status: CollabSaveStatusPayload }
  /** 参加が作り直された (文書の切り替えや再接続)。追跡を初期の状態へ戻す。 */
  | { type: 'reset' };

/** 保存の追跡の初期値。 */
export const INITIAL_SAVE_TRACKING: SaveTracking = {
  dirty: false,
  lastSavedAt: null,
};

/**
 * 保存の追跡を、出来事に従って更新する。
 *
 * 保存の成功の通知は、保存の後にも未保存の編集が残る場合 (`pending`) を除き、未保存の編集が無い状態に戻す。
 * 保存の失敗の通知は、編集が部屋に残っているため、未保存のままにする。
 *
 * @param tracking - 現在の追跡。
 * @param event - 加える出来事。
 * @returns 新しい追跡。変わらない場合は、同じオブジェクト。
 */
export function reduceSaveTracking(
  tracking: SaveTracking,
  event: SaveEvent,
): SaveTracking {
  if (event.type === 'reset') {
    return INITIAL_SAVE_TRACKING;
  }
  if (event.type === 'edited') {
    return tracking.dirty ? tracking : { ...tracking, dirty: true };
  }
  const { status } = event;
  if (status.type === 'error') {
    return tracking.dirty ? tracking : { ...tracking, dirty: true };
  }
  const savedAt = status.updatedAt
    ? new Date(status.updatedAt)
    : tracking.lastSavedAt;
  return {
    dirty: status.pending,
    lastSavedAt:
      savedAt && !Number.isNaN(savedAt.getTime())
        ? savedAt
        : tracking.lastSavedAt,
  };
}

/**
 * 接続の状態のチップを決める。
 *
 * @param snapshot - 接続のスナップショット。
 * @param peerCount - 参加者の人数 (自分を含む)。
 * @returns 接続のチップ。
 */
export function describeConnection(
  snapshot: CollabSnapshot,
  peerCount: number,
): StatusChip {
  if (snapshot.state === 'closed') {
    switch (snapshot.closeReason) {
      case 'unauthorized':
        return { tone: 'warn', text: '切断: 権限を確認できません' };
      case 'document-changed':
        return { tone: 'err', text: '切断: 文書が別の経路で更新されました' };
      case 'document-gone':
        return { tone: 'err', text: '切断: 文書が削除されました' };
      case 'room-full':
        return { tone: 'warn', text: '切断: 部屋の参加者の数が上限です' };
      case 'rooms-full':
        return { tone: 'warn', text: '接続できません: 部屋の数が上限です' };
      case 'daily-limit':
        return { tone: 'warn', text: '接続できません: 本日の枠が上限です' };
      case 'daily-limit-closed':
        return { tone: 'warn', text: '切断: 本日の枠が上限になりました' };
      case 'idle':
        return { tone: 'warn', text: '切断: 操作が無いため' };
      case 'session-limit':
        return { tone: 'warn', text: '切断: 接続の継続時間の上限' };
      case 'protocol':
      case 'connect-failed':
        return { tone: 'err', text: '切断: 通信に失敗しました' };
      default:
        return { tone: 'warn', text: '切断しました' };
    }
  }
  if (snapshot.state === 'reconnecting') {
    return {
      tone: 'warn',
      text: '再接続中 (編集は残り、つながると同期します)',
    };
  }
  if (snapshot.state === 'connecting') {
    return { tone: 'busy', text: '接続中…' };
  }
  if (!snapshot.synced) {
    return { tone: 'busy', text: '同期中…' };
  }
  return { tone: 'ok', text: `同期済み · ${peerCount} 人が参加中` };
}

/**
 * 保存の状態のチップを決める。
 *
 * @param snapshot - 接続のスナップショット。
 * @param tracking - 保存の追跡。
 * @param formatTime - 時刻の書式化に使う関数。テストで差し替える。
 * @returns 保存のチップ。出す情報が無い場合は `null`。
 */
export function describeSave(
  snapshot: CollabSnapshot,
  tracking: SaveTracking,
  formatTime: (date: Date) => string = formatClockTime,
): StatusChip | null {
  if (snapshot.state === 'closed') {
    if (snapshot.closeReason === 'document-changed') {
      return tracking.dirty
        ? { tone: 'err', text: '部屋の未保存の編集は、失われました' }
        : null;
    }
    if (snapshot.closeReason === 'document-gone') {
      return { tone: 'err', text: '保存できません: 文書がありません' };
    }
    return null;
  }
  const status = snapshot.status;
  if (status?.type === 'error' && tracking.dirty) {
    switch (status.reason) {
      case 'quota':
        return {
          tone: 'err',
          text: '保存できません: 保存容量の上限を超えています',
        };
      case 'too-large':
        return {
          tone: 'err',
          text: '保存できません: 本文が上限を超えています',
        };
      case 'invalid':
        return {
          tone: 'err',
          text: '保存できません: タイトルまたは概要が不正です',
        };
      default:
        return { tone: 'err', text: '保存に失敗しました。自動で再試行します' };
    }
  }
  if (!snapshot.synced) {
    return tracking.dirty
      ? { tone: 'warn', text: '未保存の編集があります (つながると同期します)' }
      : null;
  }
  if (tracking.dirty) {
    return {
      tone: 'warn',
      text: `未保存の編集があります (編集の約 ${COLLAB_COMMIT_INTERVAL_MS / 1000} 秒後に自動で保存)`,
    };
  }
  return {
    tone: 'ok',
    text: tracking.lastSavedAt
      ? `保存済み ${formatTime(tracking.lastSavedAt)}`
      : '保存済み',
  };
}

/**
 * 保存の失敗の補足を決める。保存のチップの下に出す。
 *
 * @param snapshot - 接続のスナップショット。
 * @param tracking - 保存の追跡。
 * @returns 補足の文。出さない場合は `null`。
 */
export function describeSaveDetail(
  snapshot: CollabSnapshot,
  tracking: SaveTracking,
): string | null {
  const status = snapshot.status;
  if (
    snapshot.state === 'closed' ||
    status?.type !== 'error' ||
    !tracking.dirty
  ) {
    return null;
  }
  switch (status.reason) {
    case 'quota':
      return '不要な文書を削除すると、保存できます。編集した内容は、この画面に残っています。';
    case 'too-large':
      return '本文を短くすると、保存できます。編集した内容は、この画面に残っています。';
    case 'invalid':
      return status.message;
    default:
      return '通信を確かめています。編集した内容は、この画面に残っています。';
  }
}

/** 退出の確認で伝える、未保存の編集の扱い。 */
export interface LeaveNotice {
  /**
   * 続けた場合の未保存の編集の扱い。
   *
   * - `none`: 未保存の編集は無い。
   * - `saving`: 離れる前に保存する。
   * - `room`: 離れた後に、部屋が保存する。
   * - `unsaved`: 保存できず、失われることがある。
   */
  outcome: 'none' | 'saving' | 'room' | 'unsaved';
  /** 確認に出す文。 */
  text: string;
}

/** 切断の後に、部屋がそれまでの編集の保存を試みる終了の理由。 */
const ROOM_SAVES_AFTER_CLOSE: ReadonlySet<CollabCloseReason | null> = new Set([
  'idle',
  'session-limit',
  'daily-limit-closed',
  'unauthorized',
  'room-full',
]);

/**
 * 退出の確認で伝える、未保存の編集の扱いを決める。
 *
 * @param snapshot - 接続のスナップショット。
 * @param isDirty - 未保存の編集があるか。
 * @param canSave - 部屋へ保存を要求できるか。
 * @returns 未保存の編集の扱いと文。
 */
export function describeLeaveNotice(
  snapshot: CollabSnapshot,
  isDirty: boolean,
  canSave: boolean,
): LeaveNotice {
  if (!isDirty) {
    return { outcome: 'none', text: '未保存の編集はありません。' };
  }
  if (canSave) {
    return { outcome: 'saving', text: '未保存の編集は、いま保存します。' };
  }
  if (snapshot.state === 'connected' && snapshot.synced) {
    return {
      outcome: 'room',
      text: '未保存の編集は、この後に自動で保存されます。',
    };
  }
  if (
    snapshot.state === 'closed' &&
    ROOM_SAVES_AFTER_CLOSE.has(snapshot.closeReason)
  ) {
    return {
      outcome: 'room',
      text: '未保存の編集は、部屋が保存を試みます。保存の結果は、文書のページで確かめてください。',
    };
  }
  return {
    outcome: 'unsaved',
    text: '未保存の編集がありますが、いまは保存できません。このまま離れると、失われることがあります。残す場合は、キャンセルして本文をコピーしてください。',
  };
}

/** 画面に出す帯 (バナー)。 */
export interface BannerSpec {
  tone: 'info' | 'warn' | 'err';
  /** 太字の見出し。 */
  title: string;
  /** 見出しに続く説明。 */
  body: string;
  /** 付ける操作。 */
  actions: Array<'restart' | 'restart-latest' | 'copy' | 'edit-page'>;
}

/**
 * 画面に出す帯を決める。
 *
 * @param snapshot - 接続のスナップショット。
 * @param viewOnlyDevice - この端末が閲覧のみ (スマートフォン) か。
 * @param hasContent - 部屋の本文を一度でも受け取ったか。受け取る前の終了では、手元の本文に触れない。既定は `true`。
 * @returns 帯。出さない場合は `null`。
 */
export function describeBanner(
  snapshot: CollabSnapshot,
  viewOnlyDevice: boolean,
  hasContent = true,
): BannerSpec | null {
  if (snapshot.state === 'closed') {
    switch (snapshot.closeReason) {
      case 'unauthorized':
        return {
          tone: 'warn',
          title: '権限を確認できないため、接続が切れました。',
          body: hasContent
            ? 'それまでの編集は、部屋が保存を試みます。再接続すると、権限を確かめ直します。'
            : '再接続すると、権限を確かめ直します。',
          actions: ['restart', 'edit-page'],
        };
      case 'document-changed':
        return {
          tone: 'err',
          title: '文書が、CLI や MCP など別の経路で更新されました。',
          body: '保存していなかった編集は、この部屋から失われました。下に、手元の本文が残っています。',
          actions: ['copy', 'restart-latest'],
        };
      case 'document-gone':
        return {
          tone: 'err',
          title: 'この文書は、削除されたか、編集できない状態です。',
          body: hasContent ? '手元の本文は、コピーして保存できます。' : '',
          actions: hasContent ? ['copy'] : [],
        };
      case 'room-full':
        return {
          tone: 'warn',
          title: 'この文書の同時編集は、参加者の数が上限に達しています。',
          body: '空きができると、入れます。しばらくしてから、再接続してください。',
          actions: ['restart'],
        };
      case 'rooms-full':
        return {
          tone: 'warn',
          title: 'いま、同時編集の部屋が混み合っていて、始められません。',
          body: '同時に動かせる部屋の数に上限があります。しばらくしてから再接続するか、通常の編集画面で編集してください。',
          actions: ['restart', 'edit-page'],
        };
      case 'daily-limit':
        return {
          tone: 'warn',
          title: '本日の同時編集の枠を使い切りました。',
          body: 'UTC の 0 時 (日本時間の 9 時) に戻ります。通常の編集画面は、いつでも使えます。',
          actions: ['restart', 'edit-page'],
        };
      case 'daily-limit-closed':
        return {
          tone: 'warn',
          title: '本日の同時編集の枠を使い切ったため、切断しました。',
          body: 'それまでの編集は、部屋が保存を試みます。念のため、手元の本文をコピーできます。UTC の 0 時 (日本時間の 9 時) に戻ります。続きは、通常の編集画面で編集できます。',
          actions: ['copy', 'edit-page'],
        };
      case 'idle':
        return {
          tone: 'info',
          title: '操作が無かったため、同時編集を切断しました。',
          body: 'それまでの編集は、部屋が保存を試みます。再接続すると、保存の状況を確かめ、続きから編集できます。',
          actions: ['restart'],
        };
      case 'session-limit':
        return {
          tone: 'info',
          title: `同時編集を続けて ${SESSION_LIMIT_HOURS} 時間が経ったため、切断しました。`,
          body: '無料枠を守るための上限です。それまでの編集は、部屋が保存を試みます。再接続すると、保存の状況を確かめ、続きから編集できます。',
          actions: ['restart'],
        };
      case 'protocol':
      case 'connect-failed':
        return {
          tone: 'err',
          title: hasContent
            ? '通信に失敗したため、接続を終了しました。'
            : '通信に失敗したため、同時編集を始められませんでした。',
          body: hasContent
            ? '手元の本文は残っています。再接続を試せます。'
            : '通信の状態を確かめてから、再接続してください。',
          actions: hasContent ? ['copy', 'restart'] : ['restart'],
        };
      default:
        return null;
    }
  }
  if (snapshot.readOnlyReason === 'full') {
    return {
      tone: 'info',
      title: `編集できる人数の上限 (${COLLAB_MAX_EDITORS} 人) に達しているため、閲覧のみで参加しています。`,
      body: '他の人の編集が、画面に反映されます。空きが出たあとに再接続すると、編集できます。',
      actions: ['restart'],
    };
  }
  if (viewOnlyDevice) {
    return {
      tone: 'info',
      title: 'スマートフォンでは、閲覧のみです。',
      body: '他の人の編集が、画面に反映されます。編集するには、パソコンで開いてください。',
      actions: [],
    };
  }
  return null;
}

/**
 * 時刻を、時と分の表記にする。
 *
 * @param date - 書式化する時刻。
 * @returns `HH:MM` 形式の文字列。
 */
export function formatClockTime(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 履歴の保存についての案内。 */
export interface RevisionNotes {
  /** 版が加わる条件など、要点。 */
  headline: string;
  /** 保存容量への影響や、有効にする方法などの注意。無い場合は `null`。 */
  caution: string | null;
}

/**
 * 同時編集を始める前に伝える、履歴の保存についての案内を決める。
 *
 * 同時編集では、「保存」を押したとき、最初に自動で保存されたとき、編集が続く間の一定の間隔ごと、全員が退出したときに、
 * 履歴の保存が有効な文書へ版が加わる。無効な文書では、本文は保存されるが、版は残らない。
 *
 * @param revisionsEnabled - 文書の履歴の保存が有効か。保護された文書など、分からない場合は `null`。
 * @returns 要点と注意。
 */
export function describeRevisionNotes(
  revisionsEnabled: boolean | null,
): RevisionNotes {
  const timing = `「保存」を押したときのほか、最初に自動で保存されたとき、編集が続く間は約 ${REVISION_INTERVAL_MINUTES} 分ごと、全員が退出したときに`;
  if (revisionsEnabled === false) {
    return {
      headline:
        'この文書は、履歴の保存が無効です。本文は保存されますが、過去の版は残らず、「保存」を押しても履歴には加わりません',
      caution:
        '版を残したい場合は、始める前に、文書のページの「⋯」から「履歴の保存を始める」を選んでください',
    };
  }
  const cost = `版は更新前の本文の複製で、1 つあたり最大 ${REVISION_MAX_SIZE_MB}MB です。1 文書に ${MAX_DOCUMENT_REVISIONS} 版まで残り、超えると古い版から消えます。`;
  if (revisionsEnabled === true) {
    return {
      headline: `この文書は、履歴の保存が有効です。${timing}、更新前の本文が版として履歴に加わります`,
      caution: `${cost}長く編集すると、これまでの版が押し出されます。所有者の保存容量にも数えるため、上限に達すると保存できなくなります`,
    };
  }
  return {
    headline: `履歴の保存が有効な文書では、${timing}、版が履歴に加わります。無効な文書では、本文は保存されますが、過去の版は残りません`,
    caution: `${cost}所有者の保存容量にも数えます`,
  };
}
