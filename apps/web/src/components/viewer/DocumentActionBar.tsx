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
import { claimDocument } from '../../lib/api/client';
import {
  fetchCurrentUserShared,
  fetchDocumentOwnershipShared,
} from '../../lib/api/sharedSessionRequests';
import {
  consumeTokenFromUrlHash,
  getDocumentTokenRole,
  getDocumentTokens,
  removeDocumentTokens,
  type DocumentTokenRole,
} from '../../lib/storage';
import {
  addMyDocumentId,
  removeMyDocumentId,
} from '../../lib/storage/myDocuments';
import type { OrganizeTargetDocument } from '../documentActions/DocumentOrganizeModal';
import type { DownloadAttachment } from '../../lib/download/archivePlan';
import {
  formatGraceNote,
  formatRemainingTime,
} from '../../lib/documents/expiry';
import { describeGracePeriod } from '../../lib/documents/gracePeriod';
import { formatDate } from '../../lib/format/dateTime';
import { useOwnedFolders } from '../folders/useOwnedFolders';
import { printDocumentAsPdf } from '../../lib/viewer/printDocument';
import { useActionFeedback } from './useActionFeedback';
import { useDocumentDownload } from './useDocumentDownload';
import { LoginRequiredDialog } from './LoginRequiredDialog';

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
 * 閲覧者向けに、Markdown と URL のコピー、Raw 表示、Markdown と zip の保存、印刷 (PDF) を提供する。
 * zip の保存は、同梱できる画像がある文書にだけ出す。
 * 保持しているトークン、ログイン中のユーザー、フォルダの管理権限に応じて、整理、編集と同時編集、
 * アカウントへの保存と管理 URL、有効期限の延長、削除の操作を加える。
 *
 * 権限と、追加で出る操作の対応は次のとおりである。複数の権限を持つ場合は、操作を合わせて出す。
 * 所有者の照会は、トークンを持たない場合にだけ行う。
 * 整理は、文書のタグが分かる場合にだけ出す。
 *
 * ```mermaid
 * flowchart LR
 *   Edit["edit トークン"] --> Keys["アカウント保存（未保存の場合）、<br>管理 URL"]
 *   Edit --> Full["編集、同時編集、延長、<br>削除、整理"]
 *   Owner["トークンが無い<br>ログイン中の所有者"] --> Full
 *   Modify["modify トークン"] --> Write["編集、同時編集"]
 *   Admin["所属先のフォルダの管理者"] --> Manage["削除、整理"]
 * ```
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
  const {
    target: feedbackTarget,
    message: feedbackMessage,
    notify: triggerFeedback,
  } = useActionFeedback();
  const {
    downloading,
    canDownloadArchive,
    downloadArchive: handleDownloadArchive,
    downloadMarkdown: handleDownloadMarkdown,
  } = useDocumentDownload({
    title,
    rawMarkdown,
    attachments,
    notify: triggerFeedback,
  });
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
  /** ログイン状態と、所有者の照会が済んだか。失敗した場合も、確かめ終えたものとして `true` にする。 */
  const [isAuthResolved, setIsAuthResolved] = useState(false);

  /** 「アカウント保存」のボタン。ログインのモーダルを閉じたときにフォーカスを戻す。 */
  const claimButtonRef = useRef<HTMLButtonElement>(null);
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
  // 鍵にフォルダの ID を含め、所属先が変わったら一覧を取り直す。前の判定は持ち越さない。
  const { folders: ownedFolders, error: folderAdminError } = useOwnedFolders(
    undefined,
    needsFolderAdminCheck,
    needsFolderAdminCheck
      ? JSON.stringify([
          currentUser.provider,
          currentUser.providerUserId,
          folderId,
        ])
      : '',
  );
  /**
   * ログイン中のアカウントが、文書の所属先のフォルダの管理者か。
   * 自分のフォルダの一覧に所属先が含まれるときだけ真。確かめられない場合は管理者にしない。
   */
  const isFolderAdmin = ownedFolders.some((item) => item.id === folderId);

  useEffect(() => {
    if (folderAdminError !== null) {
      console.warn('フォルダの管理者かの確認に失敗。', folderAdminError);
    }
  }, [folderAdminError]);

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
  const remainingText = formatRemainingTime(expiresAt);

  /** 猶予の期間中の文書に添える、猶予の残りの表示。猶予の期間中でなければ `null`。 */
  const graceNote = formatGraceNote(expiresAt);

  /** 日本語ロケールで整形した公開日文字列。 */
  const formattedCreatedDate = formatDate(createdAt);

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

        <div className="flex flex-wrap items-center gap-2 whitespace-nowrap">
          {isMounted &&
            (hasManagementPermission || canOrganize || canDelete) && (
              <div className="flex basis-full flex-wrap items-center gap-1.5">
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
        <LoginRequiredDialog onClose={handleLoginDialogClose} />
      )}
    </div>
  );
};
