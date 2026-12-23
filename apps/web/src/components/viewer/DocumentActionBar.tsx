import React, {
  lazy,
  Suspense,
  useState,
  useCallback,
  useMemo,
  useEffect,
  useRef,
} from 'react';
import { createPortal } from 'react-dom';
import type {
  AuthUser,
  DocumentVisibility,
  OwnerProvider,
} from '@patto-md/shared';
import {
  CopyIcon,
  CheckIcon,
  LinkIcon,
  ClockIcon,
  RawTextIcon,
  DownloadIcon,
  EditIcon,
  PersonIcon,
  TrashIcon,
  RenewIcon,
  ShieldCheckIcon,
  KeyIcon,
  LockIcon,
  UserCheckIcon,
  FolderIcon,
} from '../svg/ActionIcons';
import { claimDocument, getApiBaseUrl } from '../../lib/api/client';
import {
  fetchCurrentUserShared,
  fetchDocumentOwnershipShared,
} from '../../lib/session/sharedSessionRequests';
import {
  consumeTokenFromUrlHash,
  getDocumentTokenRole,
  getDocumentTokens,
  removeDocumentTokens,
  type DocumentTokenRole,
} from '../../lib/storage';
import { fetchOwnedFolders } from '../../lib/api/folderAdmin';
import {
  addMyDocumentId,
  removeMyDocumentId,
} from '../../lib/storage/myDocuments';
import type { OrganizeTargetDocument } from '../documentActions/DocumentOrganizeModal';
import type { DownloadAttachment } from '../../lib/download/archivePlan';
import { saveBlob } from '../../lib/download/saveBlob';
import {
  formatGraceNote,
  formatRemainingTime,
} from '../../lib/documents/expiry';
import { describeGracePeriod } from '../../lib/documents/gracePeriod';
import { formatDate } from '../../lib/format/dateTime';
import { LOGIN_MODAL_TITLE_ID } from '../../lib/ui/elementIds';
import { LIVE_REGION_REANNOUNCE_DELAY_MS } from '../../lib/ui/liveRegion';
import { useResettableTimeout } from '../../lib/ui/useResettableTimeout';
import { printDocumentAsPdf } from '../../lib/viewer/printDocument';

/** 削除のモーダル。所有者が開くまで使わないため、開いたときに読み込む。 */
const DocumentDeleteModal = lazy(() =>
  import('../documentActions/DocumentDeleteModal').then((module) => ({
    default: module.DocumentDeleteModal,
  })),
);

/** 再公開のモーダル。所有者が開くまで使わないため、開いたときに読み込む。 */
const DocumentRenewModal = lazy(() =>
  import('../documentActions/DocumentRenewModal').then((module) => ({
    default: module.DocumentRenewModal,
  })),
);

/** 整理のモーダル。所有者が開くまで使わないため、開いたときに読み込む。 */
const DocumentOrganizeModal = lazy(() =>
  import('../documentActions/DocumentOrganizeModal').then((module) => ({
    default: module.DocumentOrganizeModal,
  })),
);

/** モーダルの読み込み中に、支援技術へ知らせる表示。画面には出さない。 */
const MODAL_LOADING_FALLBACK = (
  <p role="status" className="sr-only">
    操作の画面を読み込んでいます。
  </p>
);

/** 通知を表示しておく時間 (ミリ秒)。 */
const FEEDBACK_DISPLAY_MS = 2000;

/** ドキュメント閲覧アクションバーの `Props` 定義。 */
export interface DocumentActionBarProps {
  /** ドキュメントID(`slug`)。 */
  documentId: string;
  /** ドキュメントのタイトル。ダウンロードするファイル名に使う。 */
  title: string;
  /** Markdown本文のテキスト。 */
  rawMarkdown: string;
  /** 文書の添付。画像を同梱した zip の作成に使う。 */
  attachments: readonly DownloadAttachment[];
  /** 有効期限日時文字列(ISO 8601形式、無期限時は `null`)。 */
  expiresAt: string | null;
  /** 作成日時文字列(ISO 8601形式)。 */
  createdAt: string;
  /** ドキュメント公開範囲(任意)。 */
  visibility?: DocumentVisibility;
  /** 所有者ユーザー識別子(任意)。 */
  ownerUserId?: string | null;
  /** 所有者プロバイダ種別(任意)。 */
  ownerProvider?: OwnerProvider | null;
  /**
   * 所属するフォルダ(任意)。所属しない場合は `null`。
   * 限定公開やパスコード保護のフォルダは応答から省かれるため、分からない場合は省略する。
   */
  folder?: { id: string; slug: string; title: string } | null;
  /** 文書に付けられたタグ(任意)。 */
  tags?: readonly string[];
  /** 編集ボタン押下時のコールバック(任意)。 */
  onEdit?: () => void;
  /** 有効期限延長ボタン押下時のコールバック(任意)。 */
  onRenew?: () => void;
  /** 削除ボタン押下時のコールバック(任意)。 */
  onDelete?: () => void;
}

/** コピーおよび操作状態のフィードバック種別定義。 */
type FeedbackTarget =
  | 'markdown'
  | 'url'
  | 'admin-url'
  | 'download-archive'
  | 'download-markdown'
  | 'action'
  | 'claim'
  | null;

