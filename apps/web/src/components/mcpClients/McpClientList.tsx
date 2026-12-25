import React, { useState } from 'react';
import type { McpOAuthClientItem } from '@patto-md/shared';
import { formatDate } from '../../lib/format/dateTime';
import { TrashIcon } from '../svg/ActionIcons';
import { Button } from '../ui/Button';

/** `McpClientList` の `props` 定義。 */
export interface McpClientListProps {
  /** 発行済みのクライアント。 */
  clients: McpOAuthClientItem[];
  /** 削除する。失敗は呼び出し側が表示する。 */
  onDelete: (id: string) => Promise<void>;
  /** 削除中のクライアントの ID。無ければ `null`。 */
  deletingId: string | null;
}

/** 発行済みのクライアントの一覧。行の中で削除を確認する。 */
export const McpClientList: React.FC<McpClientListProps> = ({
  clients,
  onDelete,
  deletingId,
}) => {
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  if (clients.length === 0) {
    return (
      <p className="text-xs text-fg-subtle">
        発行済みのクライアントはありません。
      </p>
    );
  }

  return (
    <ul className="divide-y divide-line border-y border-line">
      {clients.map((client) => {
        const isConfirming = confirmingId === client.id;
        const isDeleting = deletingId === client.id;

        return (
          <li key={client.id} className="space-y-2 py-3 text-xs">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <p className="font-semibold wrap-break-word text-heading">
                  {client.name}
                </p>
                <p className="font-mono break-all text-fg-muted">{client.id}</p>
                <p className="break-all text-fg-subtle">{client.redirectUri}</p>
                <p className="text-fg-subtle">
                  作成: {formatDate(client.createdAt)}
                </p>
              </div>
              <Button
                variant="secondary"
                onClick={() => setConfirmingId(isConfirming ? null : client.id)}
                disabled={isDeleting}
                aria-expanded={isConfirming}
              >
                <TrashIcon className="size-4" />
                <span>削除</span>
                <span className="sr-only">({client.name})</span>
              </Button>
            </div>

            {isConfirming && (
              <div className="space-y-2 rounded-control border border-danger/40 bg-danger/10 p-3">
                <p className="wrap-break-word text-danger">
                  「{client.name}
                  」を削除しますか?
                  このクライアントIDで接続しているアプリは使えなくなり、元に戻せません。
                </p>
                <div className="flex flex-wrap justify-end gap-2">
                  <Button
                    variant="secondary"
                    autoFocus
                    onClick={(event) => {
                      // ボタンが消えるため、確認を開いた行のボタンへフォーカスを戻す。
                      event.currentTarget
                        .closest('li')
                        ?.querySelector('button')
                        ?.focus();
                      setConfirmingId(null);
                    }}
                    disabled={isDeleting}
                  >
                    キャンセル
                  </Button>
                  <Button
                    variant="danger"
                    onClick={async () => {
                      await onDelete(client.id);
                      // 削除を待つ間に開いた、ほかの行の確認は閉じない。
                      setConfirmingId((current) =>
                        current === client.id ? null : current,
                      );
                    }}
                    // 削除は 1 件ずつにする。処理中の ID は 1 つしか持たないためである。
                    disabled={deletingId !== null}
                  >
                    {isDeleting ? '削除中...' : '削除する'}
                  </Button>
                </div>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
};
