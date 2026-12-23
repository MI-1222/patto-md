/**
 * 編集画面の保存の状態遷移。
 *
 * @module
 */

/** 保存の段階。 */
export type SavePhase =
  /** 保存を受け付ける。 */
  | 'idle'
  /** 保存の処理中。更新の競合の、最新の本文の取得を含む。 */
  | 'saving';

/** 保存の状態。 */
export interface SaveState {
  /** 保存の段階。 */
  phase: SavePhase;
  /** 進捗の文言。 */
  progressMessage: string;
  /** 進捗の割合 (0 から 100)。 */
  progressPercent: number;
  /** 保存に失敗した場合などのメッセージ。 */
  errorMessage: string | null;
  /** 前回の保存で見つからなかった、本文の画像のパス。保存を試す前や、未解決が無い場合は `null`。 */
  unresolvedPaths: string[] | null;
  /**
   * 未解決のまま保存することに同意した画像のパス。同意していない場合は `null`。
   * 同意した時点で示していたパスに限って許可し、ほかの画像が未解決なら保存を中止する。
   */
  allowedMissingPaths: ReadonlySet<string> | null;
}

/** 保存の状態を変えるイベント。 */
export type SaveEvent =
  /** 保存の処理を始めた。 */
  | { type: 'started' }
  /** 保存の進捗。`percent` を省くと、割合を保つ。 */
  | { type: 'progressed'; message: string; percent?: number }
  /**
   * 保存を中止した。入力の検査、失敗、認可の拒否、更新の競合のいずれでも送る。
   * 一覧を示さないまま同意が残らないように、未解決の一覧と同意を消す。
   */
  | { type: 'stopped'; errorMessage: string | null }
  /** 本文の画像が見つからず、保存を中止した。同意は、改めて求める。 */
  | { type: 'unresolvedFound'; paths: string[]; errorMessage: string }
  /** 未解決のまま保存することへの同意を変えた。 */
  | { type: 'consentChanged'; allowed: boolean }
  /** 保存の操作の外から、知らせを表示する。 */
  | { type: 'noticed'; message: string };

/** 保存の初期状態。 */
export const INITIAL_SAVE_STATE: SaveState = {
  phase: 'idle',
  progressMessage: '',
  progressPercent: 0,
  errorMessage: null,
  unresolvedPaths: null,
  allowedMissingPaths: null,
};

/**
 * 保存の状態を、イベントに応じて進める。
 *
 * @param state - 現在の状態。
 * @param event - 起きたイベント。
 * @returns 次の状態。受け付けないイベントは、`state` をそのまま返す。
 */
export function saveReducer(state: SaveState, event: SaveEvent): SaveState {
  switch (event.type) {
    case 'started':
      return state.phase === 'idle'
        ? {
            ...state,
            phase: 'saving',
            progressMessage: '更新処理を開始中...',
            progressPercent: 5,
            errorMessage: null,
            unresolvedPaths: null,
          }
        : state;
    case 'progressed':
      return state.phase === 'saving'
        ? {
            ...state,
            progressMessage: event.message,
            progressPercent: event.percent ?? state.progressPercent,
          }
        : state;
    case 'stopped':
      return {
        ...state,
        phase: 'idle',
        errorMessage: event.errorMessage,
        unresolvedPaths: null,
        allowedMissingPaths: null,
      };
    case 'unresolvedFound':
      return state.phase === 'saving'
        ? {
            ...state,
            phase: 'idle',
            errorMessage: event.errorMessage,
            unresolvedPaths: event.paths,
            allowedMissingPaths: null,
          }
        : state;
    case 'consentChanged':
      return state.phase === 'idle'
        ? {
            ...state,
            allowedMissingPaths: event.allowed
              ? new Set(state.unresolvedPaths)
              : null,
          }
        : state;
    case 'noticed':
      return { ...state, errorMessage: event.message };
    default: {
      const unhandled: never = event;
      return unhandled;
    }
  }
}
