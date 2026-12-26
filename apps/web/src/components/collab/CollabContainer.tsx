/**
 * 同時編集の画面の入口。
 *
 * 権限の確認 (保存済みのトークン、または所有者のセッション)、表示名の決定、
 * 始める前の確認を行い、確認の後に同時編集の画面本体へ進む。
 *
 * @module
 */

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { displayNameSchema } from '@patto-md/shared';
import { checkDocumentOwnership } from '../../lib/session/checkDocumentOwnership';
import {
  loadGuestName,
  resolveDisplayName,
  saveGuestName,
} from '../../lib/collab/identity';
import { useCollabIdentity } from '../../lib/collab/useCollabIdentity';
import { describeRevisionNotes } from '../../lib/collab/presentation';
import { useViewOnlyDevice } from '../../lib/collab/useViewOnlyDevice';
import {
  consumeTokenFromUrlHash,
  getDocumentTokens,
} from '../../lib/storage/tokens';
import { CollabWorkspace } from './CollabWorkspace';
import { ChevronRightIcon } from '../svg';
import { isFocusLost } from '../../lib/ui/useFocusRequest';
import { Button } from '../ui/Button';
import { buttonClass, TOUCH_TARGET_CLASS } from '../ui/classes';
import { TextInput } from '../ui/TextInput';

/** `CollabContainer` の `props`。 */
export interface CollabContainerProps {
  /** 文書の ID。 */
  documentId: string;
  /** 文書の題名。 */
  documentTitle: string;
  /** 接続先 API のベース URL。 */
  apiBaseUrl: string;
  /** 文書の有効期限 (ISO 8601)。無期限は `null`。 */
  expiresAt: string | null;
  /** 文書の作成日時 (ISO 8601)。 */
  createdAt: string;
  /** Cloudflare Turnstile のサイトキー。空の場合は、検証を行わない。 */
  turnstileSiteKey: string;
  /** 文書の履歴の保存が有効か。保護された文書など、分からない場合は `null`。省略時は `null`。 */
  revisionsEnabled?: boolean | null;
}

/** 権限の確認の結果。 */
type AccessState =
  | { phase: 'checking' }
  | { phase: 'allowed' }
  | { phase: 'denied' }
  | { phase: 'failed' };

/** 画面の段階。 */
type Stage = 'entry' | 'joined';

/**
 * 保存済みのトークンから、チケットの取得に使うものを返す。
 * 編集用トークンを優先し、無ければ本文更新用トークンを使う。
 *
 * @param documentId - 文書の ID。
 * @returns トークン。持たない場合は `null`。
 */
function readToken(documentId: string): string | null {
  const tokens = getDocumentTokens(documentId);
  return tokens?.editToken ?? tokens?.modifyToken ?? null;
}

/**
 * 同時編集の入口。
 *
 * 権限の確認から、画面本体までの段階は次のとおりである。
 *
 * ```mermaid
 * stateDiagram-v2
 *   state "権限の確認" as Checking
 *   state "権限が無い案内" as Denied
 *   state "確認の失敗の案内" as Failed
 *   state "始める前の確認" as Entry
 *   state "画面本体（CollabWorkspace）" as Joined
 *   [*] --> Checking
 *   Checking --> Entry: 保存済みのトークンがある、または所有者
 *   Checking --> Denied: 所有者でない
 *   Checking --> Failed: 照会に失敗
 *   Failed --> Checking: 再試行
 *   Entry --> Entry: ゲストの表示名が不正
 *   Entry --> Joined: 始める
 *   Joined --> Joined: 接続を作り直す
 *   Joined --> [*]: 退出して閲覧ページへ
 * ```
 *
 * @param props - 文書の ID と題名、接続先。
 */
