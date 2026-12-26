/**
 * 同時編集の画面本体。
 *
 * 参加者のパネル、本文のエディタ、プレビューを並べる。狭い画面では、3 つの内容をタブで切り替える。
 * 画面が狭く、指で操作する端末 (スマートフォン) では、閲覧のみとする。
 * 接続の状態と保存の状態は、別のチップで示す。
 *
 * @module
 */

import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
} from 'react';
import * as Y from 'yjs';
import { MAX_TITLE_LENGTH } from '@patto-md/shared';
import {
  useCollabPeers,
  useCollabSession,
  useCollabSnapshot,
  useSaveTracking,
} from '../../lib/collab/useCollabSession';
import {
  describeBanner,
  describeConnection,
  describeLeaveNotice,
  describeRevisionNotes,
  describeSave,
  describeSaveDetail,
} from '../../lib/collab/presentation';
import {
  useNarrowLayout,
  useViewOnlyDevice,
} from '../../lib/collab/useViewOnlyDevice';
import {
  BANNER_ACTION_LABELS,
  BannerView,
  PeerAvatars,
  PeerList,
  StatusChipView,
} from './CollabParts';
import {
  CollabTabBar,
  collabPanelId,
  collabTabId,
  type CollabTabId,
} from './CollabTabBar';
import { CollabPreview } from './CollabPreview';
import { InviteModal } from './InviteModal';
import { LeaveConfirmModal } from './LeaveConfirmModal';
import { useDebouncedTitleSync } from './useDebouncedTitleSync';
import { useLeaveFlow } from './useLeaveFlow';
import {
  PersonAddIcon,
  SaveIcon,
  SyncDisabledIcon,
  ChevronRightIcon,
} from '../svg';
import { isFocusLost, useFocusRequest } from '../../lib/ui/useFocusRequest';
import { useMediaQuery } from '../../lib/ui/useMediaQuery';
import { Button } from '../ui/Button';
import { buttonClass, TOUCH_TARGET_CLASS } from '../ui/classes';
import { TurnstileWidget } from '../turnstile';
import { useTurnstileToken } from '../turnstile/useTurnstileToken';
import { useCollabImageUpload } from './useCollabImageUpload';

/** CodeMirror は大きいため、同時編集の画面を開いたときだけ読み込む。 */
const CollabEditor = lazy(() => import('./CollabEditor'));

/** 参加者の欄を本文の左に出す幅。Tailwind の `lg` に合わせる。 */
const WIDE_LAYOUT_QUERY = '(min-width: 1024px)';

/** コピーの結果などの知らせを出しておく時間 (ミリ秒)。 */
const NOTICE_VISIBLE_MS = 5_000;

/** `CollabWorkspace` の `props`。 */
export interface CollabWorkspaceProps {
  /** 文書の ID。 */
  documentId: string;
  /** 文書の題名の初期値。 */
  initialTitle: string;
  /** 接続先 API のベース URL。 */
  apiBaseUrl: string;
  /** チケットの取得に使うトークンを返す。所有者のセッションで認可する場合は `null`。 */
  getToken: () => string | null;
  /** 自分の表示名。 */
  displayName: string;
  /** 文書の有効期限 (ISO 8601)。無期限は `null`。画像のアップロードの保管の期間を決めるために使う。 */
  expiresAt: string | null;
  /** 文書の作成日時 (ISO 8601)。 */
  createdAt: string;
  /** Cloudflare Turnstile のサイトキー。空の場合は、検証を行わない。 */
  turnstileSiteKey: string;
  /** 文書の履歴の保存が有効か。保護された文書など、分からない場合は `null`。省略時は `null`。 */
  revisionsEnabled?: boolean | null;
  /** 退出または終了の後に呼ぶ。接続は、呼ぶ前に閉じている。 */
  onLeave: () => void;
  /** 接続を作り直す。 */
  onRestart: () => void;
}

/**
 * 同時編集の画面本体。
 *
 * @param props - 文書、接続先、表示名と、画面遷移の通知。
 */
