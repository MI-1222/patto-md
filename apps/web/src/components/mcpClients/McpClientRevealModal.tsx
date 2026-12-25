import React, { useId } from 'react';
import type { CreateMcpOAuthClientResponse } from '@patto-md/shared';
import { Button } from '../ui/Button';
import { ModalShell } from '../ui/ModalShell';
import { CopyField } from './CopyField';

/** `McpClientRevealModal` の `props` 定義。 */
export interface McpClientRevealModalProps {
  /** 発行したクライアント。Client Secret を含む。 */
  client: CreateMcpOAuthClientResponse;
  /** モーダルを閉じ、Client Secret を破棄する。 */
  onClose: () => void;
}

/**
 * 発行の直後に、クライアント ID とクライアント シークレットを見せるモーダル。
 *
 * シークレットは再表示できないため、Esc キーと背景のクリックでは閉じない。
 */
export const McpClientRevealModal: React.FC<McpClientRevealModalProps> = ({
  client,
  onClose,
}) => {
  const titleId = useId();
  const firstFieldId = useId();
  const warningId = useId();

  return (
    <ModalShell
      labelledBy={titleId}
      describedBy={warningId}
      initialFocusSelectors={[`[id="${firstFieldId}"]`]}
    >
      <div className="max-h-[90vh] w-full max-w-xl space-y-4 overflow-y-auto rounded-2xl border border-line-strong bg-neutral-900 p-6 shadow-2xl">
        <div>
          <h2 id={titleId} className="text-base font-bold text-heading">
            クライアントを発行しました
          </h2>
          <p className="mt-1 text-xs wrap-break-word text-fg-muted">
            名前: {client.name}
          </p>
        </div>

        <p
          id={warningId}
          className="rounded-control border border-warning/40 bg-warning/10 p-3 text-xs text-warning"
        >
          クライアント
          シークレットは、この画面を閉じると二度と表示されません。Geminiに入力するまで、閉じないでください。
        </p>

        <CopyField id={firstFieldId} label="クライアントID" value={client.id} />
        <CopyField
          label="クライアント シークレット"
          value={client.clientSecret}
        />

        <p className="text-xs leading-relaxed text-fg-muted">
          Geminiの追加画面の「その他の設定」に2つの値を入力して、「次へ」を押してください。
        </p>

        <div className="flex justify-end border-t border-line pt-4">
          <Button variant="secondary" onClick={onClose}>
            閉じる
          </Button>
        </div>
      </div>
    </ModalShell>
  );
};
