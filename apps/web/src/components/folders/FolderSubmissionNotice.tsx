import type { FC } from 'react';

/** 投稿の受付の案内の `props` 定義。 */
export interface FolderSubmissionNoticeProps {
  /** 選んでいるフォルダが、他のユーザーからの投稿を受け付けているか。 */
  acceptSubmissions: boolean;
  /**
   * 「このフォルダへ投稿」の遷移先。省略した場合は、リンクを出さない。
   * フォルダのページでは、公開の画面へフォルダを引き継ぐ URL を渡す。
   */
  postHref?: string;
}

/**
 * 投稿を受け付けているフォルダの案内。ツリーの下に小さく置く。
 *
 * 投稿された文書は、フォルダ管理者や AI によって整理・統合される場合があることを、利用者へ知らせる。
 * 受け付けていないフォルダでは、何も描画しない。
 */
export const FolderSubmissionNotice: FC<FolderSubmissionNoticeProps> = ({
  acceptSubmissions,
  postHref,
}) => {
  if (!acceptSubmissions) return null;

  return (
    <aside
      aria-label="このフォルダへの投稿"
      className="rounded-lg border border-emerald-800/60 bg-emerald-950/20 p-3 text-xs leading-relaxed text-neutral-300"
    >
      <p className="font-medium text-emerald-300">投稿を受け付けています</p>
      <p className="mt-1 text-neutral-400">
        このフォルダへの投稿は、フォルダ管理者および AI
        によって整理・統合される場合があります。
      </p>
      {postHref && (
        <p className="mt-2">
          <a
            href={postHref}
            className="font-medium text-emerald-300 underline underline-offset-2 hover:text-emerald-200"
          >
            このフォルダへ投稿
          </a>
        </p>
      )}
    </aside>
  );
};