export function CollabWorkspace({
  documentId,
  initialTitle,
  apiBaseUrl,
  getToken,
  displayName,
  expiresAt,
  createdAt,
  turnstileSiteKey,
  revisionsEnabled = null,
  onLeave,
  onRestart,
}: CollabWorkspaceProps) {
  const session = useCollabSession({
    documentId,
    apiBaseUrl,
    getToken,
    displayName,
  });
  const snapshot = useCollabSnapshot(session?.connection ?? null);
  const peers = useCollabPeers(session?.awareness ?? null);
  const tracking = useSaveTracking(session, snapshot);
  const viewOnlyDevice = useViewOnlyDevice();
  const narrowLayout = useNarrowLayout();
  const isWideLayout = useMediaQuery(WIDE_LAYOUT_QUERY);
  const revisionNotes = describeRevisionNotes(revisionsEnabled);

  const [activeTab, setActiveTab] = useState<CollabTabId>('edit');
  const [previewVisible, setPreviewVisible] = useState(true);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const markdown = useYTextValue(session?.ytext ?? null);
  const imageErrorRef = useRef<HTMLDivElement>(null);
  const editPanelRef = useRef<HTMLElement>(null);
  const bannerRef = useRef<HTMLDivElement>(null);
  const requestFocus = useFocusRequest();
  /** 部屋の本文を一度でも受け取ったか。受け取る前に終了した場合は、空の本文を出さない。 */
  const [hasSynced, setHasSynced] = useState(false);
  if (snapshot.synced && !hasSynced) {
    setHasSynced(true);
  }
  const hasFailedToStart = snapshot.state === 'closed' && !hasSynced;

  const editable =
    snapshot.state === 'connected' &&
    snapshot.synced &&
    !viewOnlyDevice &&
    snapshot.readOnlyReason === null;

  // 画像のアップロードの署名には、Turnstile のトークンを 1 回ずつ使う。
  const turnstile = useTurnstileToken();
  const imageUpload = useCollabImageUpload({
    session,
    documentId,
    apiBaseUrl,
    getToken,
    expiresAt,
    createdAt,
    turnstileRequired: turnstileSiteKey !== '',
    turnstileFailed: turnstile.failed,
    turnstileNeedsInteraction: turnstile.needsInteraction,
    takeTurnstileToken: () => turnstile.take() ?? '',
  });

  // タブで切り替える幅では、画像の挿入の失敗が編集のタブから見えないため、起きるたびに参加者のタブを開く。
  useEffect(() => {
    if (imageUpload.errors.length > 0 && narrowLayout) {
      setActiveTab('people');
    }
  }, [imageUpload.errors]);

  // 失敗の表示は、欄が下に回る幅では画面の外に出るため、見える位置まで移す。
  // タブが替わって本文が隠れた場合は、残ったフォーカスを「閉じる」へ移す。
  useEffect(() => {
    const element = imageErrorRef.current;
    element?.scrollIntoView?.({ block: 'nearest' });
    if (
      narrowLayout &&
      activeTab === 'people' &&
      (isFocusLost() || editPanelRef.current?.contains(document.activeElement))
    ) {
      element?.querySelector('button')?.focus({ preventScroll: true });
    }
  }, [imageUpload.errors, activeTab]);

  /** 画像の挿入の失敗を閉じて、本文へ戻す。 */
  const handleDismissImageErrors = () => {
    imageUpload.dismissErrors();
    if (narrowLayout) {
      setActiveTab('edit');
    }
    requestFocus(() =>
      editPanelRef.current?.querySelector<HTMLElement>('.cm-content'),
    );
  };

  const {
    title,
    isInvalid: titleInvalid,
    change: changeTitle,
    flush: flushTitle,
  } = useDebouncedTitleSync(session, initialTitle);

  const connectionChip = describeConnection(snapshot, peers.length || 1);
  const saveChip = describeSave(snapshot, tracking);
  const saveDetail = describeSaveDetail(snapshot, tracking);
  const banner = describeBanner(snapshot, viewOnlyDevice, hasSynced);

  /** 参加した直後のフォーカスの移動を済ませたか。 */
  const hasTakenFocusRef = useRef(false);
  /** 参加した直後の 1 回だけ、押したボタンが消えて失われたフォーカスを受け取ってよいかを返す。 */
  const takeInitialFocus = useCallback(() => {
    if (hasTakenFocusRef.current) {
      return false;
    }
    hasTakenFocusRef.current = true;
    return isFocusLost();
  }, []);
  const hasBanner = banner !== null;
  // 参加の直後から編集できない場合は、本文の代わりに、理由の帯へ移す。
  useEffect(() => {
    if (hasBanner && takeInitialFocus()) {
      bannerRef.current?.focus();
    }
  }, [hasBanner, takeInitialFocus]);

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(session?.ytext.toString() ?? '');
      setNotice('手元の本文をコピーしました。');
    } catch {
      setNotice(
        'コピーに失敗しました。本文を選択して、手動でコピーしてください。',
      );
    }
  }, [session]);

  // 自分のほかに参加者がいるか。接続していない間は、参加者を確かめられないため、いないものとして扱う。
  const othersPresent =
    snapshot.state === 'connected' && peers.some((peer) => !peer.isSelf);
  const showSaveNow = editable && tracking.dirty;
  // 再接続するまで画像を入れられない間は、ボット検証の欄を出さない。自動での再接続の間は、検証の結果を保つ。
  const canInsertImages =
    snapshot.state !== 'closed' && snapshot.readOnlyReason === null;
  const leaveFlow = useLeaveFlow({
    session,
    snapshot,
    isDirty: tracking.dirty,
    canSave: editable,
    onBeforeLeave: flushTitle,
    onLeave,
  });
  /** 文書のページへのリンクでも、退出のボタンと同じ確認を出す。新しいタブで開く操作は、そのまま通す。 */
  const handleBackClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    leaveFlow.open(othersPresent);
  };
  // 見えていないプレビューは、変換と描画の負荷を避けるため、作らない。
  const showPreview = narrowLayout ? activeTab === 'preview' : previewVisible;

  // コピーの結果の知らせは、しばらくして消す。
  useEffect(() => {
    if (!notice) {
      return;
    }
    const timer = setTimeout(() => setNotice(null), NOTICE_VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  const peoplePanel = (
    <aside
      id={collabPanelId('people')}
      {...tabPanelProps('people', narrowLayout)}
      aria-label="参加者と文書の情報"
      className={`space-y-4 rounded-xl border border-neutral-800 bg-neutral-900/50 p-3.5 md:col-span-full md:grid md:grid-cols-3 md:gap-4 md:space-y-0 lg:col-span-1 lg:block lg:space-y-4 ${
        activeTab === 'people' ? '' : 'hidden'
      }`}
    >
      <section>
        <h2 className="mb-2 text-xs font-semibold tracking-wider text-fg-subtle">
          参加者 ({peers.length})
        </h2>
        <PeerList peers={peers} />
      </section>
      {!viewOnlyDevice && (
        <section>
          <h2 className="mb-2 text-xs font-semibold tracking-wider text-fg-subtle">
            画像
          </h2>
          <p className="text-xs text-fg-subtle">
            本文へ、画像の貼り付けやドロップで挿入できます。アップロードが済んでから、参照が入ります。
          </p>
          {imageUpload.pending > 0 && (
            <p role="status" className="mt-2 text-xs font-medium text-blue-300">
              画像をアップロード中です ({imageUpload.pending} 件)
            </p>
          )}
          {imageUpload.errors.length > 0 && (
            <div
              ref={imageErrorRef}
              role="alert"
              className="mt-2 scroll-mt-16 rounded-lg border border-danger/40 bg-danger/10 p-2.5 text-xs text-neutral-200"
            >
              <p className="font-semibold">画像を挿入できませんでした。</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 wrap-break-word">
                {imageUpload.errors.map((message, index) => (
                  // 貼り付けた画像は同じ名前になりやすく、同じ文言が並ぶため、位置も含めて区別する。
                  <li key={`${index}-${message}`}>{message}</li>
                ))}
              </ul>
              <Button
                variant="secondary"
                onClick={handleDismissImageErrors}
                className="mt-2"
              >
                閉じる
              </Button>
            </div>
          )}
          {turnstileSiteKey && canInsertImages && (
            <div className="mt-2">
              <TurnstileWidget
                {...turnstile.widgetProps}
                siteKey={turnstileSiteKey}
                size="compact"
              />
            </div>
          )}
        </section>
      )}
      <section>
        <h2 className="mb-2 text-xs font-semibold tracking-wider text-fg-subtle">
          この文書
        </h2>
        <ul className="list-disc space-y-1 pl-4 text-xs text-fg-subtle">
          <li>内容は、編集の後に自動で保存されます</li>
          <li>{revisionNotes.headline}</li>
          <li>CLI や MCP からの更新は、この間は断られます</li>
        </ul>
      </section>
    </aside>
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <a
          href={`/p/${documentId}`}
          onClick={handleBackClick}
          className={`${TOUCH_TARGET_CLASS} inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg`}
        >
          <ChevronRightIcon
            aria-hidden="true"
            className="size-3.5 rotate-180"
          />
          文書のページへ戻る
        </a>
        <div className="flex flex-wrap items-center gap-2">
          <StatusChipView chip={connectionChip} />
          {saveChip && <StatusChipView chip={saveChip} />}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-800 pb-4">
        <div className="min-w-0 flex-[1_1_20rem]">
          <label htmlFor="collab-title" className="sr-only">
            タイトル
          </label>
          <input
            id="collab-title"
            type="text"
            value={title}
            readOnly={!editable}
            onChange={(event) => {
              changeTitle(event.target.value);
            }}
            placeholder={
              initialTitle === '' ? 'タイトル (変えるときだけ入力)' : undefined
            }
            aria-invalid={titleInvalid}
            aria-describedby={titleInvalid ? 'collab-title-hint' : undefined}
            className="w-full rounded-lg border border-neutral-800 bg-neutral-900/60 px-3.5 py-2 text-xl font-bold text-neutral-100 read-only:opacity-75 focus:border-blue-500 focus:outline-none"
          />
          {titleInvalid && (
            <p id="collab-title-hint" className="mt-1 text-xs text-amber-400">
              タイトルは 1〜{MAX_TITLE_LENGTH}{' '}
              文字で入力してください。このタイトルは、部屋へ送られません。
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <PeerAvatars peers={peers} />
          <Button variant="secondary" onClick={() => setInviteOpen(true)}>
            <PersonAddIcon className="size-4" />
            招待
          </Button>
          {/* 保存が済むと押せなくなるため、フォーカスを保てるよう、`disabled` ではなく `aria-disabled` にする。 */}
          <Button
            variant="secondary"
            aria-disabled={!showSaveNow}
            onClick={
              showSaveNow ? () => session?.connection.requestSave() : undefined
            }
            title={
              revisionsEnabled === true
                ? 'いまの内容を保存し、履歴に版を加える'
                : revisionsEnabled === false
                  ? 'いまの内容を、文書へ保存する'
                  : 'いまの内容を、文書へ保存する (履歴の保存が有効な文書では、版も加わる)'
            }
            className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
          >
            <SaveIcon className="size-4" />
            保存
          </Button>
          <Button
            variant="secondary"
            onClick={() => leaveFlow.open(othersPresent)}
          >
            <SyncDisabledIcon className="size-4" />
            {othersPresent ? '退出する' : '同時編集を終える'}
          </Button>
        </div>
      </div>

      {(banner || saveDetail || notice) && (
        <div className="space-y-3">
          {banner && (
            <BannerView
              ref={bannerRef}
              banner={banner}
              renderAction={(action) => {
                if (action === 'edit-page') {
                  return (
                    <a
                      href={`/p/${documentId}/edit`}
                      className={buttonClass('secondary')}
                    >
                      {BANNER_ACTION_LABELS[action]}
                    </a>
                  );
                }
                return (
                  <Button
                    variant="secondary"
                    onClick={action === 'copy' ? handleCopy : onRestart}
                  >
                    {BANNER_ACTION_LABELS[action]}
                  </Button>
                );
              }}
            />
          )}
          {saveDetail && (
            <p
              role="alert"
              className="rounded-xl border border-danger/40 bg-danger/10 px-4 py-3 text-sm text-neutral-200"
            >
              {saveDetail}
            </p>
          )}
          {notice && (
            <p role="status" className="text-xs text-neutral-400">
              {notice}
            </p>
          )}
        </div>
      )}

      {!hasFailedToStart && (
        <>
          <CollabTabBar active={activeTab} onChange={setActiveTab} />

          {/*
            768px 付近で 3 列にするとプレビューが 200px 未満になるため、
            1024px 未満は入力欄とプレビューの 2 列にして、参加者の欄は下に回す。
            見た目の順と Tab の順をそろえるため、参加者の欄の位置は CSS の `order` ではなく描画で切り替える。
          */}
          <div
            className={`grid grid-cols-1 gap-5 md:items-start ${
              previewVisible
                ? 'md:grid-cols-2 lg:grid-cols-[15rem_minmax(0,1fr)_minmax(0,0.8fr)]'
                : 'lg:grid-cols-[15rem_minmax(0,1fr)]'
            }`}
          >
            {isWideLayout && peoplePanel}

            <section
              ref={editPanelRef}
              id={collabPanelId('edit')}
              {...tabPanelProps('edit', narrowLayout)}
              aria-label="編集"
              className={activeTab === 'edit' ? '' : 'hidden md:block'}
            >
              <div className="mb-2 flex items-center justify-between text-sm text-neutral-400">
                <span>Markdown本文</span>
                <span>{[...markdown].length} 文字</span>
              </div>
              <div className="h-[60vh] overflow-hidden rounded-surface border border-line-strong outline-focus focus-within:outline-2 md:h-130">
                {session ? (
                  <Suspense
                    fallback={
                      <p role="status" className="p-4 text-sm text-fg-subtle">
                        エディタを読み込んでいます。
                      </p>
                    }
                  >
                    <CollabEditor
                      session={session}
                      editable={editable && !leaveFlow.isWaiting}
                      label="Markdown本文"
                      onImageFiles={imageUpload.insertImages}
                      shouldTakeFocus={takeInitialFocus}
                    />
                  </Suspense>
                ) : null}
              </div>
              <div className="mt-2 hidden items-center justify-between md:flex">
                <button
                  type="button"
                  aria-pressed={previewVisible}
                  onClick={() => setPreviewVisible((visible) => !visible)}
                  className={`${TOUCH_TARGET_CLASS} min-h-8 rounded-control border border-line-strong px-3 text-xs text-fg hover:bg-surface-strong`}
                >
                  {previewVisible ? 'プレビューを隠す' : 'プレビューを表示'}
                </button>
                <span className="text-xs text-fg-subtle">
                  他の人のカーソルには、名前が出ます。
                </span>
              </div>
            </section>

            <section
              id={collabPanelId('preview')}
              {...tabPanelProps('preview', narrowLayout)}
              aria-label="プレビュー"
              className={`${activeTab === 'preview' ? '' : 'hidden'} ${
                previewVisible ? 'md:block' : 'md:hidden'
              }`}
            >
              <div className="mb-2 text-sm text-neutral-400">プレビュー</div>
              {showPreview && (
                <CollabPreview
                  markdown={markdown}
                  apiBaseUrl={apiBaseUrl}
                  documentTitle={title}
                />
              )}
            </section>

            {!isWideLayout && peoplePanel}
          </div>
        </>
      )}

      {inviteOpen && (
        <InviteModal
          documentId={documentId}
          onClose={() => setInviteOpen(false)}
        />
      )}

      {leaveFlow.isOpen && (
        <LeaveConfirmModal
          notice={describeLeaveNotice(snapshot, tracking.dirty, editable)}
          othersPresent={leaveFlow.othersPresentAtOpen}
          busy={leaveFlow.isWaiting}
          saveFailed={leaveFlow.hasFailed}
          onConfirm={leaveFlow.confirm}
          onCancel={leaveFlow.cancel}
        />
      )}
    </div>
  );
}

/**
 * タブの内容の要素へ付ける属性を返す。タブが出るのは、狭い幅 (スマートフォン、または狭めたパソコンの画面) だけである。
 * それ以外の幅では、3 つの内容が並ぶため、タブの内容としては扱わない。
 *
 * @param id - タブの識別子。
 * @param tabbed - タブが出ているか。
 * @returns 要素へ展開する属性。
 */
function tabPanelProps(id: CollabTabId, tabbed: boolean) {
  return tabbed ? { role: 'tabpanel', 'aria-labelledby': collabTabId(id) } : {};
}

/**
 * `Y.Text` の内容を、文字列として購読する。
 *
 * @param ytext - 本文。まだ無い場合は `null`。
 * @returns 本文の文字列。
 */
function useYTextValue(ytext: Y.Text | null): string {
  const [value, setValue] = useState('');
  useEffect(() => {
    if (!ytext) {
      setValue('');
      return;
    }
    const update = () => setValue(ytext.toString());
    update();
    ytext.observe(update);
    return () => ytext.unobserve(update);
  }, [ytext]);
  return value;
}