export function CollabContainer({
  documentId,
  documentTitle,
  apiBaseUrl,
  expiresAt,
  createdAt,
  turnstileSiteKey,
  revisionsEnabled = null,
}: CollabContainerProps) {
  const nameInputId = useId();
  const nameErrorId = useId();
  const identity = useCollabIdentity(apiBaseUrl);
  const viewOnlyDevice = useViewOnlyDevice();
  const revisionNotes = describeRevisionNotes(revisionsEnabled);

  const [access, setAccess] = useState<AccessState>({ phase: 'checking' });
  const [recheck, setRecheck] = useState(0);
  const [stage, setStage] = useState<Stage>('entry');
  /** 接続の作り直しのたびに増やし、画面本体を作り直す。 */
  const [session, setSession] = useState(0);
  const [guestName, setGuestName] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);
  /** 参加で使う表示名。始める操作で確定する。 */
  const [joinedName, setJoinedName] = useState('');
  const nameInputRef = useRef<HTMLInputElement>(null);
  const retryButtonRef = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // ゲストの名前の初期値は、端末の保存から読む (サーバーでの描画では読めないため、載せた後に決める)。
  useEffect(() => {
    setGuestName(loadGuestName());
  }, []);

  // 権限を確かめる。保存済みのトークンがあれば許可し、無ければ所有者のセッションかを照会する。
  useEffect(() => {
    consumeTokenFromUrlHash(documentId);
    if (readToken(documentId)) {
      setAccess({ phase: 'allowed' });
      return;
    }
    let cancelled = false;
    setAccess({ phase: 'checking' });
    void checkDocumentOwnership(documentId, apiBaseUrl).then(({ status }) => {
      if (cancelled) return;
      const phases = {
        owner: 'allowed',
        notOwner: 'denied',
        failed: 'failed',
      } as const;
      setAccess({ phase: phases[status] });
    });
    return () => {
      cancelled = true;
    };
  }, [documentId, apiBaseUrl, recheck]);

  // 「再試行」は確認の間に消えるため、結果が出たら、もう一度押せるボタンか、結果の見出しへフォーカスを移す。
  useEffect(() => {
    if (recheck > 0 && access.phase !== 'checking' && isFocusLost()) {
      (retryButtonRef.current ?? headingRef.current)?.focus();
    }
  }, [access, recheck]);

  const accountName = resolveDisplayName({
    profileName: identity.profileName,
    username: identity.username,
    guestName: null,
  });
  const usesAccountName = identity.ready && accountName !== null;

  const handleStart = useCallback(() => {
    if (usesAccountName) {
      setJoinedName(accountName);
    } else {
      const parsed = displayNameSchema.safeParse(guestName);
      if (!parsed.success) {
        setNameError(
          parsed.error.issues[0]?.message ?? '表示名を確認してください。',
        );
        nameInputRef.current?.focus();
        return;
      }
      saveGuestName(parsed.data);
      setJoinedName(parsed.data);
    }
    setNameError(null);
    setStage('joined');
  }, [usesAccountName, accountName, guestName]);

  const getToken = useCallback(() => readToken(documentId), [documentId]);

  if (stage === 'joined') {
    return (
      <CollabWorkspace
        key={session}
        documentId={documentId}
        initialTitle={documentTitle}
        apiBaseUrl={apiBaseUrl}
        getToken={getToken}
        displayName={joinedName}
        expiresAt={expiresAt}
        createdAt={createdAt}
        turnstileSiteKey={turnstileSiteKey}
        revisionsEnabled={revisionsEnabled}
        // 履歴を置き換え、戻る操作で同時編集の入口へ戻らないようにする。
        onLeave={() => window.location.replace(`/p/${documentId}`)}
        onRestart={() => setSession((value) => value + 1)}
      />
    );
  }

  const backLink = (
    <a
      href={`/p/${documentId}`}
      className={`${TOUCH_TARGET_CLASS} flex w-fit items-center gap-1 text-sm text-fg-muted hover:text-fg`}
    >
      <ChevronRightIcon aria-hidden="true" className="size-3.5 rotate-180" />
      文書のページへ戻る
    </a>
  );

  if (access.phase === 'checking') {
    return (
      <p role="status" className="text-sm text-neutral-400">
        権限を確認しています。
      </p>
    );
  }

  if (access.phase === 'failed') {
    return (
      <div className="mx-auto max-w-xl space-y-4">
        {backLink}
        <p
          role="alert"
          className="rounded-xl border border-danger/40 bg-danger/10 px-4 py-3 text-sm text-neutral-200"
        >
          権限の確認に失敗しました。通信の状態を確かめて、もう一度お試しください。
        </p>
        <Button
          ref={retryButtonRef}
          variant="secondary"
          onClick={() => setRecheck((value) => value + 1)}
        >
          再試行
        </Button>
      </div>
    );
  }

  if (access.phase === 'denied') {
    return (
      <div className="mx-auto max-w-xl space-y-4">
        {backLink}
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="text-lg font-bold text-heading outline-none"
        >
          この文書を、同時に編集する権限がありません
        </h1>
        <p className="text-sm text-neutral-400">
          同時に編集できるのは、文書の所有者と、編集用または本文更新用のトークンを持つ人です。
          トークンをお持ちの場合は、編集画面で入力してから、もう一度開いてください。
        </p>
        <a href={`/p/${documentId}/edit`} className={buttonClass('secondary')}>
          編集画面を開く
        </a>
      </div>
    );
  }

  return (
    <section
      aria-labelledby="collab-entry-title"
      className="mx-auto max-w-xl space-y-4 rounded-2xl border border-neutral-700 bg-neutral-900 p-6"
    >
      {backLink}
      <h1
        ref={headingRef}
        id="collab-entry-title"
        tabIndex={-1}
        className="text-lg font-bold wrap-break-word text-heading outline-none"
      >
        {documentTitle === ''
          ? 'この文書を、同時に編集する'
          : `「${documentTitle}」を、同時に編集する`}
      </h1>
      <ul className="list-disc space-y-1.5 pl-5 text-sm text-neutral-400">
        <li>
          始めると、他の人のカーソルが見え、内容は編集の後に自動で保存されます
        </li>
        <li>{revisionNotes.headline}</li>
        {revisionNotes.caution && <li>{revisionNotes.caution}</li>}
        <li>同時編集の間、CLI や MCP からの本文の更新は断られます</li>
        <li>
          開いたままにすると、無料枠 (サーバーの稼働時間)
          を使います。使い終えたら、「退出する」(自分だけのときは「同時編集を終える」)
          を押してください
        </li>
      </ul>
      {viewOnlyDevice && (
        <p className="text-sm text-neutral-400">
          スマートフォンでは、閲覧のみで参加します。
        </p>
      )}

      {identity.ready &&
        (usesAccountName ? (
          <p className="text-sm text-neutral-300">
            他の参加者には、「<strong>{accountName}</strong>」と表示されます。
            <a
              href="/my?tab=tokens"
              className="ml-1 text-blue-400 hover:underline"
            >
              表示名を変更する
            </a>
          </p>
        ) : (
          <div>
            <label
              htmlFor={nameInputId}
              className="block text-xs font-semibold text-neutral-300"
            >
              他の参加者に見せる名前
            </label>
            <TextInput
              ref={nameInputRef}
              id={nameInputId}
              type="text"
              value={guestName}
              onChange={(event) => {
                setGuestName(event.target.value);
                setNameError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  handleStart();
                }
              }}
              aria-invalid={nameError !== null}
              aria-describedby={nameError ? nameErrorId : undefined}
              className="mt-1.5"
            />
            {nameError && (
              <p
                id={nameErrorId}
                role="alert"
                className="mt-1 text-xs text-red-400"
              >
                {nameError}
              </p>
            )}
            <p className="mt-1 text-xs text-fg-subtle">
              この端末に保存します。ログインすると、設定で表示名を保存できます。
            </p>
          </div>
        ))}

      <div className="flex flex-wrap gap-2 pt-2">
        <Button
          variant="primary"
          disabled={!identity.ready}
          onClick={handleStart}
        >
          {viewOnlyDevice ? '閲覧のみで参加する' : '同時編集を始める'}
        </Button>
        <a href={`/p/${documentId}`} className={buttonClass('secondary')}>
          戻る
        </a>
      </div>
    </section>
  );
}
