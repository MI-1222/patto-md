import { useState, type ReactNode } from 'react';
import {
  isValidPasscodeLength,
  MAX_PASSCODE_LENGTH,
  MIN_PASSCODE_LENGTH,
  type DocumentVisibility,
  type ExpirationPreset,
} from '@patto-md/shared';
import { SpinnerSvg } from '../../svg/FileIcons';
import { EyeIcon, EyeSlashIcon, LockIcon } from '../../svg/ActionIcons';
import { PublishSvg } from '../../svg/PublishIcon';
import { TurnstileWidget } from '../../turnstile';
import { useTurnstileToken } from '../../turnstile/useTurnstileToken';
import { AnonymousUploadWarning } from '../notices/AnonymousUploadWarning';
import type { VirtualFile } from '../../../lib/publish/types';
import type { ReconciliationResult } from '../../../lib/markdown';
import {
  describeDeletionSchedule,
  describeGracePeriodSummary,
} from '../../../lib/documents/gracePeriod';
import { getProgressBarFillStyle } from '../../../lib/ui/progressBar';

/** 有効期限プリセットの選択肢定義。 */
const EXPIRATION_OPTIONS: { value: ExpirationPreset; label: string }[] = [
  { value: '1day', label: '24時間' },
  { value: '7days', label: '7日間 (推奨)' },
  { value: '30days', label: '30日間' },
  { value: 'never', label: '無期限' },
];

/** 公開範囲の選択肢定義。 */
const VISIBILITY_OPTIONS: { value: DocumentVisibility; label: string }[] = [
  { value: 'public', label: '全体公開' },
  { value: 'unlisted', label: '限定公開 (URLを知る人のみ)' },
  { value: 'protected', label: 'パスコード保護' },
];

/** 公開の欄のうち、呼び出し元の画面の状態から決まるプロパティ。 */
export interface PublishFormOptions {
  /** 公開処理の進捗メッセージ。 */
  progressMessage?: string;
  /** 公開処理の進捗率 (0〜100)。 */
  progressPercent?: number;
  /** 公開処理のエラーメッセージ。 */
  publishErrorMessage?: string | null;
  /**
   * 有効期限に無期限を選べるか。API は無期限の公開をログインした利用者に限るため、
   * ログインを確かめられた場合だけ `true` にする。
   * `false` は未ログインで、無期限を出さずにログインで選べることを示す。
   * 省略 (`undefined`) はログインを確かめる前で、無期限も案内も出さない。
   */
  canSelectNeverExpiration?: boolean;
  /**
   * ログインしないと公開できないか。真の間は、公開を止め、ログインが要ることを示す。
   * 省略した場合は、偽として扱う。
   */
  isLoginRequiredToPublish?: boolean;
  /**
   * 公開が指定のフォルダの中に限られていて、投稿先のフォルダをまだ選んでいないか。
   * 真の間は、公開を止め、フォルダを選ぶことを示す。省略した場合は、偽として扱う。
   */
  isFolderRequiredToPublish?: boolean;
  /**
   * 公開のボタンの近くに、悪質な文書を削除することがあるという注意書きを出すか。
   * 一般のアップロードを許可しているサイトで真にする。省略した場合は、偽として扱う。
   */
  showAnonymousUploadWarning?: boolean;
  /**
   * 公開の操作の上に置く、投稿先 (フォルダとタグ) の入力欄。
   * 省略した場合は、何も出さない。
   */
  destinationFields?: ReactNode;
  /**
   * 投稿先の指定が、公開してよい状態か。偽の間は公開できない。
   * 省略した場合は、真として扱う。
   */
  isDestinationValid?: boolean;
  /** 投稿先の確認の途中か。真の間は、公開できない理由を「確認中」と示す。 */
  isDestinationPending?: boolean;
  /** 公開実行時のコールバック関数。 */
  onPublishClick?: (options: {
    expiration: ExpirationPreset;
    visibility: DocumentVisibility;
    passcode?: string;
    allowIncompletePublish: boolean;
    turnstileToken?: string;
  }) => void;
}

/** `PublishForm` のプロパティ。 */
export interface PublishFormProps extends PublishFormOptions {
  /** 本文にする Markdown。含まれていない場合は `null`。 */
  markdownFile: VirtualFile | null;
  /** 突合結果。 */
  reconciliation: ReconciliationResult | null;
  /** 公開を止める問題があるか。 */
  hasBlockingIssues: boolean;
  /** 利用者が直すべきファイルの問題があるか。 */
  hasFileErrors: boolean;
  /** 突合・解析中か。 */
  isResolving: boolean;
  /** 公開処理の実行中か。 */
  isPublishing: boolean;
}

