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
  CheckIcon,
  LinkIcon,
  ClockIcon,
  RawTextIcon,
  DownloadIcon,
  EditIcon,
  PersonIcon,
  TrashIcon,
  RenewIcon,
  ChevronRightIcon,
  MarkdownCopyIcon,
  MoreHorizIcon,
  HistoryIcon,
  HistoryOffIcon,
  PhotoIcon,
  KeyIcon,
  UserCheckIcon,
  FolderIcon,
} from '../svg/ActionIcons';
import { WarningSvg } from '../svg';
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
  isExpiringSoon,
} from '../../lib/documents/expiry';
import { describeGracePeriodSummary } from '../../lib/documents/gracePeriod';
import { formatDate } from '../../lib/format/dateTime';
import { useOwnedFolders } from '../folders/useOwnedFolders';
import { printDocumentAsPdf } from '../../lib/viewer/printDocument';
import { buildAdminUrl, buildShareUrl } from '../../lib/viewer/documentUrls';
import { VISIBILITY_DISPLAY } from '../documentActions/visibilityDisplay';
import { useActionFeedback } from './useActionFeedback';
import { useDocumentDownload } from './useDocumentDownload';
import {
  RowActionMenu,
  type RowActionMenuItem,
} from '../documentActions/RowActionMenu';
import { buttonClass } from '../ui/classes';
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
  /** 履歴を保存しているか。 */
  revisionsEnabled?: boolean;
  /** 履歴の保存の切り替えを求めるコールバック。`edit` の権限を持つ場合にだけ渡す。省くと、項目を出さない。 */
  onRequestRevisions?: (nextEnabled: boolean) => void;
}

