import {
  useState,
  useReducer,
  useRef,
  useCallback,
  type CSSProperties,
  type FC,
} from 'react';
import { flushSync } from 'react-dom';
import { COLLAB_ACTIVE_MESSAGE, type DocumentResponse } from '@patto-md/shared';
import { MAX_TITLE_LENGTH } from '@patto-md/shared';
import { getDocumentTokens } from '../../lib/storage';
import { isDocumentModifiedError } from '../../lib/api';
import { isTokenRejectedError } from '../../lib/api/errors';
import {
  executeUpdatePipeline,
  type ExistingAttachmentItem,
  UnreferencedImagesError,
  UnresolvedImagesError,
} from '../../lib/api/pipeline/update';
import { useNarrowLayout } from '../../lib/collab/useViewOnlyDevice';
import { INITIAL_SAVE_STATE, saveReducer } from '../../lib/editor/saveState';
import {
  PREVIEW_ARTICLE_CLASS,
  useMarkdownPreview,
} from '../../lib/ui/useMarkdownPreview';
import { getProgressBarFillStyle } from '../../lib/ui/progressBar';
import { useBeforeUnloadGuard } from '../../lib/ui/useBeforeUnloadGuard';
import { TurnstileWidget } from '../turnstile';
import { useTurnstileToken } from '../turnstile/useTurnstileToken';
import { EditIcon, CloudUploadSvg } from '../svg';
import { assignUniqueFileNames } from '../../lib/editor/uniqueFileNames';
import { buildImageMarkdown } from '../../lib/editor/imageMarkdown';
import { UpdateConflictPanel } from './UpdateConflictPanel';
import { ManualTokenGate } from './ManualTokenGate';
import { useEditAuthorization } from './useEditAuthorization';
import { AttachmentList } from './AttachmentList';
import {
  useUpdateConflict,
  type ConflictResolution,
} from './useUpdateConflict';

/** 無効なトークンを破棄した後に、所有者として編集を続けられる場合に、編集画面で表示する案内。 */
const TOKEN_REPLACED_BY_SESSION_NOTICE =
  '保存済みのトークンが無効でした。ログイン中のアカウントで編集を続けます。内容は保存されていないため、もう一度保存してください。';

/** 衝突の印が残ったまま保存しようとしたときの案内。 */
const CONFLICT_MARKERS_REMAIN_MESSAGE =
  '本文に、衝突の印 (<<<<<<<、=======、>>>>>>> の行) が残っています。どちらの内容を残すかを決めて、印の行を消してから、保存してください。';

/** `DocumentEditContainer` コンポーネントのプロパティ定義。 */
export interface DocumentEditContainerProps {
  /**
   * サーバーサイドで取得されたドキュメント初期データ。
   *
   * パスコード保護の文書は、サーバーが編集トークンを持たないため、本文と添付が伏せられた状態(`isProtected`)で渡される。
   * その場合は、クライアントで編集トークンを付けて再取得した実体を、編集の初期状態とする。
   */
  initialDocument: DocumentResponse;
  /** Cloudflare Turnstile サイトキー。 */
  turnstileSiteKey: string;
  /** APIベースURL。 */
  apiBaseUrl?: string;
}

