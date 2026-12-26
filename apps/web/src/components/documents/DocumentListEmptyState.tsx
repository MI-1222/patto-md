/**
 * 文書一覧に表示する文書が無いときの案内。
 *
 * @module
 */

import type { ReactNode, Ref } from 'react';
import type { DocumentListExpiry } from '../../lib/documents/listUrl';
import { buttonClass, TOUCH_TARGET_CLASS } from '../ui/classes';
import { SignInButtons } from './SignInButtons';

/** 枠の中の、絞り込みの解除などのボタンのクラス。 */
const EMPTY_ACTION_CLASS = `mt-3 inline-flex items-center px-2 text-xs text-accent hover:underline ${TOUCH_TARGET_CLASS}`;

/** 枠の中の補足のクラス。 */
const EMPTY_NOTE_CLASS = 'mt-1 text-xs text-balance text-fg-subtle';

/** 空の一覧の理由の要素を、呼び出し側へ渡す `props`。 */
interface ReasonRefProps {
  /** 理由の文の参照。操作の後に行が残らない場合に、フォーカスを移すために使う。 */
  reasonRef?: Ref<HTMLParagraphElement>;
}

/** 空の一覧の枠。理由の文の下に、補足と操作を並べる。 */
function EmptyBox({
  reason,
  reasonRef,
  children,
}: ReasonRefProps & { reason: string; children: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-surface border border-dashed border-line px-4 py-10 text-center sm:p-12">
      <p
        ref={reasonRef}
        tabIndex={-1}
        className="text-sm font-medium text-balance text-fg outline-none"
      >
        {reason}
      </p>
      {children}
    </div>
  );
}

/** `DocumentListEmptyState` の `props`。 */
export interface DocumentListEmptyStateProps extends ReasonRefProps {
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
  /** 絞り込み中のフォルダに、子フォルダがあるか。 */
  hasChildFolders: boolean;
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
    return 'タグの条件に一致する文書はありません。';
  }
  if (activeExpiry === 'approaching') {
    return '期限が近い文書はありません。';
  }
  if (activeExpiry === 'grace') {
    return '猶予期間中の文書はありません。';
  }
  if (isFolderActive) {
    return 'このフォルダには、表示できる文書がありません。';
  }
  if (!isMine) {
    return '現在公開されている文書はありません。';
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
    hasChildFolders,
    reasonRef,
    onClearTagFilter,
    onToggleExpiry,
  } = props;
  const isExpiryActive = activeExpiry !== '';
  return (
    <EmptyBox reason={describeEmptyList(props)} reasonRef={reasonRef}>
      {isTagActive ? (
        <button
          type="button"
          onClick={onClearTagFilter}
          className={EMPTY_ACTION_CLASS}
        >
          絞り込みを解除
        </button>
      ) : activeExpiry !== '' ? (
        <button
          type="button"
          onClick={() => onToggleExpiry(activeExpiry)}
          className={EMPTY_ACTION_CLASS}
        >
          絞り込みを解除
        </button>
      ) : isFolderActive ? (
        hasChildFolders && (
          <p className={EMPTY_NOTE_CLASS}>
            {includesDescendants
              ? 'このフォルダにも、下の階層にも、文書がありません。'
              : '子フォルダの文書は、「下の階層も含める」で表示できます。'}
          </p>
        )
      ) : (
        <p className={EMPTY_NOTE_CLASS}>
          {isMine
            ? 'トップページからMarkdownをドロップして公開すると、ここに履歴が表示されます。'
            : 'Markdownファイルをドロップして最初の文書を公開できます。'}
        </p>
      )}
      {isMine && !isFolderActive && !isExpiryActive && (
        <>
          <p className={EMPTY_NOTE_CLASS}>
            {isSignedIn
              ? 'アカウントに保存した文書が表示されます。'
              : '※ 投稿履歴はこのブラウザのローカルストレージに保存されます。端末やブラウザを変更すると表示されません。'}
          </p>
          {!isSignedIn && (
            <div className="mt-4">
              <SignInButtons isCentered />
            </div>
          )}
        </>
      )}
      {!isTagActive && !isFolderActive && !isExpiryActive && (
        <a href="/" className={buttonClass('secondary', 'mt-4')}>
          文書を公開
        </a>
      )}
    </EmptyBox>
  );
}

/** `NoPageItems` の `props`。 */
export interface NoPageItemsProps extends ReasonRefProps {
  /** 1 ページ目へ移る。 */
  onFirstPage: () => void;
}

/**
 * 2 ページ目以降に、表示する文書が無いことを示す。
 * URL のページ番号が範囲を外れた場合などに出し、文書が 1 件も無い場合と区別する。
 *
 * @param props - 1 ページ目へ移る操作。
 */
export function NoPageItems({ reasonRef, onFirstPage }: NoPageItemsProps) {
  return (
    <EmptyBox reason="このページには、文書がありません。" reasonRef={reasonRef}>
      <button
        type="button"
        onClick={onFirstPage}
        className={EMPTY_ACTION_CLASS}
      >
        1ページ目へ戻る
      </button>
    </EmptyBox>
  );
}

/** `NoSearchMatch` の `props`。 */
export interface NoSearchMatchProps extends ReasonRefProps {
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
export function NoSearchMatch({
  query,
  reasonRef,
  onClear,
}: NoSearchMatchProps) {
  return (
    <EmptyBox
      reason="このページには、一致する文書がありません。"
      reasonRef={reasonRef}
    >
      <p className={EMPTY_NOTE_CLASS}>
        「{query}」の絞り込みは、表示中のページだけが対象です。
      </p>
      <button type="button" onClick={onClear} className={EMPTY_ACTION_CLASS}>
        絞り込みを解除
      </button>
    </EmptyBox>
  );
}
