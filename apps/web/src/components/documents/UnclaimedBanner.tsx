/**
 * このブラウザの記録にあり、アカウントに保存していない文書の案内。
 *
 * @module
 */

import type { DocumentListItem } from '@patto-md/shared';
import { UserCheckIcon } from '../svg';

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
}: UnclaimedBannerProps) {
  return (
    <div className="rounded-xl border border-blue-500/30 bg-blue-500/10 p-4 sm:p-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 rounded-lg bg-blue-500/20 p-2 text-blue-400">
            <UserCheckIcon className="size-5" />
          </div>
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-neutral-100">
              この端末で作成された未保存のドキュメント（
              {documents.length}件）
            </h2>
            <p className="text-xs text-neutral-400">
              このブラウザに保存されている投稿履歴をログイン中のアカウントに統合すると、他端末からも管理できるようになります。
            </p>
            <div className="flex flex-wrap gap-2 pt-1">
              {documents.slice(0, PREVIEW_COUNT).map((doc) => (
                <a
                  key={doc.id}
                  href={`/p/${doc.id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded bg-neutral-900/60 px-2 py-0.5 text-[11px] text-neutral-300 transition-colors hover:bg-neutral-800 hover:text-white"
                  title={doc.title}
                >
                  <span className="max-w-30 truncate">{doc.title}</span>
                </a>
              ))}
              {documents.length > PREVIEW_COUNT && (
                <span className="self-center text-[11px] text-fg-subtle">
                  他 {documents.length - PREVIEW_COUNT} 件
                </span>
              )}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onClaimAll}
          disabled={isClaiming}
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-primary-hover focus:ring-2 focus:ring-blue-400 focus:outline-none disabled:opacity-50"
        >
          {isClaiming ? (
            <>
              <span className="size-3 animate-spin rounded-full border-2 border-white border-t-transparent" />
              <span>アカウントに統合中...</span>
            </>
          ) : (
            <span>すべてアカウントに保存</span>
          )}
        </button>
      </div>
    </div>
  );
}