/**
 * ドキュメント編集画面の統合コンテナコンポーネント。
 *
 * 認可の確認 (保持しているトークン、またはログイン中の所有者)、タイトルと Markdown の本文の編集、
 * 新規画像の追加、リアルタイムプレビュー、更新パイプラインの実行をまとめて扱う。
 * 編集の開始後に文書が更新されたために保存を断られた場合は、最新の本文との統合の方法を選ばせる。
 *
 * 保存の流れは次のとおりである。中止や失敗の後も、編集中の内容は残る。
 *
 * ```mermaid
 * flowchart TD
 *   Start["保存の操作"] --> Check{"題名と本文があり、<br>衝突の印が残っていないか"}
 *   Check -- いいえ --> Stop["理由を表示して中止"]
 *   Check -- はい --> Auth{"edit か modify のトークンがあるか、<br>ログイン中の所有者か"}
 *   Auth -- いいえ --> Stop
 *   Auth -- はい --> Run["更新パイプラインを実行<br>（executeUpdatePipeline）"]
 *   Run -- 成功 --> View["閲覧ページへ移動"]
 *   Run -- "編集の開始後に更新されていた" --> Fetch["最新の本文を取得"]
 *   Run -- トークンの拒否 --> Reauth["認可の確認へ戻る"]
 *   Run -- 見つからない画像 --> Consent["一覧を表示して中止"]
 *   Run -- "参照していない画像、<br>そのほかの失敗" --> Stop
 *   Fetch -- 成功 --> Panel["統合の方法を選ぶパネル"]
 *   Fetch -- 失敗 --> Stop
 *   Consent -. 同意して保存し直す .-> Start
 *   Panel -. 選んでから保存し直す .-> Start
 * ```
 */