/**
 * ドキュメント閲覧用のアクションバーコンポーネント。
 *
 * 閲覧者向けの操作は、「URLをコピー」と「ダウンロード」の 2 つである。「ダウンロード」には、
 * Markdown の保存とコピー、画像付きの zip、原文の表示、印刷 (PDF) をまとめる。
 * zip の保存は、同梱できる画像がある文書にだけ出す。
 * 保持しているトークン、ログイン中のユーザー、フォルダの管理権限に応じて、「編集」のボタンと「⋯」のメニューを加える。
 * 「⋯」には、整理、有効期限の延長、同時編集、管理用URLのコピー、アカウントへの保存、履歴の保存の切り替え、削除が入る。
 *
 * 権限と、追加で出る操作の対応は次のとおりである。複数の権限を持つ場合は、操作を合わせて出す。
 * 所有者の照会は、トークンを持たない場合にだけ行う。
 * 整理は、文書のタグが分かる場合にだけ出す。
 *
 * ```mermaid
 * flowchart LR
 *   Edit["edit トークン"] --> Keys["アカウントに保存（未保存の場合）、<br>管理用URLをコピー"]
 *   Edit --> Full["編集、同時編集、延長、<br>履歴の保存の切り替え、<br>削除、整理"]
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
  revisionsEnabled = false,
  onRequestRevisions,
}) => {
  const {
    target: feedbackTarget,
    message: feedbackMessage,
    isError: isFeedbackError,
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

  /** 「⋯」のボタン。ログインのモーダルを閉じたときにフォーカスを戻す。 */
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  /**
   * ログインのモーダルの `close` イベントで、モーダルを除き、「⋯」のボタンへフォーカスを戻す。
   *
   * Esc キー、「キャンセル」、背景のクリックのどれで閉じても、この経路を通る。
   * Safari はクリックしたボタンへフォーカスを移さず、ブラウザの既定の復帰に頼れないため、明示的に戻す。
   */
  const handleLoginDialogClose = useCallback(() => {
    setOpenDialog(null);
    moreButtonRef.current?.focus();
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
      triggerFeedback('markdown', 'コピーに失敗しました。', true);
    }
  }, [rawMarkdown, triggerFeedback]);

  /**
   * ドキュメント共有URLをクリップボードへコピーする。
   * トークン漏洩防止のため、ハッシュを除いた正規パーマリンクをコピーする。
   */
  const handleCopyUrl = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(buildShareUrl());
      triggerFeedback('url', 'URLをコピーしました。');
    } catch (_error) {
      triggerFeedback('url', 'コピーに失敗しました。', true);
    }
  }, [triggerFeedback]);

  /** 特権管理URL(別ブラウザ共有用ハッシュ付き)をクリップボードへコピーする。 */
  const handleCopyAdminUrl = useCallback(async () => {
    try {
      const tokens = getDocumentTokens(documentId);
      if (!tokens?.editToken) {
        triggerFeedback('admin-url', '編集用トークンが見つかりません。', true);
        return;
      }
      await navigator.clipboard.writeText(buildAdminUrl(tokens.editToken));
      triggerFeedback('admin-url', '管理用URLをコピーしました。');
    } catch (_error) {
      triggerFeedback('admin-url', 'コピーに失敗しました。', true);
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
      triggerFeedback('action', '印刷を開けませんでした。', true);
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
      triggerFeedback('claim', '編集用トークンが見つかりません。', true);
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
      triggerFeedback('claim', message, true);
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

  const isExpired = remainingText === '期限切れ';
  /** 期限の表示に枠を付けるか。注意が要る状態 (期限切れと、残り 3 日以内) だけに付ける。 */
  const needsAttention = isExpired || isExpiringSoon(expiresAt);
  /**
   * 公開範囲の表示。`folder` が省かれた文書は、限定公開かパスコード保護のフォルダに属し、
   * 文書の設定だけでは実際の公開範囲が分からないため、パスコード保護の文書を除いて出さない。
   */
  const visibilityDisplay =
    visibility && (folder !== undefined || visibility === 'protected')
      ? VISIBILITY_DISPLAY[visibility]
      : undefined;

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

  /** 「ダウンロード」のメニューの項目。 */
  const downloadItems: RowActionMenuItem[] = [
    {
      key: 'download-markdown',
      label: 'Markdownをダウンロード',
      description: 'Markdownだけを保存 (画像はhttpsのURLで参照)',
      icon: <DownloadIcon className="size-4 text-fg-muted" />,
      isDisabled: downloading !== null,
      onSelect: () => void handleDownloadMarkdown(),
    },
    ...(canDownloadArchive
      ? [
          {
            key: 'download-archive',
            label: '画像付きのzip',
            description: '画像を同梱したzipを保存',
            icon: <PhotoIcon className="size-4 text-fg-muted" />,
            isDisabled: downloading !== null,
            onSelect: () => void handleDownloadArchive(),
          },
        ]
      : []),
    {
      key: 'copy-markdown',
      label: 'Markdownをコピー',
      icon: <MarkdownCopyIcon className="size-4 text-fg-muted" />,
      onSelect: () => void handleCopyMarkdown(),
    },
    {
      key: 'raw',
      label: '原文を表示',
      description: '別のタブで、Markdownの原文を表示',
      icon: <RawTextIcon className="size-4 text-fg-muted" />,
      onSelect: handleOpenRaw,
    },
    {
      key: 'print',
      label: '印刷 / PDF',
      icon: <DownloadIcon className="size-4 text-fg-muted" />,
      onSelect: handlePrint,
    },
  ];

  /** 「⋯」のメニューの項目。権限が無ければ空になり、「⋯」を出さない。 */
  const moreItems: RowActionMenuItem[] = !isMounted
    ? []
    : [
        ...(canOrganize
          ? [
              {
                key: 'organize',
                label: '整理',
                description: 'フォルダへの移動とタグの付け替え',
                icon: <FolderIcon className="size-4 text-fg-muted" />,
                onSelect: () => setOpenDialog('organize'),
              },
            ]
          : []),
        ...(canRenew
          ? [
              {
                key: 'renew',
                label: '延長',
                description: '今の時刻から有効期限を数え直す',
                icon: <RenewIcon className="size-4 text-fg-muted" />,
                onSelect: handleRenew,
              },
            ]
          : []),
        ...(hasManagementPermission
          ? [
              {
                key: 'collab',
                label: '同時編集',
                description: '複数人で、同時に本文を編集',
                icon: <PersonIcon className="size-4 text-fg-muted" />,
                href: `/p/${documentId}/collab`,
              },
            ]
          : []),
        ...(isOwner
          ? [
              {
                key: 'admin-url',
                label: '管理用URLをコピー',
                description: '他の端末で管理するためのURLをコピー',
                icon: <KeyIcon className="size-4 text-fg-muted" />,
                onSelect: () => void handleCopyAdminUrl(),
              },
            ]
          : []),
        ...(isOwner && !claimedOwner
          ? [
              {
                key: 'claim',
                label: isClaiming ? '保存中...' : 'アカウントに保存',
                description: 'この文書をアカウントの管理下に保存',
                icon: <UserCheckIcon className="size-4 text-fg-muted" />,
                isDisabled: isClaiming,
                onSelect: () => void handleClaim(),
              },
            ]
          : []),
        ...(onRequestRevisions
          ? [
              {
                key: 'revisions',
                label: revisionsEnabled
                  ? '履歴の保存をやめる'
                  : '履歴の保存を始める',
                description: revisionsEnabled
                  ? '履歴の保存をやめ、履歴をすべて削除'
                  : '本文を更新する前の版を、履歴として保存',
                icon: revisionsEnabled ? (
                  <HistoryOffIcon className="size-4 text-fg-muted" />
                ) : (
                  <HistoryIcon className="size-4 text-fg-muted" />
                ),
                onSelect: () => onRequestRevisions(!revisionsEnabled),
              },
            ]
          : []),
        ...(canDelete
          ? [
              {
                key: 'delete',
                label: '削除',
                description: '文書を削除',
                icon: <TrashIcon className="size-4 text-red-300" />,
                isDestructive: true,
                onSelect: handleDelete,
              },
            ]
          : []),
      ];

  const isArchiving = downloading === 'archive';
  /**
   * 時間のかかる操作の途中経過。通知が無い間は、通知の領域に出す。
   * メニューを閉じた後や、ボタンの文言を隠す幅でも分かり、読み上げられる。
   */
  const progressMessage = isArchiving
    ? 'zipを作成中...'
    : isClaiming
      ? 'アカウントに保存中...'
      : null;
  const statusMessage = feedbackMessage ?? progressMessage;
  /** 通知の配色。失敗は赤、完了は緑、途中経過は本文の色にする。 */
  const statusClass = !feedbackMessage
    ? 'border-line-strong text-fg'
    : isFeedbackError
      ? 'border-danger/40 text-danger'
      : 'border-line-strong text-success';

  return (
    <div className="relative z-10 flex flex-col print:hidden">
      <div className="flex flex-col items-start gap-3 py-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-fg-muted">
          <span>{formattedCreatedDate} 公開</span>
          {needsAttention ? (
            <span
              className={`inline-flex items-center gap-1 rounded-sm border px-1.5 ${
                isExpired
                  ? 'border-danger/40 text-danger'
                  : 'border-warning/40 text-warning'
              }`}
            >
              <ClockIcon className="size-3" />
              {remainingText}
            </span>
          ) : (
            <span>{remainingText}</span>
          )}
          {graceNote && <span className="text-danger">{graceNote}</span>}
          {visibilityDisplay && (
            <span className="inline-flex items-center gap-1">
              <visibilityDisplay.Icon className="size-3.5" />
              {visibilityDisplay.label}
            </span>
          )}
          {isMounted && hasManagementPermission && (
            // 管理用のトークンを持たない所有者は、トークンの保持者である作成者とは区別する。
            <span>
              {isOwner
                ? 'あなたが作成'
                : isSessionOwner
                  ? 'あなたが所有'
                  : '編集権限あり'}
            </span>
          )}
          {isMounted && isOwner && claimedOwner && (
            <span title="アカウントに保存済みの文書">アカウント所有</span>
          )}
        </div>
        {graceNote && (
          <p className="text-xs text-fg-muted">
            {describeGracePeriodSummary()}
          </p>
        )}

        <div className="flex w-full items-center gap-2 max-[375px]:gap-1">
          <button
            type="button"
            onClick={handleCopyUrl}
            className={buttonClass('primary')}
            title="URLをコピー (見出しや行の指定なし)"
          >
            {feedbackTarget === 'url' && !isFeedbackError ? (
              <CheckIcon className="size-4" />
            ) : (
              <LinkIcon className="size-4" />
            )}
            <span>URLをコピー</span>
          </button>

          <RowActionMenu
            label="ダウンロード"
            align="start"
            isBusy={downloading !== null}
            triggerClassName={buttonClass('secondary', 'max-sm:px-3')}
            trigger={
              <>
                <DownloadIcon className="size-4" />
                <span className="max-sm:hidden">
                  {isArchiving ? '作成中...' : 'ダウンロード'}
                </span>
                <ChevronRightIcon className="size-4 rotate-90 max-sm:hidden" />
              </>
            }
            items={downloadItems}
          />

          {isMounted && (hasManagementPermission || moreItems.length > 0) && (
            <div className="ml-auto flex items-center gap-2 max-[375px]:gap-1">
              {hasManagementPermission && (
                <button
                  type="button"
                  onClick={handleEdit}
                  className={buttonClass('secondary', 'max-sm:px-3')}
                  title="文書の本文を編集"
                >
                  <EditIcon className="size-4" />
                  <span className="max-[375px]:sr-only">編集</span>
                </button>
              )}
              <RowActionMenu
                label="その他の操作"
                triggerRef={moreButtonRef}
                isBusy={isClaiming}
                triggerClassName={buttonClass('secondary', 'max-sm:px-3')}
                trigger={<MoreHorizIcon className="my-0.5 size-4" />}
                items={moreItems}
              />
            </div>
          )}
        </div>
      </div>

      {/*
       * 通知のライブリージョン。文言付きの要素を通知の時点で足すと、最初の通知が読み上げられない場合があるため、
       * 文言の無い状態で常に置き、中の文言だけを出し入れする。
       * 文言の出し入れでボタンの位置を動かさないよう、ボタンの並びには入れず、アクションバーの下の右端に重ねる。
       */}
      <span
        role="status"
        className="pointer-events-none absolute top-full right-0 mt-2"
      >
        {statusMessage && (
          <span
            className={`flex max-w-xs animate-fade-in items-center gap-1.5 rounded-surface border bg-surface px-3 py-2 text-xs font-medium ${statusClass}`}
          >
            {feedbackMessage &&
              (isFeedbackError ? (
                <WarningSvg className="size-4 shrink-0" />
              ) : (
                <CheckIcon className="size-4 shrink-0" />
              ))}
            {statusMessage}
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
       * このバーは重なりの順 (`z-10`) を持つため、中に描画すると、固定したヘッダーがモーダルの手前に出る。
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
