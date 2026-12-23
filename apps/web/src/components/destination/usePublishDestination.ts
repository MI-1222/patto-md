import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  parseFolderReference,
  type FolderCreateResponse,
  type FolderListItem,
} from '@patto-md/shared';
import {
  ApiError,
  fetchFolder,
  ProtectedFolderError,
} from '../../lib/api/client';
import { fetchOwnedFolders } from '../../lib/api/folderAdmin';
import {
  buildOwnedDestinationFolders,
  createdFolderToListItem,
  DESTINATION_FOLDER_QUERY_KEY,
  parseTagInput,
  type DestinationFolder,
  type TagInputResult,
} from '../../lib/publish/destination';

/** 自分のフォルダの読み込みの状態。 */
export type OwnedFoldersLoadStatus = 'idle' | 'loading' | 'loaded' | 'error';

/** フォルダの指定が受け付けられなかったときの説明。 */
export interface FolderReferenceError {
  /** 利用者に見せる説明。 */
  message: string;
  /** パスコードの照合のために開くとよい、フォルダのページの slug。保護のフォルダのときだけ付く。 */
  unlockSlug?: string;
}

/** `usePublishDestination` の設定。 */
export interface PublishDestinationOptions {
  /**
   * URL の `?folder=<slug>` を、最初の選択に使うか。公開の画面だけが使う。
   * 既定は `true`。
   */
  readQuery?: boolean;
  /** 最初に選んでおくフォルダの ID。既定は空文字列 (フォルダに入れない)。 */
  initialFolderId?: string;
  /** タグの入力欄の最初の文字列。 */
  initialTagsText?: string;
}

/** `usePublishDestination` の戻り値。 */
export interface PublishDestinationState {
  /** 自分のフォルダの選択肢 (階層の順)。 */
  ownedFolders: DestinationFolder[];
  /** 自分のフォルダの読み込みの状態。 */
  ownedStatus: OwnedFoldersLoadStatus;
  /** 自分のフォルダ以外で、指定して加えた投稿先。無ければ `null`。 */
  extraFolder: DestinationFolder | null;
  /** 選んでいるフォルダの ID。フォルダに入れない場合は空文字列。 */
  selectedFolderId: string;
  /** 選んでいるフォルダ。フォルダに入れない場合は `null`。 */
  selectedFolder: DestinationFolder | null;
  /** フォルダの選択を変える。空文字列でフォルダに入れない。 */
  selectFolder: (folderId: string) => void;
  /** 作成したフォルダを、自分のフォルダの選択肢に加えて選ぶ。一覧は取り直さない。 */
  addCreatedFolder: (created: FolderCreateResponse) => void;
  /** 「ほかのフォルダ」の入力欄の文字列。 */
  referenceInput: string;
  /** 「ほかのフォルダ」の入力欄を書き換える。誤りの表示は消す。 */
  setReferenceInput: (value: string) => void;
  /** 入力欄のフォルダを調べて、投稿先に加えて選ぶ。 */
  addReference: () => Promise<void>;
  /** フォルダを調べている最中か。 */
  isResolvingReference: boolean;
  /** 指定が受け付けられなかったときの説明。 */
  referenceError: FolderReferenceError | null;
  /** タグの入力欄の文字列。 */
  tagsText: string;
  /** タグの入力欄を書き換える。 */
  setTagsText: (value: string) => void;
  /** タグの入力の検査の結果。 */
  tagResult: TagInputResult;
  /** 登録に使うフォルダの ID。フォルダに入れない場合は `undefined`。 */
  folderId: string | undefined;
  /** 選んだフォルダが保護されているか。保護のフォルダの文書には、OGP 画像を付けられない。 */
  isFolderProtected: boolean;
  /** 登録に使うタグ (検査を通ったもの)。 */
  tags: string[];
  /** 投稿先の確認の途中か (URL の指定の解決待ち、またはフォルダの指定の確認中)。 */
  isPending: boolean;
  /** 投稿先の指定が、公開してよい状態か。確認の途中は `false`。 */
  isValid: boolean;
}

/** 自分のフォルダの読み込み中に指定された場合の案内。読み込みが済んだら消す。 */
const OWNED_LOADING_MESSAGE =
  '自分のフォルダを読み込んでいます。少し待ってから、もう一度指定してください。';