export const DocumentEditContainer: FC<DocumentEditContainerProps> = ({
  initialDocument,
  turnstileSiteKey,
  apiBaseUrl,
}) => {
  /** 未保存変更の判定の基準となる文書。保護文書では、再取得した実体に置き換わる。 */
  const [baseDocument, setBaseDocument] =
    useState<DocumentResponse>(initialDocument);
  const [title, setTitle] = useState<string>(initialDocument.title);
  const [markdownContent, setMarkdownContent] = useState<string>(
    initialDocument.content,
  );
  const [existingAttachments, setExistingAttachments] = useState<
    ExistingAttachmentItem[]
  >(initialDocument.attachments);
  const [newFiles, setNewFiles] = useState<File[]>([]);
  const [activeTab, setActiveTab] = useState<'edit' | 'preview'>('edit');

  const [
    {
      phase: savePhase,
      progressMessage,
      progressPercent,
      errorMessage,
      unresolvedPaths,
      allowedMissingPaths,
    },
    dispatchSave,
  ] = useReducer(saveReducer, INITIAL_SAVE_STATE);
  const isSubmitting = savePhase === 'saving';
  // 保存で使うトークンは使い捨てのため、保存の開始時に取り出して、ウィジェットをリセットする。
  const {
    token: turnstileToken,
    failed: isTurnstileFailed,
    widgetProps: turnstileProps,
    take: takeTurnstileToken,
  } = useTurnstileToken();
  /** ボット検証のトークンの発行を待っているか。発行されるまで保存を受け付けない。 */
  const isAwaitingVerification = Boolean(turnstileSiteKey) && !turnstileToken;
  const fileInputRef = useRef<HTMLInputElement>(null);
  /** 本文の入力欄への参照。統合の方法を選んだ後に、フォーカスを戻す。 */
  const markdownTextareaRef = useRef<HTMLTextAreaElement>(null);
  /** 本文の入力欄の高さ。測る前は `null`。 */
  const [editorHeight, setEditorHeight] = useState<number | null>(null);
  /**
   * 本文の入力欄を参照し、高さを追う。利用者が入力欄の高さを変えても、プレビューをそろえる。
   * 狭い画面の「プレビュー」のタブでは入力欄が非表示で高さが 0 になるため、その値は使わない。
   */
  const attachTextarea = useCallback((element: HTMLTextAreaElement | null) => {
    markdownTextareaRef.current = element;
    if (!element || typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const observer = new ResizeObserver(() => {
      if (element.offsetHeight > 0) {
        setEditorHeight(element.offsetHeight);
      }
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      markdownTextareaRef.current = null;
    };
  }, []);
  /** 保存を押した回数。押すたびにエラーの表示を作り直し、見える位置へ移して読み上げさせる。 */
  const [saveAttempt, setSaveAttempt] = useState(0);

  /**
   * 保存の結果の表示が現れたら、見える位置まで移す。固定した保存のボタンは、
   * 画面の上の表示が見えない位置からも押せるためである。
   */
  const scrollToFeedback = useCallback((element: HTMLElement | null) => {
    element?.scrollIntoView?.({ block: 'nearest' });
  }, []);
  const {
    conflict,
    isOpening: isOpeningConflict,
    mergeNotice,
    hasUnresolvedConflict,
    open: openUpdateConflict,
    resolve: resolveUpdateConflict,
    close: closeUpdateConflict,
    dismiss: dismissUpdateConflict,
  } = useUpdateConflict({
    documentId: initialDocument.id,
    apiBaseUrl,
    markdownContent,
  });

  /**
   * 編集を止めているか。
   * 保存の間と、更新の競合の統合の方法を選ぶ間は、統合の元にした内容が変わらないよう、編集を受け付けない。
   */
  const isEditingLocked = isSubmitting || conflict !== null;

  /** 未保存変更が存在するかどうかの判定フラグ。 */
  const isDirty =
    title !== baseDocument.title ||
    markdownContent !== baseDocument.content ||
    newFiles.length > 0 ||
    existingAttachments.length !== baseDocument.attachments.length;

  /** 認可のうえで取得した保護文書の実体を、編集の初期状態として反映する。 */
  const applyUnlockedDocument = useCallback((unlocked: DocumentResponse) => {
    setBaseDocument(unlocked);
    setTitle(unlocked.title);
    setMarkdownContent(unlocked.content);
    setExistingAttachments(unlocked.attachments);
  }, []);

  /** 無効なトークンを破棄した後に、所有者として編集を続けられることを知らせる。 */
  const notifySessionTakeover = useCallback(() => {
    // 破棄で保存や取得が止まったことを、見落とさせない。
    dispatchSave({
      type: 'noticed',
      message: TOKEN_REPLACED_BY_SESSION_NOTICE,
    });
  }, []);

  const {
    phase: authorizationPhase,
    notice: authorizationNotice,
    loadError,
    acceptManualToken,
    rejectAuthorization,
  } = useEditAuthorization({
    documentId: initialDocument.id,
    apiBaseUrl,
    isMasked: baseDocument.isProtected === true,
    onUnlocked: applyUnlockedDocument,
    onSessionTakeover: notifySessionTakeover,
  });
  /**
   * トークンを持たず、ログイン中のアカウントが文書の所有者であるために編集を許可しているか。
   * `true` の間は、保存と保護文書の取得を、トークンではなくセッションの Cookie で認可させる。
   */
  const isSessionOwner = authorizationPhase === 'grantedBySession';

  useBeforeUnloadGuard(() => isDirty && (!isSubmitting || isOpeningConflict));

  // 狭い画面の「編集」のタブでは、プレビューが隠れるため、変換と描画を止める。
  const isNarrowLayout = useNarrowLayout();
  const { html: previewHtml, containerRef: previewContainerRef } =
    useMarkdownPreview({
      markdown: markdownContent,
      apiBaseUrl,
      documentTitle: title,
      enabled: !isNarrowLayout || activeTab === 'preview',
    });

  /** 画像ファイルのドラッグ＆ドロップを受け付けるハンドラー。 */
  const handleFileDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      if (isEditingLocked) {
        return;
      }

      if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        const droppedFiles = Array.from(e.dataTransfer.files).filter((file) =>
          file.type.startsWith('image/'),
        );
        if (droppedFiles.length > 0) {
          setNewFiles((prev) => [
            ...prev,
            ...assignUniqueFileNames(prev, droppedFiles),
          ]);
        }
      }
    },
    [isEditingLocked],
  );

  /** ファイル選択ダイアログからの画像追加ハンドラー。 */
  const handleFileInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const input = e.target;
      if (isEditingLocked) {
        input.value = '';
        return;
      }
      if (e.target.files && e.target.files.length > 0) {
        const selected = Array.from(e.target.files).filter((file) =>
          file.type.startsWith('image/'),
        );
        if (selected.length > 0) {
          setNewFiles((prev) => [
            ...prev,
            ...assignUniqueFileNames(prev, selected),
          ]);
        }
      }
    },
    [isEditingLocked],
  );

  /** 新規追加された画像ファイルを一覧から除外するハンドラー。 */
  const handleRemoveNewFile = useCallback(
    (index: number) => {
      if (isEditingLocked) {
        return;
      }
      setNewFiles((prev) => prev.filter((_, i) => i !== index));
    },
    [isEditingLocked],
  );

  /** 既存の添付ファイルを維持対象から除外するハンドラー。 */
  const handleRemoveExistingAttachment = useCallback(
    (id: string) => {
      if (isEditingLocked) {
        return;
      }
      setExistingAttachments((prev) => prev.filter((att) => att.id !== id));
    },
    [isEditingLocked],
  );

  /**
   * 画像のMarkdown参照リンクを本文末尾に挿入するハンドラー。
   * 記法は `buildImageMarkdown` で作る。新しい画像はファイル名で参照し、保存時の照合で同じ画像に解決する。
   */
  const handleInsertImageLink = useCallback(
    (fileName: string, isExisting: boolean = false, r2Key?: string) => {
      if (isEditingLocked) {
        return;
      }
      const imageMarkdown = buildImageMarkdown(
        fileName,
        isExisting ? r2Key : undefined,
      );
      setMarkdownContent((prev) => `${prev}\n\n${imageMarkdown}\n`);
    },
    [isEditingLocked],
  );

  /** 編集を破棄して閲覧画面へ戻るキャンセルハンドラー。 */
  const handleCancel = useCallback(() => {
    if (
      isDirty &&
      !window.confirm('編集内容が破棄されますが、閲覧画面へ戻りますか？')
    ) {
      return;
    }
    window.location.href = `/p/${initialDocument.id}`;
  }, [isDirty, initialDocument.id]);

  /**
   * 統合の方法を選んだ結果を、編集の状態へ反映する。
   * 最新の文書を編集の元にした版にし、次の保存が、最新の更新日時を前提にするようにする。
   *
   * @param resolution - 選んだ方法。
   */
  const handleResolveConflict = (resolution: ConflictResolution) => {
    let isApplied = false;
    // 競合の状態と編集の内容を 1 回の描画で反映し、入力欄を表示してから、フォーカスを移す。
    flushSync(() => {
      const applied = resolveUpdateConflict(resolution);
      if (!applied) {
        return;
      }
      isApplied = true;
      setBaseDocument(applied.base);
      setTitle(applied.title);
      setMarkdownContent(applied.content);
      setExistingAttachments(applied.attachments);
      if (applied.discardsNewFiles) {
        setNewFiles([]);
      }
      dispatchSave({ type: 'stopped', errorMessage: null });
      setActiveTab('edit');
    });
    if (isApplied) {
      markdownTextareaRef.current?.focus();
    }
  };

  /** 統合の方法を選ばずに、パネルを閉じる。編集を再開できるよう、本文の入力欄へフォーカスを戻す。 */
  const handleCloseConflict = () => {
    flushSync(() => {
      closeUpdateConflict();
      setActiveTab('edit');
    });
    markdownTextareaRef.current?.focus();
  };

  /** 更新パイプラインを実行してドキュメントを更新保存するハンドラー。 */
  const handleSave = useCallback(async () => {
    setSaveAttempt((count) => count + 1);
    /** 保存を中止して、理由を表示する。 */
    const stopWithError = (message: string | null) => {
      dispatchSave({ type: 'stopped', errorMessage: message });
    };

    const trimmedTitle = title.trim();
    if (trimmedTitle.length === 0) {
      stopWithError('タイトルを入力してください。');
      return;
    }

    if (markdownContent.trim().length === 0) {
      stopWithError('本文を入力してください。');
      return;
    }

    if (hasUnresolvedConflict) {
      stopWithError(CONFLICT_MARKERS_REMAIN_MESSAGE);
      return;
    }

    const tokens = getDocumentTokens(initialDocument.id);
    const token = tokens?.editToken || tokens?.modifyToken;
    if (!token && !isSessionOwner) {
      stopWithError('有効な編集用または本文更新用のトークンが見つかりません。');
      return;
    }

    // 使ったトークンは再利用できないため、保存の再試行に備えて、ここでリセットする。
    const currentTurnstileToken = takeTurnstileToken();

    dispatchSave({ type: 'started' });
    dismissUpdateConflict();

    try {
      await executeUpdatePipeline({
        documentId: initialDocument.id,
        token,
        title: trimmedTitle,
        markdownContent,
        existingAttachments,
        newFiles,
        allowedMissingPaths: allowedMissingPaths ?? undefined,
        expiration: baseDocument.expiration,
        ogpImageAllowed: baseDocument.ogpImageAllowed,
        expiresAt: initialDocument.expiresAt,
        createdAt: initialDocument.createdAt,
        turnstileToken: currentTurnstileToken || undefined,
        expectedUpdatedAt: baseDocument.updatedAt,
        baseUrl: apiBaseUrl,
        onProgress: (p) => {
          dispatchSave({
            type: 'progressed',
            message: p.message,
            percent: p.percent,
          });
        },
      });

      window.location.href = `/p/${initialDocument.id}?t=${Date.now()}`;
    } catch (error) {
      console.error('更新保存エラー:', error);
      if (isDocumentModifiedError(error)) {
        // 編集中の内容は state に残る。最新の本文を取得して、統合の方法を選ばせる。
        dispatchSave({
          type: 'progressed',
          message: '最新の本文を取得中...',
        });
        const conflictError = await openUpdateConflict(token, {
          base: baseDocument,
          title,
          content: markdownContent,
          attachments: existingAttachments,
        });
        stopWithError(conflictError);
        return;
      }
      if (isTokenRejectedError(error)) {
        // 編集中の本文は state に残るため、トークンの入力し直しの後に保存を続けられる。
        rejectAuthorization(Boolean(token));
        dispatchSave({ type: 'stopped', errorMessage: null });
        return;
      }
      if (error instanceof UnreferencedImagesError) {
        stopWithError(
          `本文から参照していない画像があります。「末尾に挿入」するか、本文の参照を直すか、一覧から削除してから、もう一度保存してください。(${error.fileNames.join('、')})`,
        );
        return;
      }
      if (error instanceof UnresolvedImagesError) {
        // 同意した後に別の画像が未解決になった場合は、改めて同意を求める。
        dispatchSave({
          type: 'unresolvedFound',
          paths: error.missingPaths,
          errorMessage:
            '本文の画像のうち、次のファイルが見つかりません。画像を追加するか、下のチェックを入れてから、もう一度保存してください。',
        });
        return;
      }
      stopWithError(
        error instanceof Error ? error.message : '更新に失敗しました。',
      );
    }
  }, [
    allowedMissingPaths,
    baseDocument,
    hasUnresolvedConflict,
    openUpdateConflict,
    dismissUpdateConflict,
    title,
    markdownContent,
    initialDocument.id,
    existingAttachments,
    newFiles,
    takeTurnstileToken,
    apiBaseUrl,
    isSessionOwner,
    rejectAuthorization,
  ]);

  if (authorizationPhase === 'checking') {
    return (
      <div className="flex min-h-75 items-center justify-center">
        <div className="size-8 animate-spin rounded-full border-2 border-neutral-600 border-t-neutral-100" />
      </div>
    );
  }

  if (authorizationPhase === 'needsToken') {
    return (
      <ManualTokenGate
        documentId={initialDocument.id}
        apiBaseUrl={apiBaseUrl}
        notice={authorizationNotice}
        requiresVerification={
          baseDocument.isProtected === true ||
          baseDocument.visibility === 'protected'
        }
        onVerified={(verified) => {
          // 取得済みの場合は、編集中の内容を上書きしない。
          if (baseDocument.isProtected) {
            applyUnlockedDocument(verified);
          }
        }}
        onAccepted={acceptManualToken}
      />
    );
  }

  if (baseDocument.isProtected) {
    return (
      <div className="mx-auto max-w-xl rounded-xl border border-neutral-800 bg-neutral-900/60 p-6 text-neutral-100 shadow-2xl backdrop-blur-sm sm:p-8">
        {loadError ? (
          <>
            <p role="alert" className="text-sm leading-relaxed text-red-300">
              {loadError}
            </p>
            <div className="mt-6 flex justify-end">
              <a
                href={`/p/${initialDocument.id}`}
                className="rounded-md border border-neutral-700 px-4 py-2 text-sm text-neutral-300 transition-colors hover:bg-neutral-800"
              >
                閲覧画面へ戻る
              </a>
            </div>
          </>
        ) : (
          <div
            role="status"
            className="flex items-center justify-center gap-3 py-6 text-sm text-neutral-300"
          >
            <div
              aria-hidden="true"
              className="size-5 animate-spin rounded-full border-2 border-neutral-600 border-t-neutral-100"
            />
            <span>文書を読み込み中...</span>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/*
        保存のボタンは、本文の下まで読み進めても押せるように、ヘッダーの下に固定する。
        640px 未満は題名とボタンが 2 段になるため、ボタンの行だけを固定する。
      */}
      <div
        data-edit-bar
        className="contents sm:sticky sm:top-14 sm:z-30 sm:-mx-6 sm:flex sm:items-center sm:justify-between sm:gap-4 sm:border-b sm:border-line sm:bg-canvas sm:px-6 sm:py-3"
      >
        <div className="flex-1 max-sm:mb-3">
          <label htmlFor="document-title-input" className="sr-only">
            タイトル
          </label>
          <input
            id="document-title-input"
            type="text"
            data-keep-font-size
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            readOnly={isEditingLocked}
            maxLength={MAX_TITLE_LENGTH}
            placeholder="文書のタイトルを入力..."
            className="w-full rounded-lg border border-neutral-800 bg-neutral-900/60 px-4 py-2 text-xl font-bold text-neutral-100 placeholder:text-fg-subtle focus:border-blue-500 focus:outline-none"
          />
        </div>

        <div
          data-edit-actions
          className="flex flex-col gap-1 max-sm:sticky max-sm:top-14 max-sm:z-30 max-sm:-mx-4 max-sm:mb-6 max-sm:border-b max-sm:border-line max-sm:bg-canvas max-sm:px-4 max-sm:py-2 sm:items-end"
        >
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleCancel}
              disabled={isSubmitting}
              className="rounded-lg border border-neutral-700 px-4 py-2 text-sm font-medium text-neutral-300 transition-colors hover:bg-neutral-800 disabled:opacity-50"
            >
              キャンセル
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={isEditingLocked || isAwaitingVerification}
              className="inline-flex items-center gap-2 rounded-lg bg-primary px-5 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-primary-hover disabled:opacity-50"
            >
              {isSubmitting ? (
                <>
                  <div className="size-4 animate-spin rounded-full border-2 border-white/20 border-t-white" />
                  <span>保存中...</span>
                </>
              ) : isAwaitingVerification && isTurnstileFailed ? (
                <span>認証できません</span>
              ) : isAwaitingVerification ? (
                <>
                  <div
                    aria-hidden="true"
                    className="size-4 animate-spin rounded-full border-2 border-white/20 border-t-white"
                  />
                  <span>認証中...</span>
                </>
              ) : (
                <>
                  <EditIcon className="size-4" />
                  <span>更新を保存</span>
                </>
              )}
            </button>
          </div>
          {/*
            検証の欄は画面の下にあるため、保存のボタンの近くでも失敗を知らせる。
            幅を 0 にして広げ直し、長い文でボタンの列が広がらないようにする。
          */}
          {isAwaitingVerification && isTurnstileFailed && (
            <p className="w-0 min-w-full text-xs text-warning sm:text-right">
              ボット検証に失敗しました。画面の下の欄から再試行してください。
            </p>
          )}
        </div>
      </div>

      {errorMessage && (
        <div
          key={saveAttempt}
          ref={scrollToFeedback}
          className="rounded-lg border border-danger/40 bg-danger/10 p-4 text-sm text-red-300"
        >
          <p role="alert">{errorMessage}</p>
          {errorMessage === COLLAB_ACTIVE_MESSAGE && (
            <p className="mt-2">
              <a
                href={`/p/${initialDocument.id}/collab`}
                className="text-blue-400 hover:underline"
              >
                同時編集の画面を開く
              </a>
            </p>
          )}
          {unresolvedPaths && unresolvedPaths.length > 0 && (
            <>
              <ul
                id="unresolved-image-paths"
                data-unresolved-paths
                className="mt-2 list-inside list-disc space-y-0.5 font-mono text-xs break-all text-red-200"
              >
                {unresolvedPaths.map((path) => (
                  <li key={path}>{path}</li>
                ))}
              </ul>
              <div className="mt-3 flex items-center gap-2 text-xs text-neutral-300">
                <input
                  id="allow-unresolved-save"
                  type="checkbox"
                  aria-describedby="unresolved-image-paths"
                  checked={allowedMissingPaths !== null}
                  onChange={(e) =>
                    dispatchSave({
                      type: 'consentChanged',
                      allowed: e.target.checked,
                    })
                  }
                  className="size-4 rounded border-neutral-700 bg-neutral-800 text-blue-600 focus:ring-blue-500"
                />
                <label
                  htmlFor="allow-unresolved-save"
                  className="cursor-pointer select-none"
                >
                  これらの画像をリンク切れのまま保存する
                </label>
              </div>
            </>
          )}
        </div>
      )}

      {conflict && (
        <UpdateConflictPanel
          latestUpdatedAt={conflict.latest.updatedAt}
          hasConflict={conflict.conflictCount > 0}
          conflictCount={conflict.conflictCount}
          diff={conflict.diff}
          titleNotice={conflict.titleNotice}
          danglingAssetKeys={conflict.danglingAssetKeys}
          onApplyMerged={() => handleResolveConflict('merged')}
          onKeepMine={() => handleResolveConflict('mine')}
          onUseLatest={() => handleResolveConflict('latest')}
          onClose={handleCloseConflict}
        />
      )}

      {mergeNotice && (
        <p
          ref={scrollToFeedback}
          role="status"
          data-merge-notice
          className="rounded-lg border border-neutral-800 bg-neutral-900/60 p-3 text-sm leading-relaxed text-neutral-300"
        >
          {mergeNotice}
        </p>
      )}

      {isSubmitting && (
        <div className="space-y-2 rounded-lg border border-neutral-800 bg-neutral-900/80 p-4">
          <div className="flex justify-between text-xs text-neutral-400">
            <span>{progressMessage}</span>
            <span aria-hidden="true">{progressPercent}%</span>
          </div>
          <div
            role="progressbar"
            aria-label="更新の進捗"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progressPercent}
            className="h-2 w-full overflow-hidden rounded-full bg-neutral-800"
          >
            <div
              className="size-full origin-left bg-blue-500 transition-transform duration-300 ease-out"
              style={getProgressBarFillStyle(progressPercent)}
            />
          </div>
        </div>
      )}

      {/* 広い幅では 2 つを並べて出すため、タブではなく、押した状態を持つボタンにする。 */}
      <div
        role="group"
        aria-label="表示の切り替え"
        className="flex border-b border-neutral-800 md:hidden"
      >
        <button
          type="button"
          aria-pressed={activeTab === 'edit'}
          onClick={() => setActiveTab('edit')}
          className={`flex-1 border-b-2 py-2 text-center text-sm font-medium transition-colors ${
            activeTab === 'edit'
              ? 'border-blue-500 text-blue-400'
              : 'border-transparent text-neutral-400 hover:text-neutral-200'
          }`}
        >
          編集
        </button>
        <button
          type="button"
          aria-pressed={activeTab === 'preview'}
          onClick={() => setActiveTab('preview')}
          className={`flex-1 border-b-2 py-2 text-center text-sm font-medium transition-colors ${
            activeTab === 'preview'
              ? 'border-blue-500 text-blue-400'
              : 'border-transparent text-neutral-400 hover:text-neutral-200'
          }`}
        >
          プレビュー
        </button>
      </div>

      <div className="grid grid-cols-1 items-start gap-6 md:grid-cols-2">
        <div
          className={`space-y-4 ${
            activeTab === 'edit' ? 'block' : 'hidden md:block'
          }`}
        >
          <div className="flex items-center justify-between">
            <label
              htmlFor="markdown-editor-textarea"
              className="text-sm font-medium text-neutral-300"
            >
              Markdown本文
            </label>
            <span className="text-xs text-fg-subtle">
              {markdownContent.length} 文字
            </span>
          </div>

          <textarea
            id="markdown-editor-textarea"
            ref={attachTextarea}
            value={markdownContent}
            onChange={(e) => setMarkdownContent(e.target.value)}
            readOnly={isEditingLocked}
            rows={18}
            className="w-full resize-y rounded-xl border border-neutral-800 bg-neutral-950 p-4 font-mono text-sm leading-relaxed text-neutral-200 placeholder:text-fg-subtle focus:border-blue-500 focus:outline-none"
            placeholder="Markdownを入力..."
          />

          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={handleFileDrop}
            onClick={() => {
              if (!isEditingLocked) fileInputRef.current?.click();
            }}
            className="cursor-pointer rounded-xl border-2 border-dashed border-neutral-800 bg-neutral-900/30 p-4 text-center transition-colors hover:border-neutral-600"
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/*"
              onChange={handleFileInputChange}
              className="hidden"
            />
            <CloudUploadSvg className="mx-auto size-8 text-neutral-400" />
            <p className="mt-2 text-xs font-medium text-neutral-300">
              追加する画像をドラッグ＆ドロップ、またはクリックして選択
            </p>
            <p className="mt-1 text-xs text-fg-subtle">
              PNG, JPEG, WebP, GIF, SVG (合計最大30MB)
            </p>
          </div>

          <AttachmentList
            heading="新規追加画像"
            disabled={isEditingLocked}
            items={newFiles.map((file, idx) => ({
              key: `${file.name}-${idx}`,
              fileName: file.name,
              fileSize: file.size,
              onInsert: () => handleInsertImageLink(file.name, false),
              onRemove: () => handleRemoveNewFile(idx),
            }))}
          />

          <AttachmentList
            heading="登録済みの添付ファイル"
            disabled={isEditingLocked}
            items={existingAttachments.map((att) => ({
              key: att.id,
              fileName: att.fileName,
              fileSize: att.fileSize,
              onInsert: () =>
                handleInsertImageLink(att.fileName, true, att.r2Key),
              onRemove: () => handleRemoveExistingAttachment(att.id),
            }))}
          />
        </div>

        <div
          className={`space-y-4 ${
            activeTab === 'preview' ? 'block' : 'hidden md:block'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-neutral-300">
              リアルタイムプレビュー
            </span>
          </div>

          {/* 2 列の画面では入力欄と同じ高さにして、中をスクロールする。 */}
          <div
            ref={previewContainerRef}
            role="region"
            aria-label="プレビュー"
            tabIndex={0}
            style={
              editorHeight === null
                ? undefined
                : ({
                    '--editor-height': `${editorHeight}px`,
                  } as CSSProperties)
            }
            className="min-h-125 rounded-xl border border-neutral-800 bg-neutral-900/40 p-6 outline-focus backdrop-blur-sm focus-visible:outline-2 md:h-(--editor-height,31.25rem) md:min-h-0 md:overflow-y-auto print:h-auto print:overflow-visible"
          >
            <h1 className="mb-6 border-b border-neutral-800 pb-4 text-2xl font-bold tracking-tight text-neutral-100">
              {title || '無題の文書'}
            </h1>
            <article
              className={PREVIEW_ARTICLE_CLASS}
              dangerouslySetInnerHTML={{ __html: previewHtml }}
            />
          </div>
        </div>
      </div>

      {turnstileSiteKey && (
        <div className="flex justify-end pt-2">
          <TurnstileWidget
            {...turnstileProps}
            siteKey={turnstileSiteKey}
            size="compact"
          />
        </div>
      )}
    </div>
  );
};
