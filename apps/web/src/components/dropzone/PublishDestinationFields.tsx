import type { FC } from 'react';
import { MAX_TAGS_PER_DOCUMENT } from '@patto-md/shared';
import { FolderSubmissionNotice } from '../folders/FolderSubmissionNotice';
import { TagSuggestInput } from '../tags/TagSuggestInput';
import { useTagCandidates } from '../tags/useTagCandidates';
import type { PublishDestinationState } from './usePublishDestination';

/** 投稿先の入力欄の `props` 定義。 */
export interface PublishDestinationFieldsProps {
  /** 投稿先の状態と操作 (`usePublishDestination` の戻り値)。 */
  destination: PublishDestinationState;
  /** ログインしているか。確かめる前は `null`。 */
  isSignedIn: boolean | null;
  /** 公開の処理中か。真の間は入力を止める。 */
  disabled?: boolean;
  /** 見出し。既定は「投稿先 (任意)」。 */
  legend?: string;
  /** 「フォルダに入れない」の選択肢の文言。既定は「フォルダに入れない」。 */
  noneLabel?: string;
  /** タグの入力欄の見出し。既定は「タグ:」。 */
  tagsLabel?: string;
  /** タグの入力欄の下の案内。省くと、1 文書に付けられる件数を案内する。 */
  tagsHelp?: string;
  /** タグの候補の取得先 API のベース URL。省略した場合は既定の接続先を使う。 */
  apiBaseUrl?: string;
  /** 「フォルダに入れない」の前に置く、追加の選択肢 (「今のまま」など)。 */
  leadingOptions?: readonly { value: string; label: string }[];
  /**
   * 「新しいフォルダ」を押したときに呼ぶ。渡した場合だけ、ログイン中にボタンを出す。
   * 作成した後の選択は、呼び出し側が `destination.addCreatedFolder` で行う。
   */
  onCreateFolder?: () => void;
}

/** 入力欄の共通のスタイル。 */
const INPUT_CLASS =
  'rounded-lg border border-neutral-700 bg-neutral-900 px-2.5 py-1.5 text-xs text-neutral-200 placeholder:text-neutral-500 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50';

/**
 * 公開の画面の、投稿先 (フォルダとタグ) の入力欄。
 *
 * - フォルダ: 自分のフォルダと、指定して加えた投稿先から選ぶ。何も選ばなければ、フォルダに入れない。
 * - 「新しいフォルダ」: ログイン中に、その場でフォルダを作る (`onCreateFolder` を渡した場合)。
 * - 「ほかのフォルダ」: 投稿を受け付けているフォルダを、URL (または slug) で加える。
 * - タグ: 空白かカンマで区切って入力する。
 * - 投稿を受け付けているフォルダを選んだときは、整理・統合される場合がある旨を案内する。
 */
