import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  isValidPasscodeLength,
  MAX_PASSCODE_LENGTH,
  MIN_PASSCODE_LENGTH,
  type DocumentVisibility,
  type ExpirationPreset,
} from '@patto-md/shared';
import { SpinnerSvg } from '../../svg/FileIcons';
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
import { useFocusRequest } from '../../../lib/ui/useFocusRequest';
import { useMediaQuery } from '../../../lib/ui/useMediaQuery';
import { TOUCH_TARGET_CLASS } from '../../ui/classes';
import {
  PublishSettingsFields,
  PublishSettingsSummary,
} from './PublishSettingsFields';

/** 2 列にする画面の幅。これより狭い画面は 1 列にし、公開の操作を下端に置く。 */
const WIDE_LAYOUT_QUERY = '(min-width: 900px)';

/** 公開ボタンの近くに添える、公開の設定の要約の `id`。 */
const SETTINGS_SUMMARY_ID = 'publish-settings-summary';

/**
 * 下端に固定する欄の高さを測り、ページの下の余白 (global.css) に渡す。
 * エラーの文の長さで高さが変わるため、固定の値にはしない。
 */
function useBarHeightProperty() {
  return useCallback((bar: HTMLDivElement | null) => {
    if (!bar || typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const { style } = document.documentElement;
    const observer = new ResizeObserver(() => {
      style.setProperty('--publish-bar-height', `${bar.offsetHeight}px`);
    });
    observer.observe(bar);
    return () => {
      observer.disconnect();
      style.removeProperty('--publish-bar-height');
    };
  }, []);
}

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
   * 公開が指定のフォルダの中に限られているか。フォルダを選んだ後も真のままで、投稿先の欄の見出しで必須と示す。
   * 省略した場合は、偽として扱う。
   */
  isDestinationRequired?: boolean;
  /**
   * 公開の操作と同じ列に、悪質な文書を削除することがあるという注意書きを出すか。
   * 一般のアップロードを許可しているサイトで真にする。省略した場合は、偽として扱う。
   */
  showAnonymousUploadWarning?: boolean;
  /**
   * ファイルの一覧の下に置く、投稿先 (フォルダとタグ) の入力欄。
   * 省略した場合は、何も出さない。
   */
  destinationFields?: ReactNode;
  /**
   * 投稿先の欄を開いて見せる理由を表す文字列。指定の有無や、直す点の内容を入れる。
   * 空でない別の値に変わるたびに開き、その後は利用者が閉じられる。省略した場合は、開かない。
   */
  destinationOpenReason?: string;
  /** 投稿先の下に置く、ファイルを追加する受付欄。省略した場合は、何も出さない。 */
  appendArea?: ReactNode;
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
  /** 受け付けた内容の表示。投稿先より上に置く。 */
  children?: ReactNode;
}

