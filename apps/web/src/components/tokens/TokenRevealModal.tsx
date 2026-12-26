import React from 'react';
import type { CreatePatResponse } from '@patto-md/shared';
import { formatDate } from '../../lib/format/dateTime';
import { CopyField } from '../mcpClients/CopyField';
import { CheckIcon } from '../svg/ActionIcons';
import { Button } from '../ui/Button';
import { ModalShell } from '../ui/ModalShell';
import { ClientSetupGuide } from './ClientSetupGuide';
import { WarningSvg } from '../svg';

/** ワンタイム平文トークン表示モーダルの `props` 定義。 */
export interface TokenRevealModalProps {
  /** 発行されたトークン情報(平文トークンを含む)。 */
  token: CreatePatResponse;
  /** モーダルを閉じ、平文Stateを破棄するハンドラー。 */
  onClose: () => void;
}

/**
 * 新規発行成功時に1度だけ平文トークンを表示するモーダルコンポーネント。
 *
 * 誤操作による消失を防ぐため、背景クリックおよびEscキーによるクローズは遮断し、
 * 明示的な「トークンを保存しました(閉じる)」ボタンでのみ閉じる設計とする。
 */
export const TokenRevealModal: React.FC<TokenRevealModalProps> = ({
  token,
  onClose,
}) => {
  return (
    <ModalShell
      labelledBy="reveal-token-title"
      initialFocusSelectors={['#revealed-token-input']}
    >
      {/* 設定ガイドが長くても閉じるボタンが見えるように、中身だけをスクロールさせる。 */}
      <div className="flex max-h-[90vh] w-full max-w-xl flex-col rounded-2xl border border-line-strong bg-surface shadow-2xl">
        <div className="min-h-0 overflow-y-auto p-4 sm:p-6">
          <div className="flex items-center gap-3 border-b border-neutral-800 pb-4">
            <div className="rounded-full bg-emerald-500/10 p-2 text-emerald-400">
              <CheckIcon className="size-5" />
            </div>
            <div>
              <h2
                id="reveal-token-title"
                className="text-base font-bold text-neutral-100"
              >
                パーソナルアクセストークンを発行しました
              </h2>
              <p className="text-xs text-neutral-400">
                トークン名:{' '}
                <span className="font-semibold text-neutral-200">
                  {token.name}
                </span>
              </p>
            </div>
          </div>

          <div className="mt-4 rounded-xl border border-warning/40 bg-warning/10 p-3.5 text-xs text-amber-200">
            <div className="flex items-start gap-2.5">
              <WarningSvg
                fill="currentColor"
                stroke="none"
                className="size-4 shrink-0 text-amber-400"
              />
              <span className="sr-only">注意:</span>
              <div className="space-y-1">
                <strong className="font-semibold text-amber-100">
                  このトークンは二度と表示されません。
                </strong>
                <p className="text-xs leading-relaxed text-amber-200/90">
                  セキュリティ保護のため、データベースには暗号ハッシュのみが保存されています。
                  この画面を閉じると平文トークンを再確認することはできません。今すぐコピーして安全な場所(CLI設定ファイルや環境変数)に保管してください。
                </p>
              </div>
            </div>
          </div>

          <div className="mt-5">
            <CopyField
              id="revealed-token-input"
              label="平文トークン"
              value={token.token}
            />
          </div>

          <div className="mt-4 rounded-lg border border-neutral-800 bg-neutral-950/60 p-3 text-xs text-neutral-400">
            <div className="flex justify-between gap-3">
              <span className="shrink-0">付与した権限:</span>
              <span className="text-right font-mono text-neutral-200">
                {token.scopes.join(', ')}
              </span>
            </div>
            <div className="mt-1 flex justify-between">
              <span>有効期限:</span>
              <span className="text-neutral-200">
                {token.expiresAt ? formatDate(token.expiresAt) : '無期限'}
              </span>
            </div>
          </div>

          <ClientSetupGuide token={token.token} compact />
        </div>
        <div className="flex justify-end border-t border-line p-4 sm:px-6">
          <Button variant="primary" onClick={onClose}>
            トークンを保存しました(閉じる)
          </Button>
        </div>
      </div>
    </ModalShell>
  );
};
