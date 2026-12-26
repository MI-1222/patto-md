/**
 * このブラウザの記録にあり、アカウントに保存していない文書の案内。
 *
 * @module
 */

import type { Ref } from 'react';
import type { DocumentListItem } from '@patto-md/shared';
import { UserCheckIcon } from '../svg';
import { Button } from '../ui/Button';

/** 題名を並べる件数の上限。超える分は、件数だけを示す。 */
const PREVIEW_COUNT = 5;

/** `UnclaimedBanner` の `props`。 */
export interface UnclaimedBannerProps {
  /** 未保存の文書。 */
  documents: DocumentListItem[];
  /** アカウントへの統合の処理中か。 */
  isClaiming: boolean;
  /** すべての文書を、アカウントに保存する。 */
  onClaimAll: () => void;
  /** 保存のボタンの参照。失敗の後に、フォーカスを戻すために使う。 */
  buttonRef?: Ref<HTMLButtonElement>;
}

/**
 * 未保存の文書の件数と題名を示し、まとめてアカウントに保存させる。
 *
 * @param props - 文書と、操作。
 */
export function UnclaimedBanner({
  documents,
  isClaiming,
  onClaimAll,
  buttonRef,
}: UnclaimedBannerProps) {
  return (
    <div className="rounded-surface border border-accent/40 bg-accent/10 p-4 sm:p-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 rounded-control bg-accent/20 p-2 text-accent max-sm:hidden">
            <UserCheckIcon className="size-5" />
          </div>
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-heading">
              この端末で作成された未保存の文書 ({documents.length}件)
            </h2>
            <p className="text-xs text-fg-muted">
              アカウントに保存すると、ほかの端末からも管理できます。
            </p>
            <div className="flex flex-wrap gap-2 pt-1">
              {documents.slice(0, PREVIEW_COUNT).map((doc) => (
                <a
                  key={doc.id}
                  href={`/p/${doc.id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-sm bg-surface px-2 py-0.5 text-xs text-fg transition-colors hover:bg-surface-strong"
                  title={doc.title}
                >
                  <span className="max-w-30 truncate">{doc.title}</span>
                </a>
              ))}
              {documents.length > PREVIEW_COUNT && (
                <span className="self-center text-xs text-fg-muted">
                  他 {documents.length - PREVIEW_COUNT} 件
                </span>
              )}
            </div>
          </div>
        </div>

        <Button
          ref={buttonRef}
          variant="secondary"
          onClick={onClaimAll}
          disabled={isClaiming}
        >
          {isClaiming ? (
            <>
              <span className="size-3 animate-spin rounded-full border-2 border-current border-t-transparent" />
              <span>保存しています...</span>
            </>
          ) : (
            <span>すべてアカウントに保存</span>
          )}
        </Button>
      </div>
    </div>
  );
}
