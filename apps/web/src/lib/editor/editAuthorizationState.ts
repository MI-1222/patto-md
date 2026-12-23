/**
 * 編集画面の認可の状態遷移。
 *
 * @module
 */

/** 認可の段階。 */
export type EditAuthorizationPhase =
  /** 保存済みのトークンと、所有者かどうかを確認中。 */
  | 'checking'
  /** 編集を許可していない。トークンの手動入力を受け付ける。 */
  | 'needsToken'
  /** トークンで編集を許可した。 */
  | 'grantedByToken'
  /** ログイン中のアカウントが所有者のため、編集を許可した。認可は、セッションの Cookie で行う。 */
  | 'grantedBySession';

/** 手動入力の画面へ戻した理由や、確認の失敗の種類。 */
export type EditAuthorizationNotice =
  'tokenDiscarded' | 'sessionRejected' | 'ownershipCheckFailed';

/** 認可の状態。 */
export interface EditAuthorizationState {
  /** 認可の段階。 */
  phase: EditAuthorizationPhase;
  /** 手動入力の画面で示す案内の種類。案内が無ければ `null`。 */
  notice: EditAuthorizationNotice | null;
  /** 所有者の照会をやり直す回数。無効なトークンを破棄するたびに増える。 */
  recheckCount: number;
}

/** 認可の状態を変えるイベント。 */
export type EditAuthorizationEvent =
  /** 保存済みのトークンがあった。 */
  | 'tokenFound'
  /** 所有者の照会のやり直しを始めた。 */
  | 'recheckStarted'
  /** 照会の結果が、所有者だった。 */
  | 'ownerConfirmed'
  /** 照会の結果が、所有者でなかった。 */
  | 'ownerDenied'
  /** 照会が、通信の失敗や API の障害に終わった。 */
  | 'ownerCheckFailed'
  /** トークンなしの要求が、認可されなかった。 */
  | 'sessionRejected'
  /** 要求に付けたトークンが、無効だった。 */
  | 'tokenRejected'
  /** 手動入力のトークンを受け付けた。 */
  | 'manualTokenAccepted';

/** 認可の初期状態。 */
export const INITIAL_EDIT_AUTHORIZATION: EditAuthorizationState = {
  phase: 'checking',
  notice: null,
  recheckCount: 0,
};

/**
 * 認可の状態を、イベントに応じて進める。
 *
 * 段階 (`phase`) の遷移とイベントを次の図に示す。
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> checking
 *   checking --> grantedByToken : tokenFound
 *   checking --> grantedBySession : ownerConfirmed
 *   checking --> needsToken : ownerDenied、<br>ownerCheckFailed
 *   needsToken --> checking : recheckStarted
 *   needsToken --> grantedByToken : tokenFound、<br>manualTokenAccepted
 *   grantedByToken --> needsToken : tokenRejected、<br>sessionRejected
 *   grantedBySession --> needsToken : tokenRejected、<br>sessionRejected
 * ```
 *
 * `ownerCheckFailed`、`sessionRejected`、`tokenRejected` は、手動入力の画面で示す案内 (`notice`) を設定する。
 * `tokenRejected` は、所有者の照会をやり直す回数 (`recheckCount`) も増やす。
 *
 * @param state - 現在の状態。
 * @param event - 起きたイベント。
 * @returns 次の状態。受け付けないイベントは、`state` をそのまま返す。
 */
export function editAuthorizationReducer(
  state: EditAuthorizationState,
  event: EditAuthorizationEvent,
): EditAuthorizationState {
  const isGranted =
    state.phase === 'grantedByToken' || state.phase === 'grantedBySession';

  switch (event) {
    case 'tokenFound':
      return isGranted ? state : { ...state, phase: 'grantedByToken' };
    case 'recheckStarted':
      return state.phase === 'needsToken'
        ? { ...state, phase: 'checking' }
        : state;
    case 'ownerConfirmed':
      return state.phase === 'checking'
        ? { ...state, phase: 'grantedBySession', notice: null }
        : state;
    case 'ownerDenied':
      return state.phase === 'checking'
        ? { ...state, phase: 'needsToken' }
        : state;
    case 'ownerCheckFailed':
      return state.phase === 'checking'
        ? { ...state, phase: 'needsToken', notice: 'ownershipCheckFailed' }
        : state;
    case 'sessionRejected':
      return isGranted
        ? { ...state, phase: 'needsToken', notice: 'sessionRejected' }
        : state;
    case 'tokenRejected':
      return isGranted
        ? {
            phase: 'needsToken',
            notice: 'tokenDiscarded',
            recheckCount: state.recheckCount + 1,
          }
        : state;
    case 'manualTokenAccepted':
      return state.phase === 'needsToken'
        ? { ...state, phase: 'grantedByToken', notice: null }
        : state;
    default: {
      const unhandled: never = event;
      return unhandled;
    }
  }
}