/** URL の `folder` の指定を読んだ結果。 */
type FolderQuery =
  /** 指定が無い。 */
  | { kind: 'none' }
  /** 形式が合わない指定。 */
  | { kind: 'invalid' }
  /** 正規の slug。 */
  | { kind: 'slug'; slug: string };

/** フォルダのページの URL の `folder` の指定を読む。 */
function readFolderQuery(): FolderQuery {
  if (typeof window === 'undefined') return { kind: 'none' };
  const value = new URLSearchParams(window.location.search).get(
    DESTINATION_FOLDER_QUERY_KEY,
  );
  if (value === null) return { kind: 'none' };
  const slug = parseFolderReference(value);
  return slug === null ? { kind: 'invalid' } : { kind: 'slug', slug };
}

/**
 * 公開の画面の投稿先 (フォルダとタグ) の状態を管理する。
 *
 * - ログイン中は、自分のフォルダを 1 回取得し、選択肢にする。
 * - 公開の画面で作ったフォルダは、取り直さずに選択肢へ加えて選ぶ。取得の途中に作った場合も、取得の結果で消さない。
 * - URL の `?folder=<slug>` を、最初の選択に使う (フォルダのページの「このフォルダへ投稿」から開いた場合)。
 * - 自分のフォルダ以外は、URL を貼って調べる。投稿を受け付けているフォルダだけを、投稿先にできる。
 * - パスコード保護のフォルダは、フォルダのページでパスコードを照合した後でないと、API が投稿を断る。
 *
 * @param isSignedIn - ログインしているか。確かめる前は `null`。
 * @param apiBaseUrl - 接続先 API のベース URL。
 * @returns 投稿先の状態と操作。
 */
