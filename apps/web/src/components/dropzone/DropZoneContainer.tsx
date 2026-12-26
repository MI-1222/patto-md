import {
  lazy,
  Suspense,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from 'react';
import { getApiBaseUrl } from '../../lib/api/client';
import { fetchCurrentUserShared } from '../../lib/api/sharedSessionRequests';
import { useFocusRequest } from '../../lib/ui/useFocusRequest';
import { useFileDrop } from './files/useFileDrop';
import { useMarkdownReconcile } from './files/useMarkdownReconcile';
import { useDocumentPublish } from './useDocumentPublish';
import { useSiteConfig } from './useSiteConfig';
import { AuthErrorNotice } from './notices/AuthErrorNotice';
import { LoginRequiredNotice } from './notices/LoginRequiredNotice';
import { EditRestrictionNotice } from './notices/EditRestrictionNotice';
import { AnonymousUploadWarning } from './notices/AnonymousUploadWarning';
import { DropZone } from './files/DropZone';
import { SelectedFileList } from './files/SelectedFileList';
import { MissingAssetsModal } from './files/MissingAssetsModal';
import { PublishDestinationFields } from '../destination/PublishDestinationFields';
import { describeDestinationOpenReason } from './destinationOpenReason';
import { usePublishDestination } from '../destination/usePublishDestination';

/** フォルダの作成のモーダル。「作る」を押すまで使わないため、開いたときに読み込む。 */
const FolderCreateModal = lazy(() =>
  import('../folders/manage/FolderCreateModal').then((module) => ({
    default: module.FolderCreateModal,
  })),
);

/**
 * 作成画面全体のファイル受付と状態管理を担うコンテナコンポーネント。
 *
 * React アイランドとして動作する。
 * 無期限の公開はログインした利用者に限るため、ログインを確かめられた場合だけ無期限を選べるようにする。
 * 運用者が匿名の公開を禁止している場合は、ログインしていない利用者に、ログインの案内を出して公開を止める。
 * 一般のアップロードを許可している場合は、悪質な文書を削除することがあると、赤い小さな文字で知らせる。
 * 運用者が公開を指定のフォルダの中に限っている場合は、そのフォルダを案内し、投稿先を選ぶまで公開を止める。
 * 投稿先のフォルダは、この画面から作れる。作った後はページを移らず、投稿先に加えて選ぶ (選んだファイルを保つため)。
 * ファイルを選んだ後にページを離れる操作 (ログインやフォルダのリンクを含む) をすると、ブラウザの確認を出す。
 *
 * ファイルを受け付けてから公開するまでの流れは次のとおりである。
 *
 * ```mermaid
 * flowchart TD
 *   Drop["ファイルのドロップか選択<br>（useFileDrop）"] --> Rec["本文の解析と画像の照合<br>（useMarkdownReconcile）"]
 *   Rec --> Missing{"未解決の画像があるか"}
 *   Missing -- ある --> Fix["ファイルの追加か候補の選択"]
 *   Fix --> Rec
 *   Missing -- "ない、またはリンク切れに同意" --> Form{"公開の条件を満たすか<br>（PublishForm）"}
 *   Form -- いいえ --> Reason["理由を表示し、<br>公開を受け付けない"]
 *   Form -- はい --> Publish["公開パイプラインを実行<br>（useDocumentPublish）"]
 *   Publish -- 失敗 --> Failed["エラーを表示<br>（ファイルは残る）"]
 *   Failed -. もう一度公開する .-> Form
 *   Publish -- 成功 --> Save["トークンと文書の ID を保存し、<br>閲覧ページへ移動"]
 * ```
 *
 * @returns 作成画面のUIコンテナ。
 */
export function DropZoneContainer() {
  const {
    isDragOver,
    parsedFiles,
    handleDragEnter,
    handleDragLeave,
    handleDragOver,
    handleDrop,
    handleFileInputChange,
    handleAppendDrop,
    handleAppendFileInputChange,
    removeAssetFile,
    selectMarkdownFile,
    resetFiles,
  } = useFileDrop();

  /** 同名のファイルが複数ある参照で、利用者が選んだ候補 (キー: `cleanPath`、値: `relativePath`)。 */
  const [candidateSelections, setCandidateSelections] = useState<
    ReadonlyMap<string, string>
  >(() => new Map());
  /** 選択を行った本文の Markdown。ファイルを選び直して本文が変わったら、選択を消す。 */
  const [selectionMarkdownFile, setSelectionMarkdownFile] = useState(
    parsedFiles.markdownFile,
  );
  if (selectionMarkdownFile !== parsedFiles.markdownFile) {
    setSelectionMarkdownFile(parsedFiles.markdownFile);
    setCandidateSelections(new Map());
  }

  const {
    parseResult,
    markdownContent,
    reconciliation,
    previewUrlMap,
    isResolving,
    hasParseFailed,
    hasEmptyContent,
    isReadyToPublish,
  } = useMarkdownReconcile(parsedFiles, candidateSelections);

  /** 読み込んだファイルがあるか。一覧を出すかはこれだけで決め、ドラッグ中も変えない。 */
  const isReady =
    parsedFiles.markdownFile !== null || parsedFiles.assetFiles.size > 0;

  const {
    status: publishStatus,
    progressMessage,
    progressPercent,
    errorMessage: publishErrorMessage,
    isPublishing,
    publish,
    resetPublishState,
  } = useDocumentPublish({ hasSelectedFiles: isReady });

  const [isMissingModalOpen, setIsMissingModalOpen] = useState(false);

  const dropZoneRef = useRef<HTMLDivElement>(null);
  /** 「受け付けた内容」の見出し。 */
  const headingRef = useRef<HTMLHeadingElement>(null);
  const requestFocus = useFocusRequest();

  // 解決してモーダルが閉じると、開いたボタンも消えてフォーカスの戻し先が無くなるため、見出しへ移す。
  useEffect(() => {
    if (!isMissingModalOpen) {
      return undefined;
    }
    return () => requestFocus(() => headingRef.current);
  }, [isMissingModalOpen, requestFocus]);

  /**
   * ログインしているか。確かめる前は `null`。
   * 確かめられなかった場合 (API の障害など) は、未ログインとして `false` にする。
   */
  const [isSignedIn, setIsSignedIn] = useState<boolean | null>(null);
  useEffect(() => {
    let isActive = true;
    fetchCurrentUserShared()
      .then((user) => user !== null)
      .catch((error) => {
        console.warn('ログイン状態の取得に失敗。未ログインとして扱う。', error);
        return false;
      })
      .then((signedIn) => {
        if (isActive) {
          setIsSignedIn(signedIn);
        }
      });
    return () => {
      isActive = false;
    };
  }, []);

  /** 運用者が設定した、サイト設定。確かめる前は `null`。 */
  const siteConfig = useSiteConfig();
  /** ログインしていない利用者が公開できるか。確かめる前は `null`。 */
  const allowAnonymousUpload = siteConfig?.allowAnonymousUpload ?? null;
  /** 公開と編集を許可しているフォルダの slug。制限していない場合と確かめる前は `null`。 */
  const editProtectedFolders = siteConfig?.editProtectedFolders ?? null;
  /** ログインしていない利用者の公開が禁止されていて、いまの利用者がその対象か。 */
  const isLoginRequired =
    allowAnonymousUpload === false && isSignedIn === false;

  /** 一般のアップロードを許可していると確かめられたか。確かめられない間は注意書きを出さない。 */
  const isAnonymousUploadAllowed = allowAnonymousUpload === true;

  const destination = usePublishDestination(isSignedIn);
  /** 投稿先のフォルダの作成のモーダルを開いているか。 */
  const [isCreateFolderOpen, setIsCreateFolderOpen] = useState(false);

  /** 公開を指定のフォルダの中に限っていて、投稿先のフォルダをまだ選んでいないか。 */
  const isFolderRequiredButMissing =
    editProtectedFolders !== null && !destination.selectedFolder;

  const missingAssets = reconciliation?.missing || [];

  // 候補の選択や追加で未解決の画像が無くなったら、モーダルを閉じる。
  if (isMissingModalOpen && reconciliation && missingAssets.length === 0) {
    setIsMissingModalOpen(false);
  }

  /** 候補から選んだファイルを、参照のパスに対応付ける。同じ選択では照合をやり直さない。 */
  const handleSelectCandidate = (cleanPath: string, relativePath: string) => {
    setCandidateSelections((prev) =>
      prev.get(cleanPath) === relativePath
        ? prev
        : new Map(prev).set(cleanPath, relativePath),
    );
  };

  /** 参照のパスの選択を取り消し、候補を選び直せるようにする。 */
  const handleClearCandidateSelection = (cleanPath: string) => {
    setCandidateSelections((prev) => {
      if (!prev.has(cleanPath)) {
        return prev;
      }
      const next = new Map(prev);
      next.delete(cleanPath);
      return next;
    });
  };

  /** 添付を外す。外したファイルを選んでいた選択も消し、足し直したときに選び直せるようにする。 */
  const handleRemoveAsset = (relativePath: string) => {
    removeAssetFile(relativePath);
    setCandidateSelections((prev) => {
      const next = new Map(
        Array.from(prev).filter(([, selected]) => selected !== relativePath),
      );
      return next.size === prev.size ? prev : next;
    });
  };

  const handleReset = () => {
    resetPublishState();
    resetFiles();
  };

  /**
   * 公開の後に「戻る」で保存されたページが復元された場合は、最初の画面に戻す。
   * 復元したページは公開の成功後のままで、操作を受け付けないため。
   */
  const resetIfRestoredAfterPublish = useEffectEvent(
    (event: PageTransitionEvent) => {
      if (event.persisted && publishStatus === 'completed') {
        handleReset();
      }
    },
  );
  useEffect(() => {
    const handlePageShow = (event: PageTransitionEvent) =>
      resetIfRestoredAfterPublish(event);
    window.addEventListener('pageshow', handlePageShow);
    return () => window.removeEventListener('pageshow', handlePageShow);
  }, []);

  return (
    // 内容の幅は、選ぶ前は狭くし、選んだ後は一覧とヘッダーにそろえる。
    <div
      className={`mx-auto w-full px-4 sm:px-6 ${isReady ? 'max-w-5xl' : 'max-w-160'}`}
    >
      <AuthErrorNotice />
      {isLoginRequired && <LoginRequiredNotice />}
      {editProtectedFolders !== null && (
        <EditRestrictionNotice slugs={editProtectedFolders} />
      )}
      {!isReady && (
        <p className="mb-4 text-sm leading-relaxed text-fg-muted">
          ローカルのMarkdownファイルと添付画像をドラッグ&ドロップするだけ。数秒でパーマリンクを発行し、DiscordやWebへ手軽に展開できます。
        </p>
      )}
      {!isReady &&
        (destination.selectedFolder || destination.referenceError) && (
          <div
            className="mb-4 space-y-1 text-center text-xs"
            aria-live="polite"
          >
            {destination.selectedFolder && (
              <p className="text-emerald-300">
                投稿先のフォルダ: {destination.selectedFolder.label}
                <span className="text-fg-subtle">
                  {' '}
                  (ファイルを選ぶと変更できます)
                </span>
              </p>
            )}
            {destination.referenceError && (
              <p className="text-red-400">
                {destination.referenceError.message}
              </p>
            )}
          </div>
        )}
      {!isReady ? (
        <>
          <DropZone
            isDragOver={isDragOver}
            onDragEnter={handleDragEnter}
            onDragLeave={handleDragLeave}
            onDragOver={handleDragOver}
            onDrop={async (e) => {
              await handleDrop(e);
              requestFocus(() => headingRef.current);
            }}
            onFileInputChange={(e) => {
              handleFileInputChange(e);
              requestFocus(() => headingRef.current);
            }}
            areaRef={dropZoneRef}
          />
          {isAnonymousUploadAllowed && (
            <AnonymousUploadWarning className="mt-3 text-center" />
          )}
        </>
      ) : (
        <SelectedFileList
          parsedFiles={parsedFiles}
          reconciliation={reconciliation}
          previewUrlMap={previewUrlMap}
          ast={parseResult?.ast || null}
          title={parseResult?.title || null}
          nonImageNotations={parseResult?.nonImageNotations ?? []}
          hostedAssetUrls={parseResult?.hostedAssetUrls ?? []}
          isResolving={isResolving}
          hasParseFailed={hasParseFailed}
          hasEmptyContent={hasEmptyContent}
          isReadyToPublish={isReadyToPublish}
          isPublishing={isPublishing}
          progressMessage={progressMessage}
          progressPercent={progressPercent}
          publishErrorMessage={publishErrorMessage}
          canSelectNeverExpiration={isSignedIn ?? undefined}
          isLoginRequiredToPublish={isLoginRequired}
          isFolderRequiredToPublish={isFolderRequiredButMissing}
          isDestinationRequired={editProtectedFolders !== null}
          showAnonymousUploadWarning={isAnonymousUploadAllowed}
          destinationFields={
            <PublishDestinationFields
              destination={destination}
              isSignedIn={isSignedIn}
              disabled={isPublishing}
              legend="フォルダとタグ"
              onCreateFolder={() => setIsCreateFolderOpen(true)}
            />
          }
          destinationOpenReason={describeDestinationOpenReason({
            hasFolder: Boolean(destination.selectedFolder),
            isPending: destination.isPending,
            tagCount: destination.tags.length,
            referenceErrorMessage: destination.referenceError?.message,
            tagErrorMessage: destination.tagResult.error,
            isFolderRequiredButMissing,
          })}
          appendArea={
            !isPublishing && (
              <DropZone
                compact
                isDragOver={isDragOver}
                onDragEnter={handleDragEnter}
                onDragLeave={handleDragLeave}
                onDragOver={handleDragOver}
                onDrop={handleAppendDrop}
                onFileInputChange={handleAppendFileInputChange}
              />
            )
          }
          isDestinationValid={destination.isValid}
          isDestinationPending={destination.isPending}
          onOpenMissingModal={() => setIsMissingModalOpen(true)}
          onClearCandidateSelection={handleClearCandidateSelection}
          onRemoveAsset={handleRemoveAsset}
          onSelectMarkdownFile={selectMarkdownFile}
          onReset={() => {
            handleReset();
            requestFocus(() => dropZoneRef.current);
          }}
          headingRef={headingRef}
          onPublishClick={async ({
            expiration,
            visibility,
            passcode,
            allowIncompletePublish,
            turnstileToken,
          }) => {
            await publish({
              parsedFiles,
              reconciliation,
              parseResult,
              markdownContent,
              expiration,
              visibility,
              passcode,
              allowIncompletePublish,
              turnstileToken,
              folderId: destination.folderId,
              ogpImageAllowed: !destination.isFolderProtected,
              tags: destination.tags,
            });
          }}
        />
      )}

      {/* 不足画像追加入力モーダル */}
      <MissingAssetsModal
        isOpen={isMissingModalOpen}
        onClose={() => setIsMissingModalOpen(false)}
        missingAssets={missingAssets}
        onAppendDrop={handleAppendDrop}
        onAppendFileInputChange={handleAppendFileInputChange}
        onSelectCandidate={handleSelectCandidate}
      />

      {isCreateFolderOpen && (
        <Suspense
          fallback={
            <p role="status" className="sr-only">
              フォルダの作成画面を読み込んでいます。
            </p>
          }
        >
          <FolderCreateModal
            initialParentId={null}
            apiBaseUrl={getApiBaseUrl()}
            onClose={() => setIsCreateFolderOpen(false)}
            onCreated={(created) => {
              setIsCreateFolderOpen(false);
              destination.addCreatedFolder(created);
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
