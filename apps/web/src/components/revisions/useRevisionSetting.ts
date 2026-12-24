/**
 * 文書の履歴の保存の設定と、設定の変更の要求を持つフック。
 *
 * 操作の行 (切り替えの項目) とタブ (確認のモーダルと結果の通知) で同じ状態を共有するため、両方の親で呼ぶ。
 *
 * @module
 */
import { useState } from 'react';

/** 履歴の保存の設定の状態と、その変更の手段。 */
export interface RevisionSetting {
  /** 履歴を保存しているか。 */
  enabled: boolean;
  /** 確認を求めている変更後の設定。求めていないときは `null`。 */
  requestedEnabled: boolean | null;
  /** 変更の確認を求める。`null` を渡すと取り下げる。 */
  onRequestChange: (nextEnabled: boolean | null) => void;
  /** 変更した後の設定を反映する。 */
  onEnabledChange: (enabled: boolean) => void;
}

/**
 * 履歴の保存の設定の状態を作る。
 *
 * @param initialEnabled - 描画の時点での、履歴の保存の設定。
 * @returns 状態と、その変更の手段。
 */
export function useRevisionSetting(initialEnabled: boolean): RevisionSetting {
  const [enabled, setEnabled] = useState(initialEnabled);
  const [requestedEnabled, setRequestedEnabled] = useState<boolean | null>(
    null,
  );
  return {
    enabled,
    requestedEnabled,
    onRequestChange: setRequestedEnabled,
    onEnabledChange: setEnabled,
  };
}
