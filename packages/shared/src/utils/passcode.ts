/**
 * パスコードの検証ユーティリティ。
 *
 * @module
 */

import { MAX_PASSCODE_LENGTH, MIN_PASSCODE_LENGTH } from '../constants/auth.ts';

/**
 * パスコードの文字数が、設定できる範囲に収まるかを判定する。
 *
 * 前後の空白を除くかどうかは、呼び出し側が決める。渡された文字列の長さだけを見る。
 *
 * @param passcode - 判定対象のパスコード。
 * @returns `MIN_PASSCODE_LENGTH` 以上 `MAX_PASSCODE_LENGTH` 以下であれば true。
 */
export function isValidPasscodeLength(passcode: string): boolean {
  return (
    passcode.length >= MIN_PASSCODE_LENGTH &&
    passcode.length <= MAX_PASSCODE_LENGTH
  );
}