export const PublishDestinationFields: FC<PublishDestinationFieldsProps> = ({
  destination,
  isSignedIn,
  disabled = false,
  legend = '投稿先 (任意)',
  noneLabel = 'フォルダに入れない',
  tagsLabel = 'タグ:',
  tagsHelp,
  leadingOptions = [],
  apiBaseUrl,
  onCreateFolder,
}) => {
  const {
    ownedFolders,
    ownedStatus,
    extraFolder,
    selectedFolderId,
    selectedFolder,
    selectFolder,
    referenceInput,
    setReferenceInput,
    addReference,
    isResolvingReference,
    referenceError,
    tagsText,
    setTagsText,
    tagResult,
  } = destination;

  // タグの候補は、選んでいるフォルダ (子孫を含む) のタグにする。選んでいなければ、自分の文書のタグ、未ログインは公開の一覧のタグ。
  const tagCandidates = useTagCandidates(
    selectedFolder
      ? { folder: selectedFolder.slug, descendants: true }
      : { mine: isSignedIn === true },
    apiBaseUrl,
  );

  return (
    <fieldset
      className="space-y-3 rounded-lg border border-neutral-800 bg-neutral-900/40 p-3.5"
      disabled={disabled}
    >
      <legend className="px-1 text-xs font-semibold text-neutral-300">
        {legend}
      </legend>

      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <label
          htmlFor="destination-folder-select"
          className="text-xs text-neutral-400"
        >
          フォルダ:
        </label>
        <select
          id="destination-folder-select"
          value={selectedFolderId}
          onChange={(event) => selectFolder(event.target.value)}
          className={`${INPUT_CLASS} max-w-full min-w-48`}
        >
          {leadingOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
          <option value="">{noneLabel}</option>
          {ownedFolders.length > 0 && (
            <optgroup label="自分のフォルダ">
              {ownedFolders.map((folder) => (
                <option key={folder.id} value={folder.id}>
                  {folder.label}
                </option>
              ))}
            </optgroup>
          )}
          {extraFolder && (
            <optgroup label="指定したフォルダ">
              <option value={extraFolder.id}>{extraFolder.label}</option>
            </optgroup>
          )}
        </select>
        {isSignedIn && onCreateFolder && (
          <button
            type="button"
            onClick={onCreateFolder}
            className="rounded-lg border border-neutral-700 px-2.5 py-1.5 text-xs text-neutral-200 transition-colors hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            ＋ 新しいフォルダ
          </button>
        )}
        {isSignedIn && ownedStatus === 'loading' && (
          <span className="text-xs text-neutral-500">読み込み中...</span>
        )}
        {isSignedIn && ownedStatus === 'error' && (
          <span className="text-xs text-amber-400/90">
            自分のフォルダを読み込めませんでした。
          </span>
        )}
        {isSignedIn === false && (
          <span className="text-xs text-neutral-500">
            ログインすると、自分のフォルダを選べます
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <label
          htmlFor="destination-reference-input"
          className="text-xs text-neutral-400"
        >
          ほかのフォルダ:
        </label>
        <input
          id="destination-reference-input"
          type="text"
          value={referenceInput}
          onChange={(event) => setReferenceInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void addReference();
            }
          }}
          placeholder="フォルダのURL (…/f/名前) または名前"
          aria-describedby="destination-reference-help"
          className={`${INPUT_CLASS} w-64 max-w-full`}
        />
        <button
          type="button"
          onClick={() => void addReference()}
          disabled={referenceInput.trim() === '' || isResolvingReference}
          className="rounded-lg border border-neutral-700 px-2.5 py-1.5 text-xs text-neutral-200 transition-colors hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isResolvingReference ? '確認中...' : '加える'}
        </button>
        <p
          id="destination-reference-help"
          className="basis-full text-xs text-neutral-500"
        >
          投稿を受け付けているフォルダを、URLまたは名前 (slug) で指定できます。
        </p>
        {referenceError && (
          <p role="alert" className="basis-full text-xs text-red-400">
            {referenceError.message}
            {referenceError.unlockSlug && (
              <>
                {' '}
                <a
                  href={`/f/${encodeURIComponent(referenceError.unlockSlug)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-blue-400 underline underline-offset-2 hover:text-blue-300"
                >
                  フォルダのページを開く
                </a>
              </>
            )}
          </p>
        )}
      </div>

      {selectedFolder && (
        <FolderSubmissionNotice
          acceptSubmissions={selectedFolder.acceptSubmissions}
        />
      )}

      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <label
            htmlFor="destination-tags-input"
            className="text-xs text-neutral-400"
          >
            {tagsLabel}
          </label>
          <TagSuggestInput
            id="destination-tags-input"
            value={tagsText}
            onChange={setTagsText}
            candidates={tagCandidates.tags}
            onFocusRequest={tagCandidates.request}
            placeholder="空白かカンマで区切る (例: 設計 運用)"
            invalid={tagResult.error !== null}
            describedBy="destination-tags-help"
            className="w-72 max-w-full"
          />
        </div>
        {tagResult.tags.length > 0 && (
          <ul
            aria-label="付けるタグ"
            className="flex flex-wrap gap-1.5 text-xs text-neutral-300"
          >
            {tagResult.tags.map((tag) => (
              <li
                key={tag}
                className="rounded-full border border-neutral-700 px-2 py-0.5"
              >
                {tag}
              </li>
            ))}
          </ul>
        )}
        <p
          id="destination-tags-help"
          role={tagResult.error ? 'alert' : undefined}
          className={`text-xs ${tagResult.error ? 'text-red-400' : 'text-neutral-500'}`}
        >
          {tagResult.error ??
            tagsHelp ??
            `1 文書に ${MAX_TAGS_PER_DOCUMENT} 件まで付けられます。`}
        </p>
      </div>
    </fieldset>
  );
};