export function usePublishDestination(
  isSignedIn: boolean | null,
  apiBaseUrl?: string,
  options: PublishDestinationOptions = {},
): PublishDestinationState {
  const {
    readQuery = true,
    initialFolderId = '',
    initialTagsText = '',
  } = options;
  /** 取得した自分のフォルダと、この画面で作ったフォルダ。選択肢はここから組み立てる。 */
  const [ownedItems, setOwnedItems] = useState<FolderListItem[]>([]);
  /** この画面で作ったフォルダ。取得の結果に含まれなくても、選択肢に残すために持つ。 */
  const createdItemsRef = useRef<FolderListItem[]>([]);
  const ownedFolders = useMemo(
    () => buildOwnedDestinationFolders(ownedItems),
    [ownedItems],
  );
  const [ownedStatus, setOwnedStatus] =
    useState<OwnedFoldersLoadStatus>('idle');
  const [extraFolder, setExtraFolder] = useState<DestinationFolder | null>(
    null,
  );
  const [selectedFolderId, setSelectedFolderId] = useState(initialFolderId);
  const [referenceInput, setReferenceInputState] = useState('');
  const [isResolvingReference, setIsResolvingReference] = useState(false);
  const [referenceError, setReferenceError] =
    useState<FolderReferenceError | null>(null);
  const [tagsText, setTagsText] = useState(initialTagsText);
  /** URL から読んだ、最初に選ぶフォルダの slug。読み込みが済んだら `null` に戻す。 */
  const [pendingSlug, setPendingSlug] = useState<string | null>(null);
  /** フォルダの確認の世代。利用者が選び直したときに進め、遅れて届いた確認の結果を捨てる。 */
  const resolveGenerationRef = useRef(0);
  /** 「ほかのフォルダ」の入力欄の最新の文字列。確認の完了時に、入力が変わっていないかを確かめる。 */
  const referenceInputRef = useRef('');

  useEffect(() => {
    if (!readQuery) return;
    const query = readFolderQuery();
    if (query.kind === 'slug') {
      setPendingSlug(query.slug);
    } else if (query.kind === 'invalid') {
      setReferenceError({
        message:
          'URLのフォルダの指定が正しくありません。投稿先を選び直してください。',
      });
    }
  }, [readQuery]);

  // 未ログインになったら、描画の途中で前のユーザーのフォルダを捨てる。
  if (isSignedIn === false && ownedStatus !== 'idle') {
    setOwnedItems([]);
    setOwnedStatus('idle');
  }

  useEffect(() => {
    if (!isSignedIn) return;
    let cancelled = false;
    setOwnedStatus('loading');
    /** 読み込み中の案内は、読み込みが済んだら消す。 */
    const clearLoadingNotice = () =>
      setReferenceError((current) =>
        current?.message === OWNED_LOADING_MESSAGE ? null : current,
      );
    fetchOwnedFolders(apiBaseUrl)
      .then((items) => {
        if (cancelled) return;
        const fetchedIds = new Set(items.map((item) => item.id));
        setOwnedItems([
          ...items,
          ...createdItemsRef.current.filter((item) => !fetchedIds.has(item.id)),
        ]);
        setOwnedStatus('loaded');
        clearLoadingNotice();
      })
      .catch((error) => {
        if (cancelled) return;
        console.warn('自分のフォルダの取得に失敗。', error);
        setOwnedItems([...createdItemsRef.current]);
        setOwnedStatus('error');
        clearLoadingNotice();
      });
    return () => {
      cancelled = true;
    };
  }, [isSignedIn, apiBaseUrl]);

  /**
   * slug のフォルダを調べ、投稿先にできれば加えて選ぶ。
   * 自分のフォルダは、取得せずに一覧から選ぶ。
   *
   * 確認の途中で利用者が選び直した場合は、結果を捨てる。
   *
   * @returns 投稿先に選べた場合は `true`。
   */
  const resolveAndSelect = useCallback(
    async (slug: string, owned: readonly DestinationFolder[]) => {
      const generation = ++resolveGenerationRef.current;
      const ownedMatch = owned.find((folder) => folder.slug === slug);
      if (ownedMatch) {
        setIsResolvingReference(false);
        setSelectedFolderId(ownedMatch.id);
        setReferenceError(null);
        return true;
      }
      setIsResolvingReference(true);
      setReferenceError(null);
      try {
        const { data } = await fetchFolder({ slug, baseUrl: apiBaseUrl });
        if (generation !== resolveGenerationRef.current) return false;
        const ownedById = owned.find((folder) => folder.id === data.id);
        if (ownedById) {
          setSelectedFolderId(ownedById.id);
          return true;
        }
        // 自分のフォルダの一覧が使えないときは、所有者かどうかが分からない。
        // 所有者は受付の設定によらず投稿できるため、拒否せず、判断を API に任せる。
        const isOwnershipKnown =
          isSignedIn !== true || ownedStatus === 'loaded';
        if (!data.acceptSubmissions && isOwnershipKnown) {
          setReferenceError({
            message: 'このフォルダは投稿を受け付けていません。',
          });
          return false;
        }
        setExtraFolder({
          id: data.id,
          slug: data.slug,
          title: data.title,
          label: data.title,
          isOwned: false,
          acceptSubmissions: data.acceptSubmissions,
          isProtected: data.isProtected,
        });
        setSelectedFolderId(data.id);
        return true;
      } catch (error) {
        if (generation !== resolveGenerationRef.current) return false;
        if (error instanceof ProtectedFolderError) {
          setReferenceError({
            message: `「${error.folder.title}」はパスコードで保護されています。フォルダのページでパスコードを入力してから、もう一度指定してください。`,
            unlockSlug: error.folder.slug,
          });
        } else if (error instanceof ApiError && error.status === 404) {
          setReferenceError({ message: 'フォルダが見つかりません。' });
        } else {
          setReferenceError({
            message:
              error instanceof Error
                ? error.message
                : 'フォルダの取得に失敗しました。',
          });
        }
        return false;
      } finally {
        if (generation === resolveGenerationRef.current) {
          setIsResolvingReference(false);
        }
      }
    },
    [apiBaseUrl, isSignedIn, ownedStatus],
  );

  // URL の指定は、ログインの確認と、自分のフォルダの読み込みが済んでから、1 回だけ解決する。
  useEffect(() => {
    if (pendingSlug === null || isSignedIn === null) return;
    if (isSignedIn && (ownedStatus === 'idle' || ownedStatus === 'loading')) {
      return;
    }
    setPendingSlug(null);
    const task = resolveAndSelect(pendingSlug, ownedFolders);
    // 確認の開始で進んだ世代。選び直しで古くなった確認の結果には反応しない。
    const generation = resolveGenerationRef.current;
    void task.then((isSelected) => {
      // 失敗したときは、直して指定し直せるよう、その slug を入力欄に入れておく。
      if (
        !isSelected &&
        generation === resolveGenerationRef.current &&
        referenceInputRef.current === ''
      ) {
        referenceInputRef.current = pendingSlug;
        setReferenceInputState(pendingSlug);
      }
    });
  }, [pendingSlug, isSignedIn, ownedStatus, ownedFolders, resolveAndSelect]);

  const setReferenceInput = useCallback((value: string) => {
    referenceInputRef.current = value;
    setReferenceInputState(value);
    setReferenceError(null);
  }, []);

  const addReference = useCallback(async () => {
    if (isResolvingReference) return;
    const submitted = referenceInput;
    const slug = parseFolderReference(submitted);
    if (slug === null) {
      setReferenceError({
        message:
          'フォルダのURL (…/f/名前) か、フォルダの名前 (slug) を入力してください。',
      });
      return;
    }
    // 自分のフォルダの読み込み中は、所有者かどうかを判断できない。
    // 受付なしの他人のフォルダを選ばせないよう、読み込みを待たせる。
    const isOwnershipLoading =
      isSignedIn === null ||
      (isSignedIn && (ownedStatus === 'idle' || ownedStatus === 'loading'));
    if (isOwnershipLoading) {
      setReferenceError({
        message: OWNED_LOADING_MESSAGE,
      });
      return;
    }
    // URL の指定の解決待ちが残っていても、利用者の指定を優先する。
    setPendingSlug(null);
    const isSelected = await resolveAndSelect(slug, ownedFolders);
    // 失敗したときは、直して再実行できるよう入力を残す。確認中に入力を変えていた場合も残す。
    if (isSelected && referenceInputRef.current === submitted) {
      referenceInputRef.current = '';
      setReferenceInputState('');
    }
  }, [
    isSignedIn,
    ownedStatus,
    referenceInput,
    ownedFolders,
    resolveAndSelect,
    isResolvingReference,
  ]);

  const selectFolder = useCallback((folderId: string) => {
    // 確認の途中の結果が、この選択を上書きしないようにする。
    resolveGenerationRef.current += 1;
    setIsResolvingReference(false);
    setPendingSlug(null);
    setSelectedFolderId(folderId);
    setReferenceError(null);
  }, []);

  const addCreatedFolder = useCallback(
    (created: FolderCreateResponse) => {
      const item = createdFolderToListItem(created);
      createdItemsRef.current = [
        ...createdItemsRef.current.filter((folder) => folder.id !== item.id),
        item,
      ];
      setOwnedItems((items) => [
        ...items.filter((folder) => folder.id !== item.id),
        item,
      ]);
      selectFolder(item.id);
    },
    [selectFolder],
  );

  const selectedFolder = useMemo(() => {
    if (selectedFolderId === '') return null;
    return (
      ownedFolders.find((folder) => folder.id === selectedFolderId) ??
      (extraFolder?.id === selectedFolderId ? extraFolder : null)
    );
  }, [selectedFolderId, ownedFolders, extraFolder]);

  const tagResult = useMemo(() => parseTagInput(tagsText), [tagsText]);

  const isPending = isResolvingReference || pendingSlug !== null;

  /** 自分のフォルダに同じものが無い場合だけ、「指定したフォルダ」として見せる。 */
  const visibleExtraFolder =
    extraFolder && !ownedFolders.some((folder) => folder.id === extraFolder.id)
      ? extraFolder
      : null;

  return {
    ownedFolders,
    ownedStatus,
    extraFolder: visibleExtraFolder,
    selectedFolderId,
    selectedFolder,
    selectFolder,
    addCreatedFolder,
    referenceInput,
    setReferenceInput,
    addReference,
    isResolvingReference,
    referenceError,
    tagsText,
    setTagsText,
    tagResult,
    folderId: selectedFolder?.id,
    isFolderProtected: selectedFolder?.isProtected ?? false,
    tags: tagResult.tags,
    isPending,
    isValid: tagResult.error === null && !isPending,
  };
}