/**
 * 公開の設定 (公開範囲、有効期限、パスコード) と、公開の操作を表示する。
 *
 * 要素で囲まずに返すため、間隔は呼び出し側が決める。
 *
 * 公開できない場合に表示する理由は、次の順に調べて、最初に該当した 1 つを選ぶ。
 *
 * ```mermaid
 * flowchart TD
 *   Login(["ログインが必要"]) -- 該当 --> M1["ログインを促す"]
 *   Login -- 該当しない --> Files(["ファイルの不足や誤り"])
 *   Files -- 該当 --> M2["次の順で最初の 1 つ<br>Markdown が無い<br>ファイルのエラー<br>同意していない未解決の画像"]
 *   Files -- 該当しない --> Settings(["公開の設定の不足"])
 *   Settings -- 該当 --> M3["次の順で最初の 1 つ<br>パスコードの長さ<br>必須のフォルダが未選択<br>投稿先が確認中か不正"]
 *   Settings -- 該当しない --> Turnstile(["ファイルが揃い、<br>ボット検証のトークンが無い"])
 *   Turnstile -- 該当 --> M4["認証中か、認証の失敗"]
 *   Turnstile -- 該当しない --> M5["ファイルを解決中"]
 * ```
 *
 * @param props - コンポーネントのプロパティ。
 * @returns 公開の欄。
 */
