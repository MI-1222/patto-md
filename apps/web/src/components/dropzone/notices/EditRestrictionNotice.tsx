import { buildPublishHref } from '../../../lib/publish/destination';
import { TOUCH_TARGET_CLASS } from '../../ui/classes';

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
      className="mb-4 rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-center"
    >
      <p className="text-sm text-amber-200">
        このサイトでは、次のフォルダ (下の階層を含む)
        の中にだけ、公開と編集ができます。
      </p>
      <ul className="mt-3 flex flex-wrap items-center justify-center gap-2">
        {slugs.map((slug) => (
          <li key={slug}>
            <a
              href={buildPublishHref(slug)}
              className={`inline-flex items-center rounded-control border border-line-strong bg-surface px-3 py-1.5 font-mono text-xs text-fg transition-colors hover:bg-surface-strong ${TOUCH_TARGET_CLASS}`}
            >
              {slug}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