/**
 * 公開の画面の、ファイルを選んだ後の配置と、公開の設定と操作を表示する。
 *
 * - 900px 以上は 2 列にする。左は受け付けた内容 (`children`)、投稿先、追加の受付欄。
 *   右は公開の設定、ボット検証、公開の操作、注意書きで、スクロールしても見える位置に置く。
 * - 900px 未満は 1 列にし、左の列の内容、注意書き、公開の設定、ボット検証の順に並べ、
 *   公開できない理由、今の公開範囲と有効期限、公開ボタンは下端に固定する。
 *
 * 見た目の順、記述の順、Tab の順をそろえるため、並べ替えは描画で切り替える。
 * ボット検証の欄と受け付けた内容は、幅が変わっても作り直さない位置に置く。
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
 *   Turnstile -- 該当 --> M4["検証中、操作待ち、検証の失敗のどれか"]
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
  isDestinationRequired = false,
  showAnonymousUploadWarning = false,
  destinationFields,
  destinationOpenReason = '',
  appendArea,
  children,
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
  const [visibility, setVisibility] = useState<DocumentVisibility>('public');
  const [passcode, setPasscode] = useState('');
  const isWide = useMediaQuery(WIDE_LAYOUT_QUERY);
  const turnstileSectionRef = useRef<HTMLDivElement>(null);
  const publishBarRef = useBarHeightProperty();
  const [isDestinationOpen, setIsDestinationOpen] = useState(
    destinationOpenReason !== '',
  );
  /** 直前の描画の `destinationOpenReason`。別の理由に変わったときに開く。 */
  const [lastOpenReason, setLastOpenReason] = useState(destinationOpenReason);
  if (lastOpenReason !== destinationOpenReason) {
    setLastOpenReason(destinationOpenReason);
    if (destinationOpenReason !== '') {
      setIsDestinationOpen(true);
    }
  }
  const {
    token: turnstileToken,
    failed: isTurnstileFailed,
    needsInteraction: isTurnstileInteractive,
    widgetProps: turnstileProps,
    take: takeTurnstileToken,
  } = useTurnstileToken();

  const publishErrorRef = useRef<HTMLDivElement>(null);
  const requestFocus = useFocusRequest();
  // 公開中は押したボタンが無効になり、フォーカスが失われる。失敗して終わったら、理由へ移す。
  useEffect(() => {
    if (!isPublishing) {
      return undefined;
    }
    return () => requestFocus(() => publishErrorRef.current);
  }, [isPublishing, requestFocus]);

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

  /** ボット検証の欄を画面の中央に出して、フォーカスを移す。 */
  const goToTurnstile = () => {
    const section = turnstileSectionRef.current;
    section?.scrollIntoView?.({ block: 'center' });
    section?.focus({ preventScroll: true });
  };

  /**
   * 公開できない理由の文から、ボット検証の欄へ移るボタン (1 列の場合)。
   * 検証中は欄に何も出ないため、操作待ちと失敗のときだけ出す。
   */
  const turnstileShortcut = !isWide &&
    (isTurnstileInteractive || isTurnstileFailed) && (
      <button
        type="button"
        onClick={goToTurnstile}
        className="ml-1 inline-flex min-h-11 items-center text-accent underline underline-offset-2 sm:min-h-6 pointer-coarse:min-h-11"
      >
        検証の欄へ
      </button>
    );

  /** 照合の途中は、前の結果で公開できる状態でも、公開を受け付けない。 */
  const isPublishable = canPublish && !isResolving;

  const consent = missingCount > 0 && !hasFileErrors && (
    <div className="flex items-center gap-2.5 rounded-surface border border-line p-3 text-xs text-fg max-sm:py-0 pointer-coarse:py-0">
      <input
        id="allow-incomplete"
        type="checkbox"
        disabled={isPublishing || isResolving}
        checked={allowIncompletePublish}
        onChange={(e) =>
          setConsentedMissingPaths(
            e.target.checked
              ? new Set(reconciliation?.missing.map((asset) => asset.cleanPath))
              : null,
          )
        }
        className="size-4 rounded border-line-strong bg-surface text-primary focus:ring-focus disabled:cursor-not-allowed disabled:opacity-50"
      />
      <label
        htmlFor="allow-incomplete"
        className={`inline-flex cursor-pointer items-center select-none ${TOUCH_TARGET_CLASS}`}
      >
        不足画像をリンク切れのまま公開することを許可する
      </label>
    </div>
  );

  const destination = destinationFields && (
    <details
      open={isDestinationOpen}
      onToggle={(e) => setIsDestinationOpen(e.currentTarget.open)}
      className="border-y border-line"
    >
      <summary className="flex min-h-11 cursor-pointer items-center text-sm text-fg select-none">
        {isDestinationRequired ? '投稿先 (必須) とタグ' : '投稿先とタグ (任意)'}
      </summary>
      <div className="pb-3">{destinationFields}</div>
    </details>
  );

  const notes = (
    <div className="space-y-2">
      {showAnonymousUploadWarning && <AnonymousUploadWarning />}
      <details className="text-xs text-fg-muted">
        <summary className="flex min-h-11 cursor-pointer items-center select-none sm:min-h-8 pointer-coarse:min-h-11">
          期限を過ぎた後の扱い
        </summary>
        <p className="leading-relaxed">{describeGracePeriodSummary()}</p>
        <p className="mt-1 leading-relaxed">{describeDeletionSchedule()}</p>
      </details>
    </div>
  );

  const settings = (
    <section aria-labelledby="publish-settings-heading" className="space-y-3">
      <h2
        id="publish-settings-heading"
        className="text-sm font-bold text-heading"
      >
        公開の設定
      </h2>
      <PublishSettingsFields
        visibility={visibility}
        onVisibilityChange={setVisibility}
        passcode={passcode}
        onPasscodeChange={setPasscode}
        expiration={expiration}
        onExpirationChange={setExpiration}
        canSelectNeverExpiration={canSelectNeverExpiration}
        disabled={isPublishing}
      />
    </section>
  );

  const turnstile = (
    <div
      ref={turnstileSectionRef}
      tabIndex={-1}
      role="group"
      aria-label="ボット検証"
      className="flex justify-center"
    >
      <TurnstileWidget {...turnstileProps} theme="dark" size="flexible" />
    </div>
  );

  const actions = (
    <div className="space-y-3">
      {publishErrorMessage && (
        <div
          ref={publishErrorRef}
          tabIndex={-1}
          role="alert"
          className="rounded-surface border border-danger/40 p-3 text-xs text-danger outline-none"
        >
          <p className="font-semibold">公開の処理でエラーが発生しました。</p>
          <p className="mt-1">{publishErrorMessage}</p>
        </div>
      )}

      {/* 公開できない理由と進捗の変化を読み上げる。 */}
      <div className="min-w-0" aria-live="polite">
        {isPublishing ? (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs text-fg">
              <span className="font-medium">{progressMessage}</span>
              <span aria-hidden="true" className="font-mono text-fg-muted">
                {progressPercent}%
              </span>
            </div>
            <div
              role="progressbar"
              aria-label="公開の進捗"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progressPercent}
              className="h-1.5 w-full overflow-hidden rounded-full bg-surface-strong"
            >
              <div
                className="size-full origin-left bg-focus transition-transform duration-300 ease-out"
                style={getProgressBarFillStyle(progressPercent)}
              />
            </div>
          </div>
        ) : !isPublishable ? (
          <p className="text-xs text-warning">
            {isLoginRequiredToPublish ? (
              '公開するには、ログインしてください。'
            ) : markdownFile === null ? (
              'Markdownファイルをドロップしてください。'
            ) : hasFileErrors ? (
              'ファイルエラーを解消してください。'
            ) : missingCount > 0 && !allowIncompletePublish ? (
              `未解決の画像が ${missingCount} 件残っています。不足ファイルを追加するか、「不足画像をリンク切れのまま公開することを許可する」にチェックを入れてください。`
            ) : !isPasscodeValid ? (
              `パスコードは${MIN_PASSCODE_LENGTH}〜${MAX_PASSCODE_LENGTH}文字で入力してください。`
            ) : isFolderRequiredToPublish ? (
              'このサイトでは、指定のフォルダの中にだけ公開できます。投稿先のフォルダを選んでください。'
            ) : !isDestinationValid ? (
              isDestinationPending ? (
                '投稿先のフォルダを確認しています...'
              ) : (
                '投稿先の入力を直してください。'
              )
            ) : isFilesReady && !turnstileToken ? (
              <>
                {isTurnstileFailed
                  ? 'ボット検証に失敗しました。上の欄から再試行してください。'
                  : isTurnstileInteractive
                    ? '上の欄でボット検証を完了してください。'
                    : 'ボット検証を行っています...'}
                {turnstileShortcut}
              </>
            ) : (
              'ファイルを解決中...'
            )}
          </p>
        ) : (
          <p className="text-xs text-success">
            {missingCount > 0
              ? `未解決画像が ${missingCount} 件ありますが、公開準備が整いました。`
              : reconciliation !== null && reconciliation.resolved.size > 0
                ? '画像はすべて見つかりました。公開できます。'
                : '公開できます。'}
          </p>
        )}
      </div>

      {!isWide && (
        <PublishSettingsSummary
          id={SETTINGS_SUMMARY_ID}
          visibility={visibility}
          expiration={expiration}
        />
      )}

      <button
        type="button"
        aria-describedby={isWide ? undefined : SETTINGS_SUMMARY_ID}
        disabled={!isPublishable || isPublishing}
        onClick={handlePublish}
        className={`inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-control px-5 py-2.5 text-sm font-semibold transition-[color,background-color,scale] ${
          isPublishable && !isPublishing
            ? 'cursor-pointer bg-primary text-white hover:bg-primary-hover active:scale-98'
            : 'cursor-not-allowed bg-surface-strong text-fg-subtle'
        }`}
      >
        {isPublishing ? (
          <>
            <SpinnerSvg className="size-4" />
            <span>公開中...</span>
          </>
        ) : isFilesReady && !turnstileToken && isTurnstileFailed ? (
          <span>検証できません</span>
        ) : isFilesReady && !turnstileToken && isTurnstileInteractive ? (
          <span>検証の操作待ち</span>
        ) : isFilesReady && !turnstileToken ? (
          <>
            <SpinnerSvg className="size-4 animate-spin text-fg-muted" />
            <span>検証中...</span>
          </>
        ) : (
          <>
            <PublishSvg className="size-4" />
            <span>
              {missingCount > 0 && allowIncompletePublish
                ? '未解決画像を残して公開する'
                : '公開する'}
            </span>
          </>
        )}
      </button>
    </div>
  );

  return (
    <div
      className={
        isWide
          ? 'grid grid-cols-[minmax(0,1fr)_22.5rem] items-start gap-8'
          : 'space-y-6'
      }
    >
      <div className="min-w-0 space-y-6">
        {children}
        {consent}
        {destination}
        {appendArea}
      </div>
      <div
        className={
          isWide
            ? 'sticky top-18 max-h-[calc(100dvh-5.5rem)] space-y-4 overflow-y-auto rounded-surface border border-line p-4'
            : 'space-y-4'
        }
      >
        {!isWide && notes}
        {settings}
        {turnstile}
        {isWide && actions}
        {isWide && notes}
      </div>
      {!isWide && (
        <div
          ref={publishBarRef}
          data-publish-bar
          className="sticky bottom-0 z-10 -mx-4 border-t border-line bg-canvas px-4 py-3 sm:-mx-6 sm:px-6"
        >
          {actions}
        </div>
      )}
    </div>
  );
}