/** 実行中のダウンロードの種別。 */
type DownloadKind = 'archive' | 'markdown';

/** `SwapLabel` の `props` 定義。 */
interface SwapLabelProps {
  /** 完了の文言を見せるかどうかの真偽値。 */
  isDone: boolean;
  /** 完了前に見せる文言。 */
  idleLabel: string;
  /** 完了したときに見せる文言。 */
  doneLabel: string;
}

/**
 * ボタンの文言を、ボタンの幅を変えずに完了の文言と入れ替える。
 *
 * 2 つの文言を同じグリッドのセルに重ねて常に置き、見せない方を `invisible` にする。
 * ボタンの幅は長い方の文言にそろうため、入れ替えても周りのボタンが動かない。
 * `invisible` (`visibility: hidden`) の文言は支援技術からも外れ、ボタンの名前は見えている文言になる。
 */
const SwapLabel: React.FC<SwapLabelProps> = ({
  isDone,
  idleLabel,
  doneLabel,
}) => (
  <span className="grid place-items-center">
    <span className={`col-start-1 row-start-1 ${isDone ? 'invisible' : ''}`}>
      {idleLabel}
    </span>
    <span className={`col-start-1 row-start-1 ${isDone ? '' : 'invisible'}`}>
      {doneLabel}
    </span>
  </span>
);

/**
 * ドキュメント閲覧用のアクションバーコンポーネント。
 *
 * 閲覧者向けのアクション(Markdownコピー、URL共有、Raw表示)に加え、
 * クライアントの保持トークンに応じた作成者・編集者向け管理メニューを動的に提供する。
 */
