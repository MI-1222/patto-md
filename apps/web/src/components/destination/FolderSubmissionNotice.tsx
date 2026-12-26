import type { FC } from 'react';
import { TOUCH_TARGET_CLASS } from '../ui/classes';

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
 * 投稿を受け付けているフォルダの案内。
 *
 * 投稿された文書は、フォルダ管理者や AI によって整理・統合される場合があることを、利用者へ知らせる。
 * 受け付けていないフォルダでは、何も描画しない。
 *
 * `postHref` を渡すフォルダのページでは、一覧より目立たせないよう、色の面を使わない。
 * 900px 未満では、一覧の前の場所を取らないよう 1 行にする。省いた説明は、リンクの先の公開の画面に出る。
 */
export const FolderSubmissionNotice: FC<FolderSubmissionNoticeProps> = ({
  acceptSubmissions,
  postHref,
}) => {
  if (!acceptSubmissions) return null;

  if (postHref) {
    return (
      <aside
        aria-label="このフォルダへの投稿"
        className="text-xs leading-relaxed text-fg-muted min-[900px]:rounded-surface min-[900px]:border min-[900px]:border-line min-[900px]:p-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-x-3">
          <p>投稿を受け付けています</p>
          <a
            href={postHref}
            className={`inline-flex items-center text-accent underline underline-offset-2 ${TOUCH_TARGET_CLASS}`}
          >
            このフォルダへ投稿
          </a>
        </div>
        <p className="mt-1 hidden text-fg-subtle min-[900px]:block">
          このフォルダへの投稿は、フォルダ管理者およびAIによって整理・統合される場合があります。
        </p>
      </aside>
    );
  }

  return (
    <aside
      aria-label="このフォルダへの投稿"
      className="rounded-lg border border-success/40 bg-success/10 p-3 text-xs leading-relaxed text-neutral-300"
    >
      <p className="font-medium text-emerald-300">投稿を受け付けています</p>
      <p className="mt-1 text-neutral-400">
        このフォルダへの投稿は、フォルダ管理者およびAIによって整理・統合される場合があります。
      </p>
    </aside>
  );
};
