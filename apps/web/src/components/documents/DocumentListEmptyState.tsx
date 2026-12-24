/**
 * 文書一覧に表示する文書が無いときの案内。
 *
 * @module
 */

import { getApiBaseUrl } from '../../lib/api/client';
import { buildOAuthLoginUrl } from '../../lib/api/oauthLogin';
import type { DocumentListExpiry } from '../../lib/documents/listUrl';

/** 空の一覧の枠のクラス。 */
const EMPTY_BOX_CLASS =
  'flex flex-col items-center justify-center rounded-xl border border-dashed border-neutral-800 bg-neutral-900/20 p-12 text-center';

/** `DocumentListEmptyState` の `props`。 */
export interface DocumentListEmptyStateProps {
  /** 自分の文書のみの一覧か。 */
  isMine: boolean;
  /** ログインしているか。 */
  isSignedIn: boolean;
  /** タグで絞り込んでいるか。 */
  isTagActive: boolean;
  /** 有効な、有効期限の状態での絞り込み。無ければ空。 */
  activeExpiry: DocumentListExpiry;
  /** フォルダで絞り込んでいるか。 */
  isFolderActive: boolean;
  /** 子孫のフォルダも含めているか。 */
  includesDescendants: boolean;
  /** タグの絞り込みを解除する。 */
  onClearTagFilter: () => void;
  /** 有効期限の状態の絞り込みを切り替える。選択中の状態を渡すと解除する。 */
  onToggleExpiry: (expiry: Exclude<DocumentListExpiry, ''>) => void;
}

/**
 * 一覧が空の理由を、絞り込みの状態に応じて表す。
 *
 * @param props - 絞り込みの状態。
 * @returns 見出しの文言。
 */
function describeEmptyList({
  isTagActive,
  activeExpiry,
  isFolderActive,
  isMine,
  isSignedIn,
}: DocumentListEmptyStateProps): string {
  if (isTagActive) {
    return 'タグの条件に一致するドキュメントはありません。';
  }
  if (activeExpiry === 'approaching') {
    return '期限が近いドキュメントはありません。';
  }
  if (activeExpiry === 'grace') {
    return '猶予期間中のドキュメントはありません。';
  }
  if (isFolderActive) {
    return 'このフォルダには、表示できるドキュメントがありません。';
  }
  if (!isMine) {
    return '現在公開されているドキュメントはありません。';
  }
  return isSignedIn
    ? 'あなたの文書はありません。'
    : 'このブラウザから公開された文書はありません。';
}

/**
 * 一覧が空のときに、理由と、次の操作 (絞り込みの解除、ログイン、公開) を示す。
 *
 * @param props - 一覧の対象と絞り込みの状態、操作。
 */
export function DocumentListEmptyState(props: DocumentListEmptyStateProps) {
  const {
    isMine,
    isSignedIn,
    isTagActive,
    activeExpiry,
    isFolderActive,
    includesDescendants,
    onClearTagFilter,
    onToggleExpiry,
  } = props;
  const isExpiryActive = activeExpiry !== '';
  /** ログインの後に戻るパス。 */
  const returnTo =
    typeof window !== 'undefined'
      ? window.location.pathname + window.location.search
      : '';

  return (
    <div className={EMPTY_BOX_CLASS}>
      <p className="text-sm font-medium text-neutral-300">
        {describeEmptyList(props)}
      </p>
      {isTagActive ? (
        <button
          type="button"
          onClick={onClearTagFilter}
          className="mt-3 text-xs text-blue-400 hover:underline"
        >
          絞り込みを解除
        </button>
      ) : activeExpiry !== '' ? (
        <button
          type="button"
          onClick={() => onToggleExpiry(activeExpiry)}
          className="mt-3 text-xs text-blue-400 hover:underline"
        >
          絞り込みを解除
        </button>
      ) : isFolderActive ? (
        <p className="mt-1 text-xs text-neutral-500">
          {includesDescendants
            ? 'このフォルダと、子孫のフォルダのどちらにも文書がありません。'
            : '子フォルダの文書は、「子孫のフォルダも含める」で表示できます。'}
        </p>
      ) : (
        <p className="mt-1 text-xs text-neutral-500">
          {isMine
            ? 'トップページからMarkdownをドロップして公開すると、ここに履歴が表示されます。'
            : 'Markdownファイルをドロップして最初のドキュメントを公開できます。'}
        </p>
      )}
      {isMine && !isFolderActive && !isExpiryActive && (
        <>
          <p className="mt-1 text-xs text-neutral-500">
            {isSignedIn
              ? 'アカウントに保存した文書が表示されます。'
              : '※ 投稿履歴はこのブラウザのローカルストレージに保存されます。端末やブラウザを変更すると表示されません。'}
          </p>
          {!isSignedIn && (
            <div className="mt-4 flex items-center gap-3">
              <a
                href={buildOAuthLoginUrl(getApiBaseUrl(), 'github', returnTo)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-700 bg-neutral-800/80 px-3.5 py-2 text-xs font-medium text-neutral-200 transition-colors hover:bg-neutral-700"
              >
                <span>GitHubでログイン</span>
              </a>
              <a
                href={buildOAuthLoginUrl(getApiBaseUrl(), 'discord', returnTo)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#5865F2]/20 px-3.5 py-2 text-xs font-medium text-[#5865F2] transition-colors hover:bg-[#5865F2]/30"
              >
                <span>Discordでログイン</span>
              </a>
            </div>
          )}
        </>
      )}
      {!isTagActive && !isFolderActive && !isExpiryActive && (
        <a
          href="/"
          className="mt-4 rounded-lg border border-neutral-700 bg-neutral-800/60 px-4 py-2 text-xs font-medium text-neutral-200 transition-colors hover:bg-neutral-800"
        >
          ドキュメントを公開する
        </a>
      )}
    </div>
  );
}

/** `NoSearchMatch` の `props`。 */
export interface NoSearchMatchProps {
  /** 検索欄の文字列。 */
  query: string;
  /** 検索欄を空にする。 */
  onClear: () => void;
}

/**
 * このページ内の絞り込みに、一致する文書が無いことを示す。
 * 絞り込みは取得済みのページだけが対象のため、ほかのページに無いとは書かない。
 *
 * @param props - 検索の文字列と、解除の操作。
 */
export function NoSearchMatch({ query, onClear }: NoSearchMatchProps) {
  return (
    <div className={EMPTY_BOX_CLASS}>
      <p className="text-sm font-medium text-neutral-300">
        このページには、一致する文書がありません。
      </p>
      <p className="mt-1 text-xs text-neutral-500">
        「{query}」の絞り込みは、表示中のページだけが対象です。
      </p>
      <button
        type="button"
        onClick={onClear}
        className="mt-3 text-xs text-blue-400 hover:underline"
      >
        フィルターをクリア
      </button>
    </div>
  );
}
