import { useState, useEffect, useRef, useCallback, type FC } from 'react';
import { COLLAB_ACTIVE_MESSAGE, type DocumentResponse } from '@patto-md/shared';
import {
  EDIT_TOKEN_PATTERN,
  MODIFY_TOKEN_PATTERN,
  MAX_TITLE_LENGTH,
  MAX_TOTAL_FILE_SIZE,
} from '@patto-md/shared';
import {
  getDocumentTokens,
  hasModifyPermission,
  saveDocumentTokens,
  discardCapabilityTokens,
  consumeTokenFromUrlHash,
} from '../../lib/storage';
import {
  ApiError,
  fetchDocument,
  fetchDocumentOwnership,
  isDocumentModifiedError,
} from '../../lib/api';
import {
  executeUpdatePipeline,
  type ExistingAttachmentItem,
  UnresolvedImagesError,
} from '../../lib/api/pipeline/update';
import { renderMarkdown } from '../../lib/markdown';
import {
  findDanglingAssetReferences,
  remapAssetKeys,
} from '../../lib/merge/assetReferences';
import { mergeAttachments } from '../../lib/merge/mergeAttachments';
import {
  countSeparatorLines,
  hasConflictMarkers,
  mergeText,
  renderMergedText,
} from '../../lib/merge/mergeText';
import {
  startDiff,
  WORKER_MAX_EDIT_LENGTH,
  WORKER_TIMEOUT_MS,
} from '../../lib/revisions/diffClient';
import type { DiffResult } from '../../lib/revisions/diff';
import { renderAllMermaidBlocks, loadPele } from '../../lib/mermaid';
import { renderAllMathBlocks } from '../../lib/math';
import { getProgressBarFillStyle } from '../../lib/ui/progressBar';
import { TurnstileWidget, type TurnstileWidgetHandle } from '../turnstile';
import { EditIcon, KeyIcon, TrashIcon, CloudUploadSvg } from '../svg';
import { assignUniqueFileNames } from '../../lib/editor/uniqueFileNames';
import { buildImageMarkdown } from '../../lib/editor/imageMarkdown';
import { UpdateConflictPanel } from './UpdateConflictPanel';

/**
 * 更新 API が、送ったトークンの無効を示すエラーとして返すメッセージ。
 *
 * 無効なトークンは 403、トークンの形式不正と未指定は 401 で返る。
 * 凍結された文書への更新も 403 で、保存の途中のストレージへの転送も 401 で失敗しうるため、
 * ステータスだけでは判定できない。`apps/api` の文書認可のミドルウェアが返す文言と一致させる。
 */
const TOKEN_REJECTED_MESSAGES: ReadonlyMap<number, readonly string[]> = new Map(
  [
    [
      401,
      ['無効な認証トークン形式です。', '認証トークンが指定されていません。'],
    ],
    [403, ['操作を行う権限がありません。']],
  ],
);

/**
 * 更新処理のエラーが、送ったトークンの無効によるものか判定する。
 *
 * 更新 API が、トークンの無効を示す文言で返した 401 と 403 が該当する。
 * 凍結、ストレージへの転送の失敗、通信エラーなど、トークンが有効でも起きるエラーは該当しない。
 *
 * @param error - 更新処理で発生したエラー。
 * @returns トークンが無効と判断できる場合は `true`。
 */
function isTokenRejectedError(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (TOKEN_REJECTED_MESSAGES.get(error.status)?.includes(error.message) ??
      false)
  );
}

/** 保存済みのトークンを破棄して手動入力の画面へ戻す際に表示する案内。 */
const TOKEN_DISCARDED_NOTICE =
  '保存済みの編集トークンが無効だったため、破棄しました。有効なトークンを入力してください。';

/** ログイン中のアカウントによる保存が、権限なしで拒否されたときに表示する案内。 */
const SESSION_REJECTED_NOTICE =
  'ログイン中のアカウントでは、この文書を編集できませんでした。ログインし直すか、有効なトークンを入力してください。';

/** 無効なトークンを破棄した後に、所有者として編集を続けられる場合に、編集画面で表示する案内。 */
const TOKEN_REPLACED_BY_SESSION_NOTICE =
  '保存済みのトークンが無効でした。ログイン中のアカウントで編集を続けます。内容は保存されていないため、もう一度保存してください。';

/** 所有者の照会が、通信の失敗や API の障害に終わったときに表示する案内。 */
const OWNERSHIP_CHECK_FAILED_NOTICE =
  '所有者の確認に失敗しました。時間をおいて再読み込みするか、トークンを入力してください。';

/** トークンの破棄の案内の要素 ID。手動入力欄の `aria-describedby` から参照する。 */
const MANUAL_TOKEN_NOTICE_ID = 'manual-token-notice';

/** 手動入力のトークンのエラー表示の要素 ID。手動入力欄の `aria-describedby` から参照する。 */
const MANUAL_TOKEN_ERROR_ID = 'manual-token-error';

/** 最新の本文の取得を待つ時間の上限 (ミリ秒)。応答が無い間も編集が止まったままにならないようにする。 */
const LATEST_DOCUMENT_FETCH_TIMEOUT_MS = 20_000;

/**
 * 最新の本文の取得に使う `fetch`。
 * 公開文書の応答には、短い間のキャッシュが付く。古い更新日時を受け取ると、統合の後の保存が、再び断られるため、
 * キャッシュを使わずに取得する。
 */