export const DocumentActionBar: React.FC<DocumentActionBarProps> = ({
  documentId,
  title,
  rawMarkdown,
  attachments,
  expiresAt,
  createdAt,
  visibility,
  ownerUserId,
  ownerProvider,
  folder,
  tags,
  onEdit,
  onRenew,
  onDelete,
}) => {
  /**
   * 表示中の通知。対象のボタンと文言を持つ。通知が無ければ `null`。
   * 同じ文言を入れ直すまでの間は、対象を保ったまま文言だけを `null` にする。
   */
  const [feedback, setFeedback] = useState<{
    target: FeedbackTarget;
    message: string | null;
  } | null>(null);
  const feedbackTarget = feedback?.target ?? null;
  const feedbackMessage = feedback?.message ?? null;
  const [tokenRole, setTokenRole] = useState<DocumentTokenRole>(null);
  const [isMounted, setIsMounted] = useState(false);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  /**
   * トークンを持たず、ログイン中のアカウントが文書の所有者であるか。
   * API の照会が済んで所有者と答えた場合だけ `true` になる。照会が失敗した場合は `false` のままとする。
   */
  const [isSessionOwner, setIsSessionOwner] = useState(false);
  const [claimedOwner, setClaimedOwner] = useState<{
    ownerUserId: string;
    ownerProvider: OwnerProvider;
  } | null>(
    ownerUserId && ownerProvider ? { ownerUserId, ownerProvider } : null,
  );
  const [isClaiming, setIsClaiming] = useState(false);
  /** 開いているモーダル。同時に開くのは 1 つ。 */
  const [openDialog, setOpenDialog] = useState<
    'organize' | 'renew' | 'delete' | 'login' | null
  >(null);
  /** 実行中のダウンロード。実行中は、どちらのダウンロードも受け付けない。 */
  const [downloading, setDownloading] = useState<DownloadKind | null>(null);
  /** 本文が、同梱できる添付の画像を参照しているか。判定が済むまでは `false` とし、zip のボタンを出さない。 */
  const [hasArchivableImages, setHasArchivableImages] = useState(false);

  /** ログイン状態と、所有者の照会が済んだか。失敗した場合も、確かめ終えたものとして `true` にする。 */
  const [isAuthResolved, setIsAuthResolved] = useState(false);
  /**
   * ログイン中のアカウントが、文書の所属先のフォルダの管理者かを確認した結果。未確認なら `null`。
   * 自分のフォルダの一覧に所属先が含まれるときだけ管理者とする。確かめられない場合は管理者にしない。
   */
  const [folderAdminCheck, setFolderAdminCheck] = useState<{
    user: AuthUser | null;
    folderId: string | undefined;
    isAdmin: boolean;
  } | null>(null);

  /** 「アカウント保存」のボタン。ログインのモーダルを閉じたときにフォーカスを戻す。 */
  const claimButtonRef = useRef<HTMLButtonElement>(null);
  /** ログインのモーダルの `<dialog>` 要素。 */
  const loginDialogRef = useRef<HTMLDialogElement>(null);
  /** ログインのモーダルで最初に操作するリンク。開いたときにフォーカスを移す。 */
  const firstLoginLinkRef = useRef<HTMLAnchorElement>(null);

  /**
   * ログインのモーダルを描画したら、`showModal()` で開き、最初のリンクへフォーカスを移す。
   *
   * モーダルとして開くため、最上位のレイヤーに出て、祖先の `backdrop-filter` の影響を受けない。
   * フォーカスの閉じ込め、背景の不活性化、Esc キーで閉じる処理はブラウザが行う。
   */
  useEffect(() => {
    const dialog = loginDialogRef.current;
    if (openDialog !== 'login' || !dialog) {
      return;
    }
    if (!dialog.open) {
      dialog.showModal();
    }
    firstLoginLinkRef.current?.focus();
  }, [openDialog]);

  /**
   * ログインのモーダルの `close` イベントで、モーダルを除き、「アカウント保存」のボタンへフォーカスを戻す。
   *
   * Esc キー、「キャンセル」、背景のクリックのどれで閉じても、この経路を通る。
   * Safari はクリックしたボタンへフォーカスを移さず、ブラウザの既定の復帰に頼れないため、明示的に戻す。
   */
  const handleLoginDialogClose = useCallback(() => {
    setOpenDialog(null);
    claimButtonRef.current?.focus();
  }, []);

  /**
   * ログインのモーダルの背景のクリックで、モーダルを閉じる。
   *
   * `<dialog>` は画面全体を覆うため、対象が `<dialog>` 自身のクリックはカードの外側にあたる。
   * カードの中のクリックでは閉じない。閉じた後の処理は `close` イベントの経路に任せる。
   */
  const handleLoginDialogClick = useCallback(
    (event: React.MouseEvent<HTMLDialogElement>) => {
      if (event.target === event.currentTarget) {
        event.currentTarget.close();
      }
    },
    [],
  );

  useEffect(() => {
    consumeTokenFromUrlHash(documentId);
    const role = getDocumentTokenRole(documentId);
    setTokenRole(role);
    setIsMounted(true);

    let isCancelled = false;
    void (async () => {
      try {
        const user = await fetchCurrentUserShared();
        if (isCancelled) {
          return;
        }
        setCurrentUser(user);
        // トークンを持たない端末でも、ログイン中の所有者には編集の権限を与える。
        if (user && !role) {
          const isOwner = await fetchDocumentOwnershipShared(documentId);
          if (isCancelled) {
            return;
          }
          setIsSessionOwner(isOwner);
        }
      } catch (error) {
        // ログイン状態や所有者を確かめられない場合は、追加の権限を与えず、閲覧のみの表示にする。
        console.warn('ログイン状態または所有者の確認に失敗。', error);
      }
      if (!isCancelled) {
        setIsAuthResolved(true);
      }
    })();

    return () => {
      isCancelled = true;
    };
  }, [documentId]);

  const folderId = folder?.id;
  // 所有者として整理できる場合は、フォルダの管理者かを確かめる必要が無い。
  // 所有者の照会が済む前に確かめると、所有者にも余分な取得をしてしまうため、済むまで待つ。
  const needsFolderAdminCheck =
    isAuthResolved &&
    currentUser !== null &&
    folderId !== undefined &&
    tokenRole !== 'edit' &&
    !isSessionOwner;
  /** 確認した結果が、いまのユーザーとフォルダのもので、管理者である場合に限り真。 */
  const isFolderAdmin =
    needsFolderAdminCheck &&
    folderAdminCheck?.user === currentUser &&
    folderAdminCheck.folderId === folderId &&
    folderAdminCheck.isAdmin;

  useEffect(() => {
    if (!needsFolderAdminCheck) return;
    let isCancelled = false;
    /** 確認の結果を、確認したユーザーとフォルダを添えて持つ。 */
    const settle = (isAdmin: boolean) => {
      if (!isCancelled) {
        setFolderAdminCheck({ user: currentUser, folderId, isAdmin });
      }
    };
    fetchOwnedFolders()
      .then((items) => settle(items.some((item) => item.id === folderId)))
      .catch((error) => {
        console.warn('フォルダの管理者かの確認に失敗。', error);
        settle(false);
      });
    return () => {
      isCancelled = true;
      // 条件が変わった後に、前の結果で権限を与えないように捨てる。
      setFolderAdminCheck(null);
    };
  }, [needsFolderAdminCheck, currentUser, folderId]);

  /** 添付があり、本文に同梱できる画像がある場合に真。 */
  const canDownloadArchive = attachments.length > 0 && hasArchivableImages;

  useEffect(() => {
    let isCancelled = false;
    // 添付が無い文書は、解析のライブラリを読み込まずに、zip を作れないと決める。
    if (attachments.length === 0) return;
    void import('../../lib/download/archive')
      .then(({ hasArchivableAssets }) =>
        hasArchivableAssets(rawMarkdown, attachments),
      )
      .then((canArchive) => {
        if (!isCancelled) {
          setHasArchivableImages(canArchive);
        }
      })
      .catch((error) => {
        // 判定できない場合は、zip のボタンを出さず、Markdown のダウンロードだけにする。
        console.warn('画像を同梱できるかの判定に失敗。', error);
        if (!isCancelled) {
          setHasArchivableImages(false);
        }
      });
    return () => {
      isCancelled = true;
    };
  }, [rawMarkdown, attachments]);

  /** 通知を消すタイマーと、同じ文言を入れ直すタイマーを兼ねる。予約は常に 1 つだけ持つ。 */
  const feedbackTimeout = useResettableTimeout();
  /**
   * 表示中、または入れ直しを待っている通知の文言。
   *
   * 固定の `triggerFeedback` から、同じ文言の通知し直しかを判定するために持つ。
   * 入れ直しを待つ間も文言を持ち続け、その間の同じ文言の通知でも、空の時間を置いてから入れ直す。
   */
  const feedbackMessageRef = useRef<string | null>(null);

  /**
   * 通知の文言と対象のボタンを設定し、一定時間の後に消す。
   *
   * 表示中に呼び直すと、前の通知を消す予約を取り消し、この呼び出しから数え直す。
   * 表示中の文言と同じ文言で呼ぶと、文言をいったん空にし、少し後に入れ直す。
   * 文言が変わらないとライブリージョンの変化にならず、スクリーンリーダーが読み上げ直さない場合があるためである。
   * 対象のボタンの「コピー完了」の表示は、入れ直すまでの間も続ける。
   */
  const triggerFeedback = useCallback(
    (target: FeedbackTarget, message: string) => {
      const hideFeedback = () => {
        feedbackMessageRef.current = null;
        setFeedback(null);
      };
      const showMessage = () => {
        feedbackMessageRef.current = message;
        setFeedback({ target, message });
        feedbackTimeout.schedule(hideFeedback, FEEDBACK_DISPLAY_MS);
      };

      if (feedbackMessageRef.current === message) {
        setFeedback({ target, message: null });
        feedbackTimeout.schedule(showMessage, LIVE_REGION_REANNOUNCE_DELAY_MS);
        return;
      }
      showMessage();
    },
    [feedbackTimeout],
  );

  /** Markdown本文をクリップボードへコピーし、完了フィードバックを表示する。 */
  const handleCopyMarkdown = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(rawMarkdown);
      triggerFeedback('markdown', 'Markdownをコピーしました。');
    } catch (_error) {
      triggerFeedback('markdown', 'コピーに失敗しました。');
    }
  }, [rawMarkdown, triggerFeedback]);

  /**
   * ドキュメント共有URLをクリップボードへコピーする。
   * トークン漏洩防止のため、ハッシュを除いた正規パーマリンクをコピーする。
   */
  const handleCopyUrl = useCallback(async () => {
    try {
      const shareUrl =
        typeof window !== 'undefined'
          ? `${window.location.origin}${window.location.pathname}`
          : '';
      await navigator.clipboard.writeText(shareUrl);
      triggerFeedback('url', 'URLをコピーしました。');
    } catch (_error) {
      triggerFeedback('url', 'コピーに失敗しました。');
    }
  }, [triggerFeedback]);

  /** 特権管理URL(別ブラウザ共有用ハッシュ付き)をクリップボードへコピーする。 */
  const handleCopyAdminUrl = useCallback(async () => {
    try {
      const tokens = getDocumentTokens(documentId);
      if (!tokens?.editToken) {
        triggerFeedback('admin-url', '管理トークンが見つかりません。');
        return;
      }
      const adminUrl = `${window.location.origin}${window.location.pathname}#edit_token=${tokens.editToken}`;
      await navigator.clipboard.writeText(adminUrl);
      triggerFeedback('admin-url', '管理用URLをコピーしました。');
    } catch (_error) {
      triggerFeedback('admin-url', 'コピーに失敗しました。');
    }
  }, [documentId, triggerFeedback]);

  /**
   * 画像を同梱した zip を保存し、結果を通知する。
   *
   * 一部の画像を取得できなかった場合は、取得できた画像だけを同梱し、取得できなかった件数を通知する。
   * 失敗の通知は、ボタンの「保存完了」の表示を伴わないよう、対象のボタンを指定しない。
   */
  const handleDownloadArchive = useCallback(async () => {
    if (downloading) return;
    setDownloading('archive');
    try {
      const { createDocumentArchive, describeAssetFailure } =
        await import('../../lib/download/archive');
      const download = await createDocumentArchive({
        title,
        content: rawMarkdown,
        attachments,
        apiBaseUrl: getApiBaseUrl(),
      });
      saveBlob(download.blob, download.fileName);
      const failureNotice = describeAssetFailure(download);
      if (failureNotice) {
        // 1 つも取得できなかった場合の案内は、保存したファイルにも触れているため、そのまま通知する。
        triggerFeedback(
          'action',
          download.includedAssetCount === 0
            ? failureNotice
            : `${download.fileName} を保存しました。${failureNotice}`,
        );
      } else {
        triggerFeedback(
          'download-archive',
          `${download.fileName} を保存しました。`,
        );
      }
    } catch (error) {
      console.error('zip のダウンロードに失敗。', error);
      triggerFeedback('action', 'zipのダウンロードに失敗しました。');
    } finally {
      setDownloading(null);
    }
  }, [attachments, downloading, rawMarkdown, title, triggerFeedback]);

  /**
   * Markdown だけを保存し、結果を通知する。画像の参照は、API の絶対 URL にする。
   */
  const handleDownloadMarkdown = useCallback(async () => {
    if (downloading) return;
    setDownloading('markdown');
    try {
      const { createMarkdownDownload } =
        await import('../../lib/download/archive');
      const download = await createMarkdownDownload(
        title,
        rawMarkdown,
        getApiBaseUrl(),
      );
      saveBlob(download.blob, download.fileName);
      triggerFeedback(
        'download-markdown',
        `${download.fileName} を保存しました。`,
      );
    } catch (error) {
      console.error('Markdown のダウンロードに失敗。', error);
      triggerFeedback('action', 'Markdownのダウンロードに失敗しました。');
    } finally {
      setDownloading(null);
    }
  }, [downloading, rawMarkdown, title, triggerFeedback]);

  /** Markdown本文からBlob URLを生成し、別タブでプレーンテキストを開く。 */
  const handleOpenRaw = useCallback(() => {
    const blob = new Blob([rawMarkdown], {
      type: 'text/markdown;charset=utf-8',
    });
    const blobUrl = URL.createObjectURL(blob);
    window.open(blobUrl, '_blank', 'noopener,noreferrer');
  }, [rawMarkdown]);

  /** 印刷のダイアログを開く。「PDF として保存」を選べば、閲覧ページの見た目の PDF になる。 */
  const handlePrint = useCallback(() => {
    try {
      printDocumentAsPdf(window, title);
    } catch (error) {
      console.error('印刷に失敗。', error);
      triggerFeedback('action', '印刷を開けませんでした。');
    }
  }, [title, triggerFeedback]);

  /** 編集操作のハンドラー。 */
  const handleEdit = useCallback(() => {
    if (onEdit) {
      onEdit();
    } else if (typeof window !== 'undefined') {
      window.location.href = `/p/${documentId}/edit`;
    }
  }, [documentId, onEdit]);

  /** 有効期限延長操作のハンドラー。 */
  const handleRenew = useCallback(() => {
    if (onRenew) {
      onRenew();
    } else {
      setOpenDialog('renew');
    }
  }, [onRenew]);

  /** 削除操作のハンドラー。 */
  const handleDelete = useCallback(() => {
    if (onDelete) {
      onDelete();
    } else {
      setOpenDialog('delete');
    }
  }, [onDelete]);

  /** 匿名ドキュメントの所有権をアカウントへ移譲するハンドラー。 */
  const handleClaim = useCallback(async () => {
    if (!currentUser) {
      setOpenDialog('login');
      return;
    }

    const tokens = getDocumentTokens(documentId);
    if (!tokens?.editToken) {
      triggerFeedback('claim', '特権管理トークンが見つかりません。');
      return;
    }

    setIsClaiming(true);
    try {
      const res = await claimDocument(documentId, tokens.editToken);
      setClaimedOwner({
        ownerUserId: res.ownerUserId,
        ownerProvider: res.ownerProvider,
      });
      addMyDocumentId(documentId);
      triggerFeedback('claim', 'アカウントに保存しました。');
    } catch (error) {
      const message =
        error instanceof Error ? error.message : '所有権の移譲に失敗しました。';
      triggerFeedback('claim', message);
    } finally {
      setIsClaiming(false);
    }
  }, [currentUser, documentId, triggerFeedback]);

  /** 有効期限の残り時間表示テキスト。 */
  const remainingText = useMemo(
    () => formatRemainingTime(expiresAt),
    [expiresAt],
  );

  /** 猶予の期間中の文書に添える、猶予の残りの表示。猶予の期間中でなければ `null`。 */
  const graceNote = useMemo(() => formatGraceNote(expiresAt), [expiresAt]);

  /** 日本語ロケールで整形した公開日文字列。 */
  const formattedCreatedDate = useMemo(
    () => formatDate(createdAt),
    [createdAt],
  );

  const isOwner = tokenRole === 'edit';
  const isEditor = tokenRole === 'modify';
  const hasManagementPermission = isOwner || isEditor || isSessionOwner;
  /** 整理 (所属先とタグの付け替え) ができるか。`edit` トークン、ログイン中の所有者、所属先のフォルダの管理者。 */
  const canOrganize =
    tags !== undefined && (isOwner || isSessionOwner || isFolderAdmin);
  /** 再公開できるか。文書の編集の権限 (`edit` トークン、ログイン中の所有者) が要る。フォルダ管理者はできない。 */
  const canRenew = isOwner || isSessionOwner;
  /** 削除できるか。再公開の権限に加え、所属先のフォルダの管理者もできる。 */
  const canDelete = canRenew || isFolderAdmin;
  /** 整理の対象として、モーダルに渡す文書。タグが分からない文書は、整理させない。 */
  const organizeTarget = useMemo<OrganizeTargetDocument | null>(
    () => (tags === undefined ? null : { id: documentId, title, folder, tags }),
    [documentId, title, folder, tags],
  );

  return (
    <div className="relative z-10 flex flex-col border-b border-neutral-800 bg-neutral-900/60 backdrop-blur-md print:hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex flex-wrap items-center gap-2.5 text-xs text-neutral-400">
          <span>公開日: {formattedCreatedDate}</span>
          <span className="text-neutral-700">•</span>
          <div
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium ${
              expiresAt === null || remainingText === '-'
                ? 'bg-neutral-800 text-neutral-300'
                : remainingText === '期限切れ'
                  ? 'bg-red-500/10 text-red-400'
                  : 'bg-amber-500/10 text-amber-300'
            }`}
          >
            <ClockIcon className="size-3" />
            <span>{remainingText}</span>
          </div>
          {graceNote && (
            <span
              className="text-xs text-red-300/90"
              title={describeGracePeriod()}
            >
              {graceNote}
            </span>
          )}

          {visibility === 'protected' && (
            <div
              className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-300"
              title="パスコードで保護されたドキュメント"
            >
              <LockIcon className="size-3 text-amber-400" />
              <span>保護中</span>
            </div>
          )}

          {isMounted && hasManagementPermission && (
            <div
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${
                isOwner || isSessionOwner
                  ? 'border border-emerald-500/20 bg-emerald-500/10 text-emerald-300'
                  : 'border border-cyan-500/20 bg-cyan-500/10 text-cyan-300'
              }`}
            >
              {isOwner || isSessionOwner ? (
                <>
                  <ShieldCheckIcon className="size-3 text-emerald-400" />
                  {/* 管理用のトークンを持たない所有者は、トークンの保持者である作成者とは区別する。 */}
                  <span>{isOwner ? '作成者' : '所有者'}</span>
                </>
              ) : (
                <>
                  <KeyIcon className="size-3 text-cyan-400" />
                  <span>共同編集</span>
                </>
              )}
            </div>
          )}

          {isMounted && isOwner && claimedOwner && (
            <div
              className="inline-flex items-center gap-1 rounded-full border border-purple-500/30 bg-purple-500/10 px-2 py-0.5 text-xs font-medium text-purple-300"
              title="アカウント連携済みドキュメント"
            >
              <UserCheckIcon className="size-3 text-purple-400" />
              <span>アカウント所有</span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isMounted &&
            (hasManagementPermission || canOrganize || canDelete) && (
              <div className="flex items-center gap-1.5 border-r border-neutral-700/60 pr-2">
                {canOrganize && (
                  <button
                    type="button"
                    onClick={() => setOpenDialog('organize')}
                    className="inline-flex items-center gap-1 rounded-md border border-neutral-700 bg-neutral-800/80 px-2.5 py-1.5 text-xs font-medium text-neutral-200 transition-colors hover:border-neutral-600 hover:bg-neutral-700 focus:ring-1 focus:ring-blue-500 focus:outline-none"
                    title="フォルダへの移動とタグの付け替え"
                  >
                    <FolderIcon className="size-3.5 text-neutral-300" />
                    <span>整理</span>
                  </button>
                )}

                {hasManagementPermission && (
                  <button
                    type="button"
                    onClick={handleEdit}
                    className="inline-flex items-center gap-1 rounded-md border border-blue-500/30 bg-blue-500/10 px-2.5 py-1.5 text-xs font-medium text-blue-300 transition-colors hover:border-blue-500/50 hover:bg-blue-500/20 focus:ring-1 focus:ring-blue-500 focus:outline-none"
                    title="ドキュメント本文を編集"
                  >
                    <EditIcon className="size-3.5 text-blue-400" />
                    <span>編集</span>
                  </button>
                )}

                {hasManagementPermission && (
                  <a
                    href={`/p/${documentId}/collab`}
                    className="inline-flex items-center gap-1 rounded-md border border-neutral-700 bg-neutral-800/80 px-2.5 py-1.5 text-xs font-medium text-neutral-200 transition-colors hover:border-neutral-600 hover:bg-neutral-700 focus:ring-1 focus:ring-blue-500 focus:outline-none"
                    title="複数人で、同時に本文を編集"
                  >
                    <PersonIcon className="size-3.5 text-emerald-400" />
                    <span>同時編集</span>
                  </a>
                )}

                {isOwner && (
                  <>
                    {!claimedOwner && (
                      <button
                        ref={claimButtonRef}
                        type="button"
                        onClick={handleClaim}
                        disabled={isClaiming}
                        className="inline-flex items-center gap-1 rounded-md border border-purple-500/30 bg-purple-500/10 px-2.5 py-1.5 text-xs font-medium text-purple-300 transition-colors hover:border-purple-500/50 hover:bg-purple-500/20 focus:ring-1 focus:ring-purple-500 focus:outline-none disabled:opacity-50"
                        title="このドキュメントをアカウントの管理下に保存"
                      >
                        <UserCheckIcon className="size-3.5 text-purple-400" />
                        <span>
                          {isClaiming ? '保存中...' : 'アカウント保存'}
                        </span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={handleCopyAdminUrl}
                      className="inline-flex items-center gap-1 rounded-md border border-neutral-700 bg-neutral-800/80 px-2.5 py-1.5 text-xs font-medium text-neutral-200 transition-colors hover:border-neutral-600 hover:bg-neutral-700 focus:ring-1 focus:ring-blue-500 focus:outline-none"
                      title="管理権限付きURLをコピー(他端末引き継ぎ用)"
                    >
                      <KeyIcon className="size-3.5 text-amber-400" />
                      <SwapLabel
                        isDone={feedbackTarget === 'admin-url'}
                        idleLabel="管理URL"
                        doneLabel="コピー完了"
                      />
                    </button>
                  </>
                )}

                {canRenew && (
                  <button
                    type="button"
                    onClick={handleRenew}
                    className="inline-flex items-center gap-1 rounded-md border border-neutral-700 bg-neutral-800/80 px-2.5 py-1.5 text-xs font-medium text-neutral-200 transition-colors hover:border-neutral-600 hover:bg-neutral-700 focus:ring-1 focus:ring-blue-500 focus:outline-none"
                    title="ドキュメントの有効期限を延長"
                  >
                    <RenewIcon className="size-3.5 text-neutral-300" />
                    <span>延長</span>
                  </button>
                )}

                {canDelete && (
                  <button
                    type="button"
                    onClick={handleDelete}
                    className="inline-flex items-center gap-1 rounded-md border border-red-500/20 bg-red-500/10 px-2.5 py-1.5 text-xs font-medium text-red-300 transition-colors hover:border-red-500/40 hover:bg-red-500/20 focus:ring-1 focus:ring-red-500 focus:outline-none"
                    title="ドキュメントを削除"
                  >
                    <TrashIcon className="size-3.5 text-red-400" />
                    <span>削除</span>
                  </button>
                )}
              </div>
            )}

          <button
            type="button"
            onClick={handleCopyMarkdown}
            className="inline-flex items-center gap-1.5 rounded-md border border-neutral-700 bg-neutral-800/80 px-2.5 py-1.5 text-xs font-medium text-neutral-200 transition-colors hover:border-neutral-600 hover:bg-neutral-700 focus:ring-1 focus:ring-blue-500 focus:outline-none"
            title="Markdown本文をクリップボードにコピー"
          >
            {feedbackTarget === 'markdown' ? (
              <CheckIcon className="size-3.5 text-emerald-400" />
            ) : (
              <CopyIcon className="size-3.5 text-neutral-400" />
            )}
            <SwapLabel
              isDone={feedbackTarget === 'markdown'}
              idleLabel="Markdown"
              doneLabel="コピー完了"
            />
          </button>

          <button
            type="button"
            onClick={handleCopyUrl}
            className="inline-flex items-center gap-1.5 rounded-md border border-neutral-700 bg-neutral-800/80 px-2.5 py-1.5 text-xs font-medium text-neutral-200 transition-colors hover:border-neutral-600 hover:bg-neutral-700 focus:ring-1 focus:ring-blue-500 focus:outline-none"
            title="共有リンクURLをコピー(ハッシュなし)"
          >
            {feedbackTarget === 'url' ? (
              <CheckIcon className="size-3.5 text-emerald-400" />
            ) : (
              <LinkIcon className="size-3.5 text-neutral-400" />
            )}
            <SwapLabel
              isDone={feedbackTarget === 'url'}
              idleLabel="URL共有"
              doneLabel="コピー完了"
            />
          </button>

          <button
            type="button"
            onClick={handleOpenRaw}
            className="inline-flex items-center gap-1.5 rounded-md border border-neutral-700 bg-neutral-800/80 px-2.5 py-1.5 text-xs font-medium text-neutral-200 transition-colors hover:border-neutral-600 hover:bg-neutral-700 focus:ring-1 focus:ring-blue-500 focus:outline-none"
            title="別タブでMarkdownプレーンテキストを表示"
          >
            <RawTextIcon className="size-3.5 text-neutral-400" />
            <span>Raw</span>
          </button>

          {canDownloadArchive && (
            <button
              type="button"
              onClick={handleDownloadArchive}
              disabled={downloading !== null}
              aria-busy={downloading === 'archive'}
              className="inline-flex items-center gap-1.5 rounded-md border border-neutral-700 bg-neutral-800/80 px-2.5 py-1.5 text-xs font-medium text-neutral-200 transition-colors hover:border-neutral-600 hover:bg-neutral-700 focus:ring-1 focus:ring-blue-500 focus:outline-none disabled:opacity-50"
              title="画像を同梱したzipを保存"
            >
              {feedbackTarget === 'download-archive' ? (
                <CheckIcon className="size-3.5 text-emerald-400" />
              ) : (
                <DownloadIcon className="size-3.5 text-neutral-400" />
              )}
              <SwapLabel
                isDone={feedbackTarget === 'download-archive'}
                idleLabel={downloading === 'archive' ? '作成中...' : 'zip保存'}
                doneLabel="保存完了"
              />
            </button>
          )}

          <button
            type="button"
            onClick={handleDownloadMarkdown}
            disabled={downloading !== null}
            aria-busy={downloading === 'markdown'}
            className="inline-flex items-center gap-1.5 rounded-md border border-neutral-700 bg-neutral-800/80 px-2.5 py-1.5 text-xs font-medium text-neutral-200 transition-colors hover:border-neutral-600 hover:bg-neutral-700 focus:ring-1 focus:ring-blue-500 focus:outline-none disabled:opacity-50"
            title="Markdownだけを保存 (画像はhttpsのURLで参照)"
          >
            {feedbackTarget === 'download-markdown' ? (
              <CheckIcon className="size-3.5 text-emerald-400" />
            ) : (
              <DownloadIcon className="size-3.5 text-neutral-400" />
            )}
            <SwapLabel
              isDone={feedbackTarget === 'download-markdown'}
              idleLabel=".md保存"
              doneLabel="保存完了"
            />
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="inline-flex items-center gap-1.5 rounded-md border border-neutral-700 bg-neutral-800/80 px-2.5 py-1.5 text-xs font-medium text-neutral-200 transition-colors hover:border-neutral-600 hover:bg-neutral-700 focus:ring-1 focus:ring-blue-500 focus:outline-none"
            title="印刷、またはPDFとして保存"
          >
            <DownloadIcon className="size-3.5 text-neutral-400" />
            <span>印刷 / PDF</span>
          </button>
        </div>
      </div>

      {/*
       * 通知のライブリージョン。文言付きの要素を通知の時点で足すと、最初の通知が読み上げられない場合があるため、
       * 文言の無い状態で常に置き、中の文言だけを出し入れする。
       * 文言の出し入れでボタンの位置を動かさないよう、ボタンの並びには入れず、アクションバーの下の右端に重ねる。
       */}
      <span
        role="status"
        className="pointer-events-none absolute top-full right-4 mt-2 sm:right-6"
      >
        {feedbackMessage && (
          <span className="block max-w-xs animate-fade-in rounded-lg border border-neutral-700 bg-neutral-900/95 px-3 py-2 text-xs font-medium text-emerald-400 shadow-2xl">
            {feedbackMessage}
          </span>
        )}
      </span>

      {/*
        閉じた `<dialog>` を隠すブラウザの既定の `display: none` を打ち消さないよう、`flex` は `open:flex` に限る。
        画面全体を覆うため、既定の幅と高さの上限、文字色 (`CanvasText`) も打ち消す。
        自身の背景で画面を覆うため、既定の `::backdrop` の半透明の黒は透明にし、重ねて暗くしない。
      */}
      {/*
       * 整理のモーダルは、`document.body` へ描画する。
       * このバーは `backdrop-filter` を持つため、その中の `fixed` の要素は画面ではなくバーを基準にしてしまう。
       */}
      {openDialog === 'organize' &&
        organizeTarget &&
        createPortal(
          <Suspense fallback={MODAL_LOADING_FALLBACK}>
            <DocumentOrganizeModal
              document={organizeTarget}
              token={getDocumentTokens(documentId)?.editToken ?? null}
              isSignedIn={isAuthResolved ? currentUser !== null : null}
              onClose={() => setOpenDialog(null)}
              onOrganized={() => window.location.reload()}
            />
          </Suspense>,
          document.body,
        )}

      {/* 再公開と削除のモーダルも、整理と同じ理由で `document.body` へ描画する。 */}
      {openDialog === 'renew' &&
        createPortal(
          <Suspense fallback={MODAL_LOADING_FALLBACK}>
            <DocumentRenewModal
              document={{ id: documentId, title, expiresAt }}
              token={getDocumentTokens(documentId)?.editToken ?? null}
              // 所有者のいる文書だけ、無期限にできる。
              allowNever={claimedOwner !== null || isSessionOwner}
              onClose={() => setOpenDialog(null)}
              onRenewed={() => window.location.reload()}
            />
          </Suspense>,
          document.body,
        )}
      {openDialog === 'delete' &&
        createPortal(
          <Suspense fallback={MODAL_LOADING_FALLBACK}>
            <DocumentDeleteModal
              document={{ id: documentId, title }}
              token={getDocumentTokens(documentId)?.editToken ?? null}
              onClose={() => setOpenDialog(null)}
              onDeleted={() => {
                // 削除した文書の、このブラウザの記録を消す。
                removeDocumentTokens(documentId);
                removeMyDocumentId(documentId);
                // 削除した文書のページを、履歴に残さない。
                window.location.replace('/documents?mine=1');
              }}
            />
          </Suspense>,
          document.body,
        )}

      {openDialog === 'login' && (
        <dialog
          ref={loginDialogRef}
          aria-labelledby={LOGIN_MODAL_TITLE_ID}
          onClose={handleLoginDialogClose}
          onClick={handleLoginDialogClick}
          className="fixed inset-0 z-50 size-full max-h-none max-w-none animate-fade-in items-center justify-center bg-black/60 p-4 text-inherit backdrop-blur-sm backdrop:bg-transparent open:flex"
        >
          <div className="w-full max-w-sm rounded-xl border border-neutral-800 bg-neutral-900 p-6 shadow-2xl">
            <h2
              id={LOGIN_MODAL_TITLE_ID}
              className="text-base font-semibold text-neutral-100"
            >
              アカウントに保存
            </h2>
            <p className="mt-2 text-xs text-neutral-400">
              ドキュメントをアカウントに保存すると、別の端末からでも管理・編集できるようになります。
            </p>
            <div className="mt-5 space-y-2.5">
              <a
                ref={firstLoginLinkRef}
                href={`${getApiBaseUrl()}/api/auth/github?return_to=${encodeURIComponent(
                  typeof window !== 'undefined'
                    ? window.location.pathname + window.location.hash
                    : '',
                )}`}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-neutral-800 px-4 py-2.5 text-xs font-medium text-neutral-200 transition-colors hover:bg-neutral-700"
              >
                <span>GitHubでログインして保存</span>
              </a>
              <a
                href={`${getApiBaseUrl()}/api/auth/discord?return_to=${encodeURIComponent(
                  typeof window !== 'undefined'
                    ? window.location.pathname + window.location.hash
                    : '',
                )}`}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#5865F2]/20 px-4 py-2.5 text-xs font-medium text-[#5865F2] transition-colors hover:bg-[#5865F2]/30"
              >
                <span>Discordでログインして保存</span>
              </a>
            </div>
            <div className="mt-4 text-center">
              <button
                type="button"
                onClick={() => loginDialogRef.current?.close()}
                className="text-xs text-neutral-500 hover:text-neutral-300"
              >
                キャンセル
              </button>
            </div>
          </div>
        </dialog>
      )}
    </div>
  );
};
