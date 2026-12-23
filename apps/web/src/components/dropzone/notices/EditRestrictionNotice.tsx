import { buildPublishHref } from '../../../lib/publish/destination';

/**
 * 運用者の設定で、公開と編集が指定のフォルダの中に限られることを知らせる案内。
 * フォルダごとに、そのフォルダを投稿先にして公開の画面を開くリンクを添える。
 *
 * @param props - 許可しているフォルダ。
 * @param props.slugs - 公開と編集を許可しているフォルダの slug。子孫のフォルダも含めて許可される。
 * @returns 案内の要素。
 */
export function EditRestrictionNotice({ slugs }: { slugs: string[] }) {
  return (
    <div
      role="status"
      className="mb-4 rounded-xl border border-amber-500/30 bg-amber-950/20 px-4 py-3 text-center"
    >
      <p className="text-sm text-amber-200">
        このサイトでは、次のフォルダ (子孫のフォルダを含む)
        の中にだけ、公開と編集ができます。
      </p>
      <ul className="mt-3 flex flex-wrap items-center justify-center gap-2">
        {slugs.map((slug) => (
          <li key={slug}>
            <a
              href={buildPublishHref(slug)}
              className="inline-flex items-center rounded-lg border border-neutral-700 bg-neutral-800/80 px-3 py-1.5 font-mono text-xs text-neutral-200 transition-colors hover:bg-neutral-700"
            >
              {slug}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