const fetchWithoutCache: typeof fetch = (input, init) =>
  fetch(input, {
    ...init,
    cache: 'no-store',
    signal: AbortSignal.timeout(LATEST_DOCUMENT_FETCH_TIMEOUT_MS),
  });

/** 衝突の印が残ったまま保存しようとしたときの案内。 */
const CONFLICT_MARKERS_REMAIN_MESSAGE =
  '本文に、衝突の印 (<<<<<<<、=======、>>>>>>> の行) が残っています。どちらの内容を残すかを決めて、印の行を消してから、保存してください。';

/** 統合を取り込んだ後に表示する案内。 */
const MERGE_APPLIED_NOTICE =
  '統合した本文を取り込みました。内容を確かめてから、保存してください。';

/** 衝突の印を含む統合を取り込んだ後に表示する案内。 */
const MERGE_APPLIED_WITH_CONFLICT_NOTICE =
  '統合した本文を取り込みました。衝突した箇所には印が入っています。印の行を消して、残す内容を決めてから、保存してください。';

/** 更新の競合の統合の確認の、確認文。 */
const KEEP_MINE_CONFIRM_MESSAGE =
  '最新の本文に加えられた変更が、保存すると失われます。自分の本文で上書きする編集を続けますか？';

/** 最新の本文を採用する確認の、確認文。 */
const USE_LATEST_CONFIRM_MESSAGE =
  '自分の編集が破棄されます。最新の本文を採用しますか？';

/** 更新が、編集の元にした版の後の更新のために断られたときに、統合の方法を選ばせるための状態。 */
interface UpdateConflictState {
  /** 取得した最新の文書。取り込むと、編集の元にした版になる。 */
  latest: DocumentResponse;
  /** キーを付け替えた、自分の本文。自分の本文で上書きするときに使う。 */
  mineText: string;
  /** 統合した本文。衝突の印を含みうる。 */
  mergedText: string;
  /** 統合した題名。 */
  mergedTitle: string;
  /** 統合した添付。 */
  mergedAttachments: ExistingAttachmentItem[];
  /** 衝突の数。 */
  conflictCount: number;
  /** 最新の本文から自分の本文への差分。求められなかった場合は `null`。 */
  diff: DiffResult | null;
  /** 題名について知らせる文。 */
  titleNotice: string | null;
  /** 統合した本文と自分の本文が参照する、統合した添付に無いキー。 */
  danglingAssetKeys: string[];
}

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
 * クライアントサイドでの認可ガード（トークン検証）、タイトル・Markdown本文の編集、
 * 新規画像の追加ドロップ、リアルタイムプレビュー、および更新パイプラインの実行を統合制御する。
 */
