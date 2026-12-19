/**
 * 同時編集の画面本体。
 *
 * 参加者のパネル、本文のエディタ、プレビューを並べる。スマートフォンの幅では、閲覧のみとし、
 * 3 つの内容をタブで切り替える。接続の状態と保存の状態は、別のチップで示す。
 */

import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useRef,
  useState,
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
import { PersonAddIcon, SaveIcon, SyncDisabledIcon } from '../svg';
import { TurnstileWidget, type TurnstileWidgetHandle } from '../turnstile';
import { useCollabImageUpload } from './useCollabImageUpload';

/** CodeMirror は大きいため、同時編集の画面を開いたときだけ読み込む。 */
const CollabEditor = lazy(() => import('./CollabEditor'));

/** 題名の送信を、入力のたびに行わず、まとめる時間 (ミリ秒)。 */
const TITLE_SEND_DEBOUNCE_MS = 500;

/** 退出の前に、未保存の編集の保存の通知を待つ時間の上限 (ミリ秒)。 */
const LEAVE_SAVE_WAIT_MS = 5_000;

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
  const revisionNotes = describeRevisionNotes(revisionsEnabled);

  const [activeTab, setActiveTab] = useState<CollabTabId>('edit');
  const [previewVisible, setPreviewVisible] = useState(true);
  const [leaveOpen, setLeaveOpen] = useState(false);
  /** 退出の前に、未保存の編集の保存が済むのを待っている間か。 */
  const [leaving, setLeaving] = useState(false);
  /** 退出の前の保存が、失敗または接続の切れで済まなかったか。 */
  const [leaveSaveFailed, setLeaveSaveFailed] = useState(false);
  /** 保存の待ちを始めた時点の、部屋からの通知の回数。これより後の失敗の通知だけを、待ちの失敗として扱う。 */
  const statusCountAtLeave = useRef(0);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [title, setTitle] = useState(initialTitle);
  const [notice, setNotice] = useState<string | null>(null);
  const markdown = useYTextValue(session?.ytext ?? null);

  const editable =
    snapshot.state === 'connected' &&
    snapshot.synced &&
    !viewOnlyDevice &&
    snapshot.readOnlyReason === null;

  // 画像のアップロードの署名には、Turnstile のトークンを 1 回ずつ使う。
  const [turnstileToken, setTurnstileToken] = useState('');
  const turnstileRef = useRef<TurnstileWidgetHandle>(null);
  const turnstileTokenRef = useRef('');
  turnstileTokenRef.current = turnstileToken;
  const imageUpload = useCollabImageUpload({
    session,
    documentId,
    apiBaseUrl,
    getToken,
    expiresAt,
    createdAt,
    turnstileRequired: turnstileSiteKey !== '',
    takeTurnstileToken: () => {
      const token = turnstileTokenRef.current;
      setTurnstileToken('');
      turnstileRef.current?.reset();
      return token;
    },
  });

  // 題名は、入力が止まってから部屋へ送る。空の題名と長すぎる題名は、部屋が断るため送らない。
  // 保護された文書では、題名が伏せられて空で渡される。入力されるまでは、不正とせず、送らない。
  const [titleEdited, setTitleEdited] = useState(false);
  const titleLength = [...title.trim()].length;
  const titleOutOfRange = titleLength === 0 || titleLength > MAX_TITLE_LENGTH;
  const titleInvalid = titleEdited && titleOutOfRange;
  useEffect(() => {
    if (!session || !titleEdited || titleOutOfRange) {
      return;
    }
    const timer = setTimeout(() => {
      session.connection.sendMeta({ title: title.trim() });
      setTitleEdited(false);
    }, TITLE_SEND_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [title, titleEdited, titleOutOfRange, session]);

  const connectionChip = describeConnection(snapshot, peers.length || 1);
  const saveChip = describeSave(snapshot, tracking);
  const saveDetail = describeSaveDetail(snapshot, tracking);
  const banner = describeBanner(snapshot, viewOnlyDevice);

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

  /** 確認の画面を開いた時点の、ほかの参加者の有無。確認の最中に、文言が入れ替わらないようにする。 */
  const [othersAtLeaveOpen, setOthersAtLeaveOpen] = useState(false);
  const onLeaveRef = useRef(onLeave);
  onLeaveRef.current = onLeave;

  /** 接続を閉じて、画面を離れる。 */
  const finishLeave = useCallback(() => {
    session?.connection.disconnect();
    setLeaving(false);
    setLeaveOpen(false);
    onLeaveRef.current();
  }, [session]);

  const handleLeave = useCallback(() => {
    if (leaving) {
      return;
    }
    // 入力が止まるのを待っている題名は、待たずに送る。
    if (session && titleEdited && !titleOutOfRange) {
      session.connection.sendMeta({ title: title.trim() });
      setTitleEdited(false);
    }
    // 未保存の編集は、保存の通知を待ってから離れる。離れた先の閲覧ページで、古い本文が見えないようにするため。
    if (session && editable && tracking.dirty) {
      session.connection.requestSave();
      statusCountAtLeave.current = snapshot.statusCount;
      setLeaveSaveFailed(false);
      setLeaving(true);
      return;
    }
    finishLeave();
  }, [
    leaving,
    session,
    snapshot.statusCount,
    editable,
    tracking.dirty,
    title,
    titleEdited,
    titleOutOfRange,
    finishLeave,
  ]);

  // 待ち時間が尽きたら離れる。尽きた場合の未保存の編集は、部屋が最後の接続の終了後に確定を試みる。
  useEffect(() => {
    if (!leaving) {
      return;
    }
    const timer = setTimeout(finishLeave, LEAVE_SAVE_WAIT_MS);
    return () => clearTimeout(timer);
  }, [leaving, finishLeave]);

  // 保存の通知が届いたら離れる。保存の失敗や接続の切れは、黙って離れず、確認の画面で知らせて、やり直せるようにする。
  const connected = snapshot.state === 'connected';
  const saveFailedWhileLeaving =
    snapshot.statusCount > statusCountAtLeave.current &&
    snapshot.status?.type === 'error';
  useEffect(() => {
    if (!leaving) {
      return;
    }
    if (!tracking.dirty) {
      finishLeave();
    } else if (!connected || saveFailedWhileLeaving) {
      setLeaving(false);
      setLeaveSaveFailed(true);
    }
  }, [leaving, tracking.dirty, connected, saveFailedWhileLeaving, finishLeave]);

  // 自分のほかに参加者がいるか。接続していない間は、参加者を確かめられないため、いないものとして扱う。
  const othersPresent = connected && peers.some((peer) => !peer.isSelf);
  const showSaveNow = editable && tracking.dirty;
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

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <a
          href={`/p/${documentId}`}
          className="text-sm text-neutral-400 hover:text-neutral-200"
        >
          ← 文書のページへ戻る
        </a>
        <div className="flex flex-wrap items-center gap-2">
          <StatusChipView chip={connectionChip} />
          {saveChip && <StatusChipView chip={saveChip} />}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-800 pb-4">
        <div className="min-w-0 flex-[1_1_20rem]">
          <label htmlFor="collab-title" className="sr-only">
            題名
          </label>
          <input
            id="collab-title"
            type="text"
            value={title}
            readOnly={!editable}
            onChange={(event) => {
              setTitleEdited(true);
              setTitle(event.target.value);
            }}
            placeholder={
              initialTitle === '' ? '題名 (変えるときだけ入力)' : undefined
            }
            aria-invalid={titleInvalid}
            aria-describedby={titleInvalid ? 'collab-title-hint' : undefined}
            className="w-full rounded-lg border border-neutral-800 bg-neutral-900/60 px-3.5 py-2 text-xl font-bold text-neutral-100 read-only:opacity-75 focus:border-blue-500 focus:outline-none"
          />
          {titleInvalid && (
            <p id="collab-title-hint" className="mt-1 text-xs text-amber-400">
              題名は 1〜{MAX_TITLE_LENGTH}{' '}
              文字で入力してください。この題名は、部屋へ送られません。
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <PeerAvatars peers={peers} />
          <button
            type="button"
            onClick={() => setInviteOpen(true)}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-neutral-700 px-3.5 text-sm text-neutral-300 hover:bg-neutral-800"
          >
            <PersonAddIcon className="size-4" />
            招待
          </button>
          <button
            type="button"
            disabled={!showSaveNow}
            onClick={() => session?.connection.requestSave()}
            title={
              revisionsEnabled === true
                ? 'いまの内容を保存し、履歴に版を加える'
                : revisionsEnabled === false
                  ? 'いまの内容を、文書へ保存する'
                  : 'いまの内容を、文書へ保存する (履歴の保存が有効な文書では、版も加わる)'
            }
            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-neutral-700 px-3.5 text-sm text-neutral-300 hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <SaveIcon className="size-4" />
            保存
          </button>
          <button
            type="button"
            onClick={() => {
              setOthersAtLeaveOpen(othersPresent);
              setLeaveSaveFailed(false);
              setLeaveOpen(true);
            }}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-neutral-700 px-3.5 text-sm text-neutral-300 hover:bg-neutral-800"
          >
            <SyncDisabledIcon className="size-4" />
            {othersPresent ? '退出する' : '同時編集を終える'}
          </button>
        </div>
      </div>

      {(banner || saveDetail || notice) && (
        <div className="space-y-3">
          {banner && (
            <BannerView
              banner={banner}
              renderAction={(action) => {
                const className =
                  'inline-flex min-h-8 items-center rounded-lg border border-neutral-600 px-3 text-xs text-neutral-200 hover:bg-neutral-800';
                if (action === 'edit-page') {
                  return (
                    <a href={`/p/${documentId}/edit`} className={className}>
                      {BANNER_ACTION_LABELS[action]}
                    </a>
                  );
                }
                return (
                  <button
                    type="button"
                    className={className}
                    onClick={action === 'copy' ? handleCopy : onRestart}
                  >
                    {BANNER_ACTION_LABELS[action]}
                  </button>
                );
              }}
            />
          )}
          {saveDetail && (
            <p
              role="alert"
              className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-neutral-200"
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

      <CollabTabBar active={activeTab} onChange={setActiveTab} />

      <div
        className={`grid gap-5 md:items-start ${
          previewVisible
            ? 'md:grid-cols-[15rem_minmax(0,1fr)_minmax(0,0.8fr)]'
            : 'md:grid-cols-[15rem_minmax(0,1fr)]'
        }`}
      >
        <aside
          id={collabPanelId('people')}
          {...tabPanelProps('people', narrowLayout)}
          aria-label="参加者と文書の情報"
          className={`space-y-4 rounded-xl border border-neutral-800 bg-neutral-900/50 p-3.5 md:order-first ${
            activeTab === 'people' ? '' : 'hidden md:block'
          }`}
        >
          <section>
            <h2 className="mb-2 text-xs font-semibold tracking-wider text-neutral-500">
              参加者 ({peers.length})
            </h2>
            <PeerList peers={peers} />
          </section>
          {!viewOnlyDevice && (
            <section>
              <h2 className="mb-2 text-xs font-semibold tracking-wider text-neutral-500">
                画像
              </h2>
              <p className="text-xs text-neutral-500">
                本文へ、画像の貼り付けやドロップで挿入できます。アップロードが済んでから、参照が入ります。
              </p>
              {imageUpload.pending > 0 && (
                <p
                  role="status"
                  className="mt-2 text-xs font-medium text-blue-300"
                >
                  画像をアップロード中です ({imageUpload.pending} 件)
                </p>
              )}
              {imageUpload.errors.length > 0 && (
                <div
                  role="alert"
                  className="mt-2 rounded-lg border border-red-500/40 bg-red-500/10 p-2.5 text-xs text-neutral-200"
                >
                  <p className="font-semibold">画像を挿入できませんでした。</p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4 wrap-break-word">
                    {imageUpload.errors.map((message, index) => (
                      // 貼り付けた画像は同じ名前になりやすく、同じ文言が並ぶため、位置も含めて区別する。
                      <li key={`${index}-${message}`}>{message}</li>
                    ))}
                  </ul>
                  <button
                    type="button"
                    onClick={imageUpload.dismissErrors}
                    className="mt-2 min-h-8 rounded-lg border border-neutral-600 px-3 text-neutral-200 hover:bg-neutral-800"
                  >
                    閉じる
                  </button>
                </div>
              )}
              {turnstileSiteKey && (
                <div className="mt-2">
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
            </section>
          )}
          <section>
            <h2 className="mb-2 text-xs font-semibold tracking-wider text-neutral-500">
              この文書
            </h2>
            <ul className="list-disc space-y-1 pl-4 text-xs text-neutral-500">
              <li>内容は、編集の後に自動で保存されます</li>
              <li>{revisionNotes.headline}</li>
              <li>CLI や MCP からの更新は、この間は断られます</li>
            </ul>
          </section>
        </aside>

        <section
          id={collabPanelId('edit')}
          {...tabPanelProps('edit', narrowLayout)}
          aria-label="編集"
          className={activeTab === 'edit' ? '' : 'hidden md:block'}
        >
          <div className="mb-2 flex items-center justify-between text-sm text-neutral-400">
            <span>Markdown本文</span>
            <span>{[...markdown].length} 文字</span>
          </div>
          <div className="h-[60vh] overflow-hidden rounded-xl border border-neutral-800 md:h-130">
            {session ? (
              <Suspense
                fallback={
                  <p role="status" className="p-4 text-sm text-neutral-500">
                    エディタを読み込んでいます。
                  </p>
                }
              >
                <CollabEditor
                  session={session}
                  editable={editable && !leaving}
                  label="Markdown本文"
                  onImageFiles={imageUpload.insertImages}
                />
              </Suspense>
            ) : null}
          </div>
          <div className="mt-2 hidden items-center justify-between md:flex">
            <button
              type="button"
              aria-pressed={previewVisible}
              onClick={() => setPreviewVisible((visible) => !visible)}
              className="min-h-8 rounded-lg border border-neutral-700 px-3 text-xs text-neutral-300 hover:bg-neutral-800"
            >
              {previewVisible ? 'プレビューを隠す' : 'プレビューを表示'}
            </button>
            <span className="text-xs text-neutral-500">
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
            <CollabPreview markdown={markdown} apiBaseUrl={apiBaseUrl} />
          )}
        </section>
      </div>

      {inviteOpen && (
        <InviteModal
          documentId={documentId}
          onClose={() => setInviteOpen(false)}
        />
      )}

      {leaveOpen && (
        <LeaveConfirmModal
          hasUnsavedEdits={editable && tracking.dirty}
          othersPresent={othersAtLeaveOpen}
          busy={leaving}
          saveFailed={leaveSaveFailed}
          onConfirm={handleLeave}
          onCancel={() => {
            if (!leaving) {
              setLeaveOpen(false);
            }
          }}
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
