/**
 * 同時編集への招待。本文更新用のトークンを付けたリンクを示す。
 *
 * @module
 */

import { useState } from 'react';
import { getDocumentTokens } from '../../lib/storage/tokens';
import { Button } from '../ui/Button';
import { TEXT_INPUT_CLASS } from '../ui/classes';
import { ModalShell, STATIC_MODAL_OVERLAY_CLASS } from '../ui/ModalShell';

/** `InviteModal` の `props`。 */
export interface InviteModalProps {
  /** 文書の ID。 */
  documentId: string;
  /** 閉じる。 */
  onClose: () => void;
}

/**
 * 招待のリンクを示すモーダル。
 *
 * リンクは、この端末に保存された本文更新用のトークンから作る。
 * トークンは、取り消せない。リンクを知る人は誰でも、本文を編集できるため、渡す相手を選ぶよう案内する。
 * この端末にトークンが無い場合 (ログイン中の所有者など) は、リンクを作れないことを伝える。
 *
 * @param props - 文書の ID と、閉じる操作。
 */
export function InviteModal({ documentId, onClose }: InviteModalProps) {
  const [copyResult, setCopyResult] = useState<string | null>(null);

  const modifyToken = getDocumentTokens(documentId)?.modifyToken;
  const inviteUrl = modifyToken
    ? `${window.location.origin}/p/${documentId}/collab#modify_token=${modifyToken}`
    : null;

  const handleCopy = async () => {
    if (!inviteUrl) {
      return;
    }
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopyResult('招待のリンクをコピーしました。');
    } catch {
      setCopyResult(
        'コピーに失敗しました。リンクを選択して、手動でコピーしてください。',
      );
    }
  };

  return (
    <ModalShell
      labelledBy="collab-invite-title"
      onClose={onClose}
      initialFocusSelectors={['[data-close]']}
      className={STATIC_MODAL_OVERLAY_CLASS}
    >
      <div className="max-h-full w-full max-w-lg overflow-y-auto rounded-2xl border border-neutral-800 bg-neutral-900 p-6 shadow-2xl">
        <h2
          id="collab-invite-title"
          className="text-lg font-bold text-neutral-100"
        >
          同時編集に招待する
        </h2>
        {inviteUrl ? (
          <>
            <p className="mt-2 text-sm text-neutral-400">
              このリンクを開いた人は、同時編集に参加できます。
            </p>
            <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-amber-400">
              <li>リンクを知る人は、誰でも、この文書の本文を編集できます</li>
              <li>
                リンクは取り消せません。信頼できる相手にだけ、渡してください
              </li>
            </ul>
            <label
              htmlFor="collab-invite-url"
              className="mt-4 block text-xs font-semibold text-neutral-300"
            >
              招待のリンク
            </label>
            <input
              id="collab-invite-url"
              type="text"
              readOnly
              value={inviteUrl}
              onFocus={(event) => event.currentTarget.select()}
              className={`${TEXT_INPUT_CLASS} mt-1.5 font-mono`}
            />
          </>
        ) : (
          <p className="mt-2 text-sm text-neutral-400">
            この端末には、招待のリンクに使うトークンが保存されていません。
            文書を公開した端末から、招待してください。
          </p>
        )}
        {copyResult && (
          <p role="status" className="mt-2 text-xs text-neutral-400">
            {copyResult}
          </p>
        )}
        <div className="mt-6 flex flex-wrap justify-end gap-2">
          {inviteUrl && (
            <Button variant="primary" onClick={handleCopy}>
              リンクをコピー
            </Button>
          )}
          <Button data-close variant="secondary" onClick={onClose}>
            閉じる
          </Button>
        </div>
      </div>
    </ModalShell>
  );
}