export const DocumentEditContainer: FC<DocumentEditContainerProps> = ({
  initialDocument,
  turnstileSiteKey,
  apiBaseUrl,
}) => {
  const [hasPermission, setHasPermission] = useState<boolean>(false);
  const [isAuthChecked, setIsAuthChecked] = useState<boolean>(false);
  /**
   * トークンを持たず、ログイン中のアカウントが文書の所有者であるために編集を許可しているか。
   * `true` の間は、保存と保護文書の取得を、トークンではなくセッションの Cookie で認可させる。
   */
  const [isSessionOwner, setIsSessionOwner] = useState<boolean>(false);
  /**
   * 無効なトークンを破棄した後に、所有者の照会をやり直すための連番。
   * ログイン中の所有者は、トークンを失ってもセッションで編集を続けられる。
   */
  const [ownershipRecheckCount, setOwnershipRecheckCount] = useState<number>(0);
  const [manualToken, setManualToken] = useState<string>('');
  const [manualTokenError, setManualTokenError] = useState<string | null>(null);
  /** 手動入力されたトークンを API で照合している間は `true`。 */
  const [isVerifyingToken, setIsVerifyingToken] = useState<boolean>(false);
  /** 保存済みのトークンを破棄して手動入力の画面へ戻した理由の案内。 */
  const [tokenNotice, setTokenNotice] = useState<string | null>(null);

  /** 未保存変更の判定の基準となる文書。保護文書では、再取得した実体に置き換わる。 */
  const [baseDocument, setBaseDocument] =
    useState<DocumentResponse>(initialDocument);
  /** 保護文書の再取得に失敗した場合のエラーメッセージ。 */
  const [loadError, setLoadError] = useState<string | null>(null);

  const [title, setTitle] = useState<string>(initialDocument.title);
  const [markdownContent, setMarkdownContent] = useState<string>(
    initialDocument.content,
  );
  const [existingAttachments, setExistingAttachments] = useState<
    ExistingAttachmentItem[]
  >(initialDocument.attachments);
  const [newFiles, setNewFiles] = useState<File[]>([]);
  const [activeTab, setActiveTab] = useState<'edit' | 'preview'>('edit');

  const [previewHtml, setPreviewHtml] = useState<string>('');

  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [progressMessage, setProgressMessage] = useState<string>('');
  const [progressPercent, setProgressPercent] = useState<number>(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  /** 前回の保存で見つからなかった、本文の画像のパス。保存を試す前や、未解決が無い場合は `null`。 */
  const [unresolvedPaths, setUnresolvedPaths] = useState<string[] | null>(null);
  /**
   * 未解決のまま保存することに同意した画像のパス。同意していない場合は `null`。
   * 同意した時点で示していたパスに限って許可し、ほかの画像が未解決なら保存を中止する。
   */
  const [allowedMissingPaths, setAllowedMissingPaths] =
    useState<ReadonlySet<string> | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string>('');
  /** 更新の競合の最新の本文を取得し、統合を計算している間か。この間は、離脱の警告を保つ。 */
  const [isOpeningConflict, setIsOpeningConflict] = useState<boolean>(false);
  /** 更新の競合の統合の状態。競合が無ければ `null`。 */
  const [conflict, setConflict] = useState<UpdateConflictState | null>(null);
  /** 統合を取り込んだ後の案内。 */
  const [mergeNotice, setMergeNotice] = useState<string | null>(null);
  /** 衝突の印を含む統合を取り込んだか。取り込んだ場合は、印が残る間、保存を止める。 */
  const [hasImportedConflict, setHasImportedConflict] =
    useState<boolean>(false);
  /**
   * 衝突を取り込んだ直後の、衝突の印を除いた区切りの行 (`=======`) の数。
   * 利用者が開始と終了の行だけを消した場合に、残った区切りの行を、印の消し忘れとして検出する基準にする。
   */
  const [allowedSeparatorCount, setAllowedSeparatorCount] = useState<number>(0);
  /** 区切りの行の消し忘れを検査中か。印を解消したら止める。解消の後に書いた見出しの下線を、印と取り違えないためである。 */
  const [isSeparatorCheckActive, setIsSeparatorCheckActive] =
    useState<boolean>(false);
  /** 本文の入力欄へのフォーカスの要求。値が増えるたびに、描画の後でフォーカスを移す。 */
  const [focusEditorRequest, setFocusEditorRequest] = useState<number>(0);

  const fileInputRef = useRef<HTMLInputElement>(null);
  /** Turnstile ウィジェットの操作ハンドル。保存で使ったトークンは使い捨てのため、保存の開始時にリセットする。 */
  const turnstileRef = useRef<TurnstileWidgetHandle>(null);
  /** 本文の入力欄への参照。統合の方法を選んだ後に、フォーカスを戻す。 */
  const markdownTextareaRef = useRef<HTMLTextAreaElement>(null);
  /** リアルタイムプレビューDOM要素への参照。 */
  const previewContainerRef = useRef<HTMLDivElement>(null);
  /** トークンの手動入力欄への参照。 */
  const manualTokenInputRef = useRef<HTMLInputElement>(null);

  /**
   * 編集を止めているか。
   * 保存の間と、更新の競合の統合の方法を選ぶ間は、統合の元にした内容が変わらないよう、編集を受け付けない。
   */
  const isEditingLocked = isSubmitting || conflict !== null;

  /** 取り込んだ衝突の印が、本文に残っているか。 */
  const hasUnresolvedConflict =
    hasImportedConflict &&
    (hasConflictMarkers(markdownContent) ||
      (isSeparatorCheckActive &&
        countSeparatorLines(markdownContent) > allowedSeparatorCount));

  /** 未保存変更が存在するかどうかの判定フラグ。 */
  const isDirty =
    title !== baseDocument.title ||
    markdownContent !== baseDocument.content ||
    newFiles.length > 0 ||
    existingAttachments.length !== baseDocument.attachments.length;

  /**
   * 編集の権限を決める。
   *
   * 保持しているトークンがあれば、それで許可する。
   * 無ければ、API にログイン中のアカウントが所有者かを問い合わせ、所有者であれば許可する。
   * 照会が通信の失敗や 5xx に終わった場合は、所有者でないとは扱わず、確認に失敗した旨を案内する。
   */
  useEffect(() => {
    consumeTokenFromUrlHash(initialDocument.id);
    if (hasModifyPermission(initialDocument.id)) {
      setHasPermission(true);
      setIsAuthChecked(true);
      return;
    }

    // 破棄の後の照会のやり直しでは、結果が出るまでトークンの入力画面を見せない。入力の途中で編集画面に切り替わるのを防ぐ。
    if (ownershipRecheckCount > 0) {
      setIsAuthChecked(false);
    }

    let isCancelled = false;
    void (async () => {
      try {
        const isOwner = await fetchDocumentOwnership(
          initialDocument.id,
          apiBaseUrl,
        );
        if (isCancelled) {
          return;
        }
        setIsSessionOwner(isOwner);
        setHasPermission(isOwner);
        if (isOwner) {
          setTokenNotice(null);
          if (ownershipRecheckCount > 0) {
            // 無効なトークンの破棄で保存や取得が止まったことを、見落とさせない。
            setErrorMessage(TOKEN_REPLACED_BY_SESSION_NOTICE);
          }
        }
      } catch (error) {
        if (isCancelled) {
          return;
        }
        // 401、403、404 は、所有者でないことを示す通常の結果として、案内を出さない。
        // 通信の失敗、5xx、レート制限の 429 などは、所有者でないとは区別して案内する。
        const isServiceFailure =
          !(error instanceof ApiError) ||
          ![401, 403, 404].includes(error.status);
        // 以前の照会の結果を残さず、確認できていない間は編集の権限を与えない。
        setIsSessionOwner(false);
        setHasPermission(false);
        if (isServiceFailure) {
          console.error('所有者の照会エラー:', error);
          setTokenNotice(OWNERSHIP_CHECK_FAILED_NOTICE);
        }
      } finally {
        if (!isCancelled) {
          setIsAuthChecked(true);
        }
      }
    })();

    return () => {
      isCancelled = true;
    };
  }, [initialDocument.id, apiBaseUrl, ownershipRecheckCount]);

  /**
   * 保存済みのトークンを破棄して手動入力の画面へ切り替えたら、入力欄へフォーカスを移す。
   * 保存ボタンなどフォーカスを持っていた要素が画面ごと消え、フォーカスが文書の先頭へ落ちるためである。
   * 入力欄は破棄の案内を `aria-describedby` で参照するため、フォーカスの移動で案内も読み上げられる。
   */
  useEffect(() => {
    if (isAuthChecked && !hasPermission && tokenNotice) {
      manualTokenInputRef.current?.focus();
    }
  }, [isAuthChecked, hasPermission, tokenNotice]);

  /** 認可のうえで取得した保護文書の実体を、編集の初期状態として反映する。 */
  const applyUnlockedDocument = useCallback((unlocked: DocumentResponse) => {
    setBaseDocument(unlocked);
    setTitle(unlocked.title);
    setMarkdownContent(unlocked.content);
    setExistingAttachments(unlocked.attachments);
    setLoadError(null);
  }, []);

  /**
   * 本文と添付が伏せられた保護文書を、編集トークン付きで再取得して編集の初期状態に置き換える。
   * 再取得が済むまで編集画面は表示されないため、空の本文と添付なしで保存されることはない。
   */
  useEffect(() => {
    if (!hasPermission || !baseDocument.isProtected) {
      return;
    }

    const tokens = getDocumentTokens(initialDocument.id);
    const token = tokens?.editToken || tokens?.modifyToken;
    if (!token && !isSessionOwner) {
      return;
    }

    let isCancelled = false;
    void (async () => {
      try {
        // 閲覧用の Cookie で認可されると無効なトークンを見逃すため、トークンがある場合はトークンだけで取得する。
        // トークンを持たない所有者は、セッションの Cookie で認可させる。
        const { document: unlocked } = await fetchDocument(
          initialDocument.id,
          apiBaseUrl,
          undefined,
          token
            ? { token, omitCredentials: true, allowMasked: true }
            : { includeCredentials: true, allowMasked: true },
        );
        if (isCancelled) {
          return;
        }
        if (unlocked.isProtected && !token) {
          // セッションが期限切れになった場合などで、所有者として認可されなかった。
          setLoadError(null);
          setManualToken('');
          setTokenNotice(SESSION_REJECTED_NOTICE);
          setIsSessionOwner(false);
          setHasPermission(false);
          return;
        }
        if (unlocked.isProtected) {
          // 無効なトークンを残すと復旧できないため、破棄して入力し直せるようにする。
          discardCapabilityTokens(initialDocument.id);
          setLoadError(null);
          setManualToken('');
          setTokenNotice(TOKEN_DISCARDED_NOTICE);
          setHasPermission(false);
          setOwnershipRecheckCount((count) => count + 1);
          return;
        }
        applyUnlockedDocument(unlocked);
      } catch (error) {
        if (isCancelled) {
          return;
        }
        console.error('保護文書の再取得エラー:', error);
        setLoadError(
          error instanceof Error
            ? error.message
            : '文書の本文の取得に失敗しました。',
        );
      }
    })();

    return () => {
      isCancelled = true;
    };
  }, [
    hasPermission,
    isSessionOwner,
    baseDocument.isProtected,
    initialDocument.id,
    apiBaseUrl,
    applyUnlockedDocument,
  ]);

  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (isDirty && (!isSubmitting || isOpeningConflict)) {
        event.preventDefault();
        event.returnValue = '';
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [isDirty, isSubmitting, isOpeningConflict]);

  useEffect(() => {
    let isCancelled = false;
    const timer = setTimeout(async () => {
      try {
        const { html } = await renderMarkdown(markdownContent, {
          assetBaseUrl: apiBaseUrl,
        });
        if (!isCancelled) {
          setPreviewHtml(html);
        }
      } catch (error) {
        console.error('プレビュー生成エラー:', error);
      }
    }, 150);

    return () => {
      isCancelled = true;
      clearTimeout(timer);
    };
  }, [markdownContent, apiBaseUrl]);

  useEffect(() => {
    void loadPele();
  }, []);

  useEffect(() => {
    if (previewContainerRef.current) {
      void renderAllMermaidBlocks(previewContainerRef.current);
      void renderAllMathBlocks(previewContainerRef.current);
    }
  }, [previewHtml, activeTab]);

  /**
   * 手動入力された認可トークンを検証・保存して適用するハンドラー。
   *
   * パスコード保護の文書は、保存の前に Bearer 付きの取得で照合し、無効なら保存しない。
   * 保護されていない文書は、副作用なしで照合する手段が無いため、形式の検査のみで保存する。
   * 保存済みの `editToken` と `modifyToken` は、入力した種類のトークンで置き換える。
   */
  const handleApplyManualToken = useCallback(async () => {
    const trimmed = manualToken.trim();
    if (!trimmed) {
      setManualTokenError('トークンを入力してください。');
      return;
    }

    if (
      !EDIT_TOKEN_PATTERN.test(trimmed) &&
      !MODIFY_TOKEN_PATTERN.test(trimmed)
    ) {
      setManualTokenError('無効なトークン形式です。');
      return;
    }

    if (baseDocument.isProtected || baseDocument.visibility === 'protected') {
      setManualTokenError(null);
      setIsVerifyingToken(true);
      try {
        // 閲覧用の Cookie やセッションで認可されないよう、トークンだけで照合する。
        const { document: verified } = await fetchDocument(
          initialDocument.id,
          apiBaseUrl,
          undefined,
          { token: trimmed, omitCredentials: true, allowMasked: true },
        );
        if (verified.isProtected) {
          setManualTokenError('入力されたトークンは、この文書では無効です。');
          return;
        }
        // 本文が伏せられたままの場合は、照合で取得した実体を使い、同じ取得を繰り返さない。
        // 取得済みの場合は、編集中の内容を上書きしない。
        if (baseDocument.isProtected) {
          applyUnlockedDocument(verified);
        }
      } catch (error) {
        console.error('手動入力のトークンの照合エラー:', error);
        setManualTokenError(
          error instanceof Error
            ? error.message
            : 'トークンの照合に失敗しました。',
        );
        return;
      } finally {
        setIsVerifyingToken(false);
      }
    }

    const isEdit = EDIT_TOKEN_PATTERN.test(trimmed);
    discardCapabilityTokens(initialDocument.id);
    saveDocumentTokens(initialDocument.id, {
      editToken: isEdit ? trimmed : undefined,
      modifyToken: !isEdit ? trimmed : undefined,
    });

    setManualTokenError(null);
    setTokenNotice(null);
    setHasPermission(true);
  }, [
    manualToken,
    initialDocument.id,
    apiBaseUrl,
    baseDocument.isProtected,
    baseDocument.visibility,
    applyUnlockedDocument,
  ]);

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
   * 更新が、編集の元にした版の後の更新のために断られたとき、最新の本文を取得して、統合の方法を選ばせる。
   *
   * 本文は、編集の元にした版、自分の編集後の本文、最新の本文の 3 つで統合する。
   * 題名は、自分が変更していれば自分のものを、していなければ最新のものを使う。
   * 添付は、最新の一覧から、自分が外したものだけを除く。
   *
   * @param token - 更新に使った認可トークン。トークンを持たない所有者は `undefined`。
   */
  const openUpdateConflict = useCallback(
    async (token: string | undefined) => {
      setProgressMessage('最新の本文を取得中...');
      setIsOpeningConflict(true);
      try {
        // トークンがある場合は、Cookie の閲覧用の認可と混ざらないよう、トークンだけで取得する。
        const { document: latest } = await fetchDocument(
          initialDocument.id,
          apiBaseUrl,
          fetchWithoutCache,
          token
            ? { token, omitCredentials: true, allowMasked: true }
            : { includeCredentials: true, allowMasked: true },
        );
        if (latest.isProtected) {
          throw new Error('最新の本文の取得が認可されませんでした。');
        }

        // 有効期限の延長などで、最新の側が添付のキーを付け替えている場合に備えて、自分の本文の参照も付け替える。
        const mineText = remapAssetKeys(
          markdownContent,
          baseDocument.attachments,
          latest.attachments,
        );
        const merge = mergeText(baseDocument.content, mineText, latest.content);
        const mergedAttachments = mergeAttachments({
          base: baseDocument.attachments,
          mine: existingAttachments,
          theirs: latest.attachments,
        });
        const mergedText = renderMergedText(merge);
        const isMineTitleChanged = title !== baseDocument.title;
        const isLatestTitleChanged = latest.title !== baseDocument.title;
        let titleNotice: string | null = null;
        if (
          isMineTitleChanged &&
          isLatestTitleChanged &&
          title !== latest.title
        ) {
          titleNotice = `題名は、自分の編集を残します。最新の題名は「${latest.title}」です。`;
        } else if (!isMineTitleChanged && isLatestTitleChanged) {
          titleNotice = '題名は、最新の題名に更新します。';
        }

        // 差分が大きすぎる場合は、差分を示さずに、統合の方法だけを選ばせる。
        let diff: DiffResult | null = null;
        try {
          diff = await startDiff(latest.content, mineText, {
            deferWordDiff: true,
            // Web Worker で計算するため、履歴の画面と同じ上限にする。
            maxEditLength: WORKER_MAX_EDIT_LENGTH,
            timeoutMs: WORKER_TIMEOUT_MS,
          }).result;
        } catch {
          diff = null;
        }

        setConflict({
          latest,
          mineText,
          mergedText,
          mergedTitle: isMineTitleChanged ? title : latest.title,
          mergedAttachments,
          conflictCount: merge.segments.filter(
            (segment) => segment.kind === 'conflict',
          ).length,
          diff,
          titleNotice,
          // 統合した本文と、自分の本文のどちらを保存しても、添付の無い参照を知らせられるようにする。
          danglingAssetKeys: [
            ...new Set([
              ...findDanglingAssetReferences(mergedText, mergedAttachments),
              ...findDanglingAssetReferences(mineText, mergedAttachments),
            ]),
          ],
        });
        setErrorMessage(null);
      } catch (error) {
        console.error('最新の本文の取得エラー:', error);
        const detail =
          error instanceof Error ? error.message : '原因は不明です。';
        setErrorMessage(
          `編集の開始後に文書が更新されていたため、保存できませんでした。最新の本文の取得にも失敗しました。${detail}`,
        );
      } finally {
        setIsOpeningConflict(false);
        setIsSubmitting(false);
      }
    },
    [
      apiBaseUrl,
      baseDocument.attachments,
      baseDocument.content,
      baseDocument.title,
      existingAttachments,
      initialDocument.id,
      markdownContent,
      title,
    ],
  );

  /**
   * 統合の方法を選んだ結果を、編集の状態へ反映する。
   * 最新の文書を編集の元にした版にし、次の保存が、最新の更新日時を前提にするようにする。
   *
   * @param resolution - 選んだ方法。
   */
  const handleResolveConflict = useCallback(
    (resolution: 'merged' | 'mine' | 'latest') => {
      if (!conflict) {
        return;
      }
      if (resolution === 'mine' && !window.confirm(KEEP_MINE_CONFIRM_MESSAGE)) {
        return;
      }
      if (
        resolution === 'latest' &&
        !window.confirm(USE_LATEST_CONFIRM_MESSAGE)
      ) {
        return;
      }

      setBaseDocument(conflict.latest);
      if (resolution === 'merged') {
        setTitle(conflict.mergedTitle);
        setMarkdownContent(conflict.mergedText);
        setExistingAttachments(conflict.mergedAttachments);
        const hasConflict = conflict.conflictCount > 0;
        setHasImportedConflict(hasConflict);
        setAllowedSeparatorCount(
          countSeparatorLines(conflict.mergedText) - conflict.conflictCount,
        );
        setIsSeparatorCheckActive(hasConflict);
        setMergeNotice(
          hasConflict
            ? MERGE_APPLIED_WITH_CONFLICT_NOTICE
            : MERGE_APPLIED_NOTICE,
        );
      } else if (resolution === 'mine') {
        // 題名は、自分が変更していなければ最新のものを使う。
        // 添付は、最新の側で外されたものと、付け替えられたキーを、自分の本文で上書きしても反映する。
        setTitle(conflict.mergedTitle);
        setMarkdownContent(conflict.mineText);
        setExistingAttachments(conflict.mergedAttachments);
        setHasImportedConflict(false);
        setMergeNotice(null);
      } else {
        setTitle(conflict.latest.title);
        setMarkdownContent(conflict.latest.content);
        setExistingAttachments(conflict.latest.attachments);
        setNewFiles([]);
        setHasImportedConflict(false);
        setMergeNotice(null);
      }
      setUnresolvedPaths(null);
      setAllowedMissingPaths(null);
      setErrorMessage(null);
      setConflict(null);
      setActiveTab('edit');
      setFocusEditorRequest((count) => count + 1);
    },
    [conflict],
  );

  /** 統合の方法を選ばずに、パネルを閉じる。編集を再開できるよう、本文の入力欄へフォーカスを戻す。 */
  const handleCloseConflict = useCallback(() => {
    setConflict(null);
    setActiveTab('edit');
    setFocusEditorRequest((count) => count + 1);
  }, []);

  // 印を解消したら、区切りの行の検査を止める。開始と終了の行の検査は、印が戻された場合に備えて残す。
  useEffect(() => {
    if (isSeparatorCheckActive && !hasUnresolvedConflict) {
      setIsSeparatorCheckActive(false);
    }
  }, [isSeparatorCheckActive, hasUnresolvedConflict]);

  useEffect(() => {
    if (focusEditorRequest > 0) {
      markdownTextareaRef.current?.focus();
    }
  }, [focusEditorRequest]);

  /** 更新パイプラインを実行してドキュメントを更新保存するハンドラー。 */
  const handleSave = useCallback(async () => {
    /** 保存の前の検査で止める。前回の未解決の一覧と同意は、示さないまま残らないように消す。 */
    const stopWithError = (message: string) => {
      setUnresolvedPaths(null);
      setAllowedMissingPaths(null);
      setErrorMessage(message);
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

    const totalAttachmentSize =
      existingAttachments.reduce((sum, att) => sum + att.fileSize, 0) +
      newFiles.reduce((sum, file) => sum + file.size, 0);

    if (totalAttachmentSize > MAX_TOTAL_FILE_SIZE) {
      stopWithError('添付ファイルの合計サイズが上限(30MB)を超過しています。');
      return;
    }

    const tokens = getDocumentTokens(initialDocument.id);
    const token = tokens?.editToken || tokens?.modifyToken;
    if (!token && !isSessionOwner) {
      stopWithError('有効な編集権限トークンが見つかりません。');
      return;
    }

    // 使ったトークンは再利用できないため、保存の再試行に備えて、ここでリセットする。
    const currentTurnstileToken = turnstileToken;
    setTurnstileToken('');
    turnstileRef.current?.reset();

    setIsSubmitting(true);
    setErrorMessage(null);
    setMergeNotice(null);
    setConflict(null);
    setUnresolvedPaths(null);
    setProgressMessage('更新処理を開始中...');
    setProgressPercent(5);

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
          setProgressMessage(p.message);
          setProgressPercent(p.percent);
        },
      });

      window.location.href = `/p/${initialDocument.id}?t=${Date.now()}`;
    } catch (error) {
      console.error('更新保存エラー:', error);
      if (isDocumentModifiedError(error)) {
        // 編集中の内容は state に残る。最新の本文を取得して、統合の方法を選ばせる。
        setAllowedMissingPaths(null);
        await openUpdateConflict(token);
        return;
      }
      if (isTokenRejectedError(error)) {
        // 編集中の本文は state に残るため、トークンの入力し直しの後に保存を続けられる。
        if (token) {
          discardCapabilityTokens(initialDocument.id);
          // ログイン中の所有者は、トークンを失ってもセッションで編集を続けられる。
          setOwnershipRecheckCount((count) => count + 1);
        }
        setIsSessionOwner(false);
        // 一覧を示さないまま同意が残らないように、未解決のまま保存する同意も外す。
        setAllowedMissingPaths(null);
        setManualToken('');
        setTokenNotice(
          token ? TOKEN_DISCARDED_NOTICE : SESSION_REJECTED_NOTICE,
        );
        setHasPermission(false);
        setIsSubmitting(false);
        return;
      }
      if (error instanceof UnresolvedImagesError) {
        // 同意した後に別の画像が未解決になった場合は、改めて同意を求める。
        setUnresolvedPaths(error.missingPaths);
        setAllowedMissingPaths(null);
        setErrorMessage(
          '本文の画像のうち、次のファイルが見つかりません。画像を追加するか、下のチェックを入れてから、もう一度保存してください。',
        );
        setIsSubmitting(false);
        return;
      }
      const message =
        error instanceof Error ? error.message : '更新に失敗しました。';
      setAllowedMissingPaths(null);
      setErrorMessage(message);
      setIsSubmitting(false);
    }
  }, [
    allowedMissingPaths,
    baseDocument.expiration,
    baseDocument.ogpImageAllowed,
    baseDocument.updatedAt,
    hasUnresolvedConflict,
    openUpdateConflict,
    title,
    markdownContent,
    initialDocument.id,
    existingAttachments,
    newFiles,
    turnstileToken,
    apiBaseUrl,
    isSessionOwner,
  ]);

  if (!isAuthChecked) {
    return (
      <div className="flex min-h-75 items-center justify-center">
        <div className="size-8 animate-spin rounded-full border-2 border-neutral-600 border-t-neutral-100" />
      </div>
    );
  }

  if (!hasPermission) {
    return (
      <div className="mx-auto max-w-xl rounded-xl border border-neutral-800 bg-neutral-900/60 p-6 text-neutral-100 shadow-2xl backdrop-blur-sm sm:p-8">
        <div className="flex items-center gap-3 border-b border-neutral-800 pb-4">
          <KeyIcon className="size-6 text-amber-400" />
          <h2 className="text-xl font-bold">編集権限がありません。</h2>
        </div>

        <p className="mt-4 text-sm leading-relaxed text-neutral-300">
          このドキュメントを編集するには、編集権限（<code>edit</code> または{' '}
          <code>modify</code> トークン）が必要です。
          別のブラウザで公開した場合は、発行された管理URLからアクセスするか、トークンを手動で入力してください。
        </p>

        {tokenNotice && (
          <p
            id={MANUAL_TOKEN_NOTICE_ID}
            role="alert"
            className="mt-4 rounded-lg border border-rose-800/60 bg-rose-950/40 p-3 text-sm leading-relaxed text-rose-300"
          >
            {tokenNotice}
          </p>
        )}

        <div className="mt-6 space-y-3 rounded-lg border border-neutral-800 bg-neutral-950/60 p-4">
          <label
            htmlFor="manual-token-input"
            className="block text-xs font-medium text-neutral-400"
          >
            トークン手動入力
          </label>
          <input
            ref={manualTokenInputRef}
            id="manual-token-input"
            type="text"
            value={manualToken}
            onChange={(e) => setManualToken(e.target.value)}
            placeholder="pt_edt_... または pt_mod_..."
            aria-invalid={manualTokenError ? true : undefined}
            aria-describedby={
              [
                tokenNotice ? MANUAL_TOKEN_NOTICE_ID : null,
                manualTokenError ? MANUAL_TOKEN_ERROR_ID : null,
              ]
                .filter(Boolean)
                .join(' ') || undefined
            }
            className="w-full rounded-md border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm text-neutral-100 placeholder-neutral-500 focus:border-blue-500 focus:outline-none"
          />
          {manualTokenError && (
            <p id={MANUAL_TOKEN_ERROR_ID} className="text-xs text-rose-400">
              {manualTokenError}
            </p>
          )}
          <button
            type="button"
            onClick={() => void handleApplyManualToken()}
            disabled={isVerifyingToken}
            className="w-full rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-500 disabled:opacity-50"
          >
            {isVerifyingToken
              ? 'トークンを照合中...'
              : 'トークンを適用して編集を開始'}
          </button>
        </div>

        <div className="mt-6 flex justify-end">
          <a
            href={`/p/${initialDocument.id}`}
            className="rounded-md border border-neutral-700 px-4 py-2 text-sm text-neutral-300 transition-colors hover:bg-neutral-800"
          >
            閲覧画面へ戻る
          </a>
        </div>
      </div>
    );
  }

  if (baseDocument.isProtected) {
    return (
      <div className="mx-auto max-w-xl rounded-xl border border-neutral-800 bg-neutral-900/60 p-6 text-neutral-100 shadow-2xl backdrop-blur-sm sm:p-8">
        {loadError ? (
          <>
            <p role="alert" className="text-sm leading-relaxed text-rose-300">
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
      <div className="flex flex-col gap-4 border-b border-neutral-800 pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex-1">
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
            placeholder="ドキュメントのタイトルを入力..."
            className="w-full rounded-lg border border-neutral-800 bg-neutral-900/60 px-4 py-2 text-xl font-bold text-neutral-100 placeholder-neutral-500 focus:border-blue-500 focus:outline-none"
          />
        </div>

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
            disabled={isEditingLocked}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-blue-500 disabled:opacity-50"
          >
            {isSubmitting ? (
              <>
                <div className="size-4 animate-spin rounded-full border-2 border-white/20 border-t-white" />
                <span>保存中...</span>
              </>
            ) : (
              <>
                <EditIcon className="size-4" />
                <span>更新を保存</span>
              </>
            )}
          </button>
        </div>
      </div>

      {errorMessage && (
        <div className="rounded-lg border border-rose-800/60 bg-rose-950/40 p-4 text-sm text-rose-300">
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
                className="mt-2 list-inside list-disc space-y-0.5 font-mono text-xs break-all text-rose-200"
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
                    setAllowedMissingPaths(
                      e.target.checked ? new Set(unresolvedPaths) : null,
                    )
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
            <span>{progressPercent}%</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-neutral-800">
            <div
              className="size-full origin-left bg-blue-500 transition-transform duration-300 ease-out"
              style={getProgressBarFillStyle(progressPercent)}
            />
          </div>
        </div>
      )}

      <div className="flex border-b border-neutral-800 md:hidden">
        <button
          type="button"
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
            <span className="text-xs text-neutral-500">
              {markdownContent.length} 文字
            </span>
          </div>

          <textarea
            id="markdown-editor-textarea"
            ref={markdownTextareaRef}
            value={markdownContent}
            onChange={(e) => setMarkdownContent(e.target.value)}
            readOnly={isEditingLocked}
            rows={18}
            className="w-full resize-y rounded-xl border border-neutral-800 bg-neutral-950 p-4 font-mono text-sm leading-relaxed text-neutral-200 placeholder-neutral-600 focus:border-blue-500 focus:outline-none"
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
            <p className="mt-1 text-xs text-neutral-500">
              PNG, JPEG, WebP, GIF, SVG (合計最大30MB)
            </p>
          </div>

          {newFiles.length > 0 && (
            <div className="space-y-3 rounded-xl border border-neutral-800 bg-neutral-900/40 p-4">
              <h4 className="text-xs font-semibold tracking-wider text-neutral-400 uppercase">
                新規追加画像 ({newFiles.length})
              </h4>
              <ul className="space-y-2">
                {newFiles.map((file, idx) => (
                  <li
                    key={`${file.name}-${idx}`}
                    className="flex items-center justify-between rounded-lg border border-neutral-800/80 bg-neutral-950/60 px-3 py-2 text-xs"
                  >
                    <div className="flex items-center gap-2 truncate">
                      <span className="truncate font-mono text-neutral-200">
                        {file.name}
                      </span>
                      <span className="shrink-0 text-neutral-500">
                        ({(file.size / 1024).toFixed(1)} KB)
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleInsertImageLink(file.name, false)}
                        disabled={isEditingLocked}
                        className="rounded bg-neutral-800 px-2 py-1 text-neutral-300 transition-colors hover:bg-neutral-700 disabled:opacity-50"
                      >
                        末尾に挿入
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveNewFile(idx)}
                        disabled={isEditingLocked}
                        className="p-1 text-neutral-500 transition-colors hover:text-rose-400 disabled:opacity-50"
                        aria-label="削除"
                      >
                        <TrashIcon className="size-4" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {existingAttachments.length > 0 && (
            <div className="space-y-3 rounded-xl border border-neutral-800 bg-neutral-900/40 p-4">
              <h4 className="text-xs font-semibold tracking-wider text-neutral-400 uppercase">
                登録済みの添付ファイル ({existingAttachments.length})
              </h4>
              <ul className="space-y-2">
                {existingAttachments.map((att) => (
                  <li
                    key={att.id}
                    className="flex items-center justify-between rounded-lg border border-neutral-800/80 bg-neutral-950/60 px-3 py-2 text-xs"
                  >
                    <div className="flex items-center gap-2 truncate">
                      <span className="truncate font-mono text-neutral-200">
                        {att.fileName}
                      </span>
                      <span className="shrink-0 text-neutral-500">
                        ({(att.fileSize / 1024).toFixed(1)} KB)
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          handleInsertImageLink(att.fileName, true, att.r2Key)
                        }
                        disabled={isEditingLocked}
                        className="rounded bg-neutral-800 px-2 py-1 text-neutral-300 transition-colors hover:bg-neutral-700 disabled:opacity-50"
                      >
                        末尾に挿入
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveExistingAttachment(att.id)}
                        disabled={isEditingLocked}
                        className="p-1 text-neutral-500 transition-colors hover:text-rose-400 disabled:opacity-50"
                        aria-label="削除"
                      >
                        <TrashIcon className="size-4" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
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

          <div
            ref={previewContainerRef}
            className="min-h-125 rounded-xl border border-neutral-800 bg-neutral-900/40 p-6 backdrop-blur-sm"
          >
            <h1 className="mb-6 border-b border-neutral-800 pb-4 text-2xl font-bold tracking-tight text-neutral-100">
              {title || '無題のドキュメント'}
            </h1>
            <article
              className="prose max-w-none text-neutral-200 prose-invert prose-headings:font-bold prose-headings:tracking-tight prose-headings:text-neutral-100 prose-a:text-blue-400 prose-a:no-underline hover:prose-a:underline prose-code:rounded prose-code:bg-neutral-800 prose-code:px-1.5 prose-code:py-0.5 prose-code:font-mono prose-code:text-sm prose-code:text-neutral-200 prose-pre:border prose-pre:border-neutral-800 prose-pre:bg-neutral-950/80 prose-table:overflow-x-auto prose-img:rounded-lg [&>h1:first-child]:hidden"
              dangerouslySetInnerHTML={{ __html: previewHtml }}
            />
          </div>
        </div>
      </div>

      {turnstileSiteKey && (
        <div className="flex justify-end pt-2">
          <TurnstileWidget
            ref={turnstileRef}
            siteKey={turnstileSiteKey}
            onSuccess={(token) => setTurnstileToken(token)}
            onExpire={() => setTurnstileToken('')}
            onError={() => setTurnstileToken('')}
            size="compact"
          />
        </div>
      )}
    </div>
  );
};