export function PublishForm({
  markdownFile,
  reconciliation,
  hasBlockingIssues,
  hasFileErrors,
  isResolving,
  isPublishing,
  progressMessage = '',
  progressPercent = 0,
  publishErrorMessage = null,
  canSelectNeverExpiration,
  isLoginRequiredToPublish = false,
  isFolderRequiredToPublish = false,
  showAnonymousUploadWarning = false,
  destinationFields,
  isDestinationValid = true,
  isDestinationPending = false,
  onPublishClick,
}: PublishFormProps) {
  /**
   * リンク切れのまま公開することに同意したときの、未解決の画像のパス (`cleanPath`) の集合。同意していない場合は `null`。
   * 同意の後に、この集合に無い画像が未解決になったら、その画像には同意していないため同意を外す。
   * 未解決が 0 件になった場合と、本文を選び直した場合も外す。
   */
  const [consentedMissingPaths, setConsentedMissingPaths] =
    useState<ReadonlySet<string> | null>(null);
  /** 同意を行った本文の Markdown。本文が変わったら、同じパスが未解決でも同意を外す。 */
  const [consentMarkdownFile, setConsentMarkdownFile] = useState(markdownFile);
  if (consentMarkdownFile !== markdownFile) {
    setConsentMarkdownFile(markdownFile);
    setConsentedMissingPaths(null);
  }
  const [expiration, setExpiration] = useState<ExpirationPreset>('7days');
  // 無期限を選べなくなったら (props が変わった場合)、選択を既定に戻す。
  if (canSelectNeverExpiration !== true && expiration === 'never') {
    setExpiration('7days');
  }
  /** 現在の利用者が選べる有効期限の選択肢。 */
  const expirationOptions = canSelectNeverExpiration
    ? EXPIRATION_OPTIONS
    : EXPIRATION_OPTIONS.filter((option) => option.value !== 'never');
  const [visibility, setVisibility] = useState<DocumentVisibility>('public');
  const [passcode, setPasscode] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const {
    token: turnstileToken,
    failed: isTurnstileFailed,
    widgetProps: turnstileProps,
    take: takeTurnstileToken,
  } = useTurnstileToken();

  const missingCount = reconciliation?.missing.length || 0;
  if (
    consentedMissingPaths !== null &&
    reconciliation !== null &&
    (reconciliation.missing.length === 0 ||
      reconciliation.missing.some(
        (asset) => !consentedMissingPaths.has(asset.cleanPath),
      ))
  ) {
    setConsentedMissingPaths(null);
  }
  const allowIncompletePublish = consentedMissingPaths !== null;
  /** パスコード保護設定時の入力値バリデーション。 */
  const isPasscodeValid =
    visibility !== 'protected' || isValidPasscodeLength(passcode.trim());

  /** ファイル構成要件(Markdown存在、制約違反なし、画像突合完了または未解決許容)の充足判定。 */
  const isFilesReady =
    markdownFile !== null &&
    !hasBlockingIssues &&
    reconciliation !== null &&
    (reconciliation.isComplete || allowIncompletePublish);

  /** ボット検証トークンを含めた最終的な公開可否判定。 */
  const canPublish =
    isFilesReady &&
    Boolean(turnstileToken) &&
    isPasscodeValid &&
    isDestinationValid &&
    !isLoginRequiredToPublish &&
    !isFolderRequiredToPublish;

  /**
   * 公開処理を実行する。
   * トークン消費後のリトライに備えてウィジェットを即座にリセットし、親の公開処理を呼び出す。
   */
  const handlePublish = () => {
    if (!canPublish || isResolving || isPublishing) {
      return;
    }

    const currentToken = takeTurnstileToken();

    onPublishClick?.({
      expiration,
      visibility,
      passcode: visibility === 'protected' ? passcode.trim() : undefined,
      allowIncompletePublish,
      turnstileToken: currentToken || undefined,
    });
  };

  return (
    <>
      {/* 未解決画像が存在する場合のエスケープハッチ */}
      {missingCount > 0 && !hasFileErrors && (
        <div className="flex items-center gap-2.5 rounded-lg border border-neutral-800 bg-neutral-900/50 p-3 text-xs text-neutral-300">
          <input
            id="allow-incomplete"
            type="checkbox"
            disabled={isPublishing || isResolving}
            checked={allowIncompletePublish}
            onChange={(e) =>
              setConsentedMissingPaths(
                e.target.checked
                  ? new Set(
                      reconciliation?.missing.map((asset) => asset.cleanPath),
                    )
                  : null,
              )
            }
            className="size-4 rounded border-neutral-700 bg-neutral-800 text-blue-600 focus:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
          />
          <label
            htmlFor="allow-incomplete"
            className="cursor-pointer text-neutral-300 select-none"
          >
            不足画像をリンク切れのまま公開することを許可する
          </label>
        </div>
      )}

      {publishErrorMessage && (
        <div
          role="alert"
          className="rounded-xl border border-red-500/30 bg-red-950/20 p-3.5 text-xs text-red-300"
        >
          <p className="font-semibold">公開の処理でエラーが発生しました。</p>
          <p className="mt-1 text-red-400">{publishErrorMessage}</p>
        </div>
      )}

      {destinationFields}

      <div className="flex justify-center border-t border-neutral-800/60 pt-4">
        <TurnstileWidget {...turnstileProps} theme="dark" size="flexible" />
      </div>

      {/* 公開アクションエリア */}
      <div className="flex flex-col gap-4 border-t border-neutral-800 pt-5">
        {/* 公開できない理由と進捗の変化を読み上げる。 */}
        <div className="min-w-0" aria-live="polite">
          {isPublishing ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-neutral-300">
                <span className="font-medium">{progressMessage}</span>
                <span aria-hidden="true" className="font-mono text-neutral-400">
                  {progressPercent}%
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-neutral-800">
                <div
                  className="size-full origin-left bg-blue-500 transition-transform duration-300 ease-out"
                  style={getProgressBarFillStyle(progressPercent)}
                />
              </div>
            </div>
          ) : !canPublish ? (
            <p className="text-xs text-amber-400/90">
              {isLoginRequiredToPublish
                ? '公開するには、ログインしてください。'
                : markdownFile === null
                  ? 'Markdownファイルをドロップしてください。'
                  : hasFileErrors
                    ? 'ファイルエラーを解消してください。'
                    : missingCount > 0 && !allowIncompletePublish
                      ? `未解決の画像が ${missingCount} 件残っています。不足ファイルを追加するか、「不足画像をリンク切れのまま公開することを許可する」にチェックを入れてください。`
                      : !isPasscodeValid
                        ? `パスコードは${MIN_PASSCODE_LENGTH}〜${MAX_PASSCODE_LENGTH}文字で入力してください。`
                        : isFolderRequiredToPublish
                          ? 'このサイトでは、指定のフォルダの中にだけ公開できます。投稿先のフォルダを選んでください。'
                          : !isDestinationValid
                            ? isDestinationPending
                              ? '投稿先のフォルダを確認しています...'
                              : '投稿先の入力を直してください。'
                            : isFilesReady && !turnstileToken
                              ? isTurnstileFailed
                                ? 'ボット検証に失敗しました。上の欄から再試行してください。'
                                : 'ボット検証(認証)を行っています...'
                              : 'ファイルを解決中...'}
            </p>
          ) : (
            <p className="text-xs text-emerald-400">
              {missingCount > 0
                ? `未解決画像が ${missingCount} 件ありますが、公開準備が整いました。`
                : 'すべての画像が正常に解決されました。公開可能です。'}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 sm:justify-end">
          <div className="flex items-center gap-1.5">
            <label
              htmlFor="visibility-select"
              className="text-xs text-neutral-400"
            >
              公開範囲:
            </label>
            <select
              id="visibility-select"
              disabled={isPublishing}
              value={visibility}
              onChange={(e) =>
                setVisibility(e.target.value as DocumentVisibility)
              }
              className="rounded-lg border border-neutral-700 bg-neutral-900 px-2.5 py-1.5 text-xs text-neutral-200 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
            >
              {VISIBILITY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {visibility === 'protected' && (
            <div className="relative flex items-center">
              <span className="pointer-events-none absolute left-2.5 text-neutral-400">
                <LockIcon className="size-3.5" />
              </span>
              <input
                aria-label="パスコード"
                type={showPasscode ? 'text' : 'password'}
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder={`パスコード (${MIN_PASSCODE_LENGTH}〜${MAX_PASSCODE_LENGTH}文字)`}
                disabled={isPublishing}
                maxLength={MAX_PASSCODE_LENGTH}
                className="w-44 rounded-lg border border-neutral-700 bg-neutral-900 px-8 py-1.5 text-xs text-neutral-200 placeholder:text-fg-subtle focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
              />
              <button
                type="button"
                onClick={() => setShowPasscode(!showPasscode)}
                aria-label={
                  showPasscode ? 'パスコードを隠す' : 'パスコードを表示'
                }
                className="absolute right-1 rounded-sm p-1 text-neutral-400 hover:text-neutral-200"
              >
                {showPasscode ? (
                  <EyeSlashIcon className="size-3.5" />
                ) : (
                  <EyeIcon className="size-3.5" />
                )}
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-1.5">
            <label
              htmlFor="expiration-select"
              className="text-xs text-neutral-400"
            >
              有効期限:
            </label>
            <select
              id="expiration-select"
              aria-describedby={
                canSelectNeverExpiration === false
                  ? 'expiration-login-hint'
                  : undefined
              }
              disabled={isPublishing}
              value={expiration}
              onChange={(e) =>
                setExpiration(e.target.value as ExpirationPreset)
              }
              className="rounded-lg border border-neutral-700 bg-neutral-900 px-2.5 py-1.5 text-xs text-neutral-200 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
            >
              {expirationOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            {canSelectNeverExpiration === false && (
              <span
                id="expiration-login-hint"
                className="text-xs text-fg-subtle"
              >
                無期限はログインすると選べます
              </span>
            )}
          </div>

          <button
            type="button"
            disabled={!canPublish || isResolving || isPublishing}
            onClick={handlePublish}
            className={`inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold shadow-md transition-[color,background-color,box-shadow,scale] ${
              canPublish && !isResolving && !isPublishing
                ? 'cursor-pointer bg-primary text-white hover:bg-primary-hover hover:shadow-blue-500/20 active:scale-98'
                : 'cursor-not-allowed bg-neutral-800 text-fg-subtle'
            }`}
          >
            {isPublishing ? (
              <>
                <SpinnerSvg className="size-4" />
                <span>公開中...</span>
              </>
            ) : isFilesReady && !turnstileToken && isTurnstileFailed ? (
              <span>認証できません</span>
            ) : isFilesReady && !turnstileToken ? (
              <>
                <SpinnerSvg className="size-4 animate-spin text-neutral-400" />
                <span>認証中...</span>
              </>
            ) : (
              <>
                <PublishSvg className="size-4" />
                <span>
                  {missingCount > 0 && allowIncompletePublish
                    ? '未解決画像を残してWeb公開する'
                    : 'Web公開する'}
                </span>
              </>
            )}
          </button>
        </div>

        {showAnonymousUploadWarning && (
          <AnonymousUploadWarning className="sm:text-right" />
        )}

        <details className="rounded-lg border border-neutral-800 bg-neutral-900/40 px-3 py-2 text-xs text-neutral-400">
          <summary className="cursor-pointer text-neutral-300 select-none">
            期限を過ぎた後の扱い
          </summary>
          <p className="mt-2 leading-relaxed">{describeGracePeriodSummary()}</p>
          <p className="mt-1 leading-relaxed">{describeDeletionSchedule()}</p>
        </details>
      </div>
    </>
  );
}
