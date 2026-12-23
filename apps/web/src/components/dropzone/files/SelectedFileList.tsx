import { useState, type ReactNode } from 'react';
import type { Root } from 'mdast';
import {
  isValidPasscodeLength,
  MAX_PASSCODE_LENGTH,
  MIN_PASSCODE_LENGTH,
  type DocumentVisibility,
  type ExpirationPreset,
} from '@patto-md/shared';
import { NON_IMAGE_NOTATION_LABELS } from '@patto-md/shared/markdown';
import {
  FileDocumentSvg,
  ImageSvg,
  CloseSvg,
  CheckSvg,
  WarningSvg,
  SpinnerSvg,
} from '../../svg/FileIcons';
import { EyeIcon, EyeSlashIcon, LockIcon } from '../../svg/ActionIcons';
import { PublishSvg } from '../../svg/PublishIcon';
import { MarkdownPreview } from './MarkdownPreview';
import { TurnstileWidget } from '../../turnstile';
import { useTurnstileToken } from '../../turnstile/useTurnstileToken';
import { AnonymousUploadWarning } from '../notices/AnonymousUploadWarning';
import type { ParsedFiles, VirtualFile } from '../../../lib/publish/types';
import { compareRelativePaths } from '../../../lib/publish/scanFiles';
import type {
  NonImageNotation,
  ReconciliationResult,
  ResolvedAsset,
} from '../../../lib/markdown';
import {
  describeDeletionSchedule,
  describeGracePeriodSummary,
} from '../../../lib/documents/gracePeriod';
import { formatFileSize } from '../../../lib/format/fileSize';
import { getProgressBarFillStyle } from '../../../lib/ui/progressBar';
import { assessPublishFiles } from '../../../lib/api/pipeline/publishFiles';
import { Tabs } from '../../ui/Tabs';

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

/** 一覧の表示。ファイルの構成か、本文のプレビュー。 */
type FileListView = 'files' | 'preview';

/** 表示の切り替えのタブの `id` の接頭辞。 */
const VIEW_TAB_ID_PREFIX = 'file-list-tab-';
/** 表示の切り替えの内容の領域の `id`。 */
const VIEW_PANEL_ID = 'file-list-tab-panel';

/** 選択済みファイル一覧プレビューコンポーネントのプロパティ定義。 */
interface SelectedFileListProps {
  /** パース済みファイル群。 */
  parsedFiles: ParsedFiles;
  /** 突合結果オブジェクト。 */
  reconciliation: ReconciliationResult | null;
  /** プレビュー用URLマップ。 */
  previewUrlMap: Map<string, string>;
  /** MDAST構文木ルート。 */
  ast: Root | null;
  /** ドキュメントタイトル。 */
  title: string | null;
  /** 画像のつもりで書かれたが、画像の記法として扱われない書き方。公開は止めずに知らせる。 */
  nonImageNotations?: NonImageNotation[];
  /** 公開済みの画像の配信パス (`/api/assets/...`) の参照。アップロードせずにそのまま参照することを知らせる。 */
  hostedAssetUrls?: string[];
  /** 突合・解析中フラグ。 */
  isResolving: boolean;
  /** 公開準備完了フラグ。 */
  isReadyToPublish: boolean;
  /** 不足画像モーダル表示ハンドラー。 */
  onOpenMissingModal: () => void;
  /**
   * 同名のファイルの候補から選んだ画像の選択を取り消すハンドラー。参照のパス (`cleanPath`) を受け取る。
   * 省略した場合は、選び直す操作を表示しない。
   */
  onClearCandidateSelection?: (cleanPath: string) => void;
  /**
   * 添付のファイルを外すハンドラー。添付の相対パスを受け取る。
   * 省略した場合は、外す操作を表示しない。
   */
  onRemoveAsset?: (relativePath: string) => void;
  /**
   * 本文にする Markdown を選び直すハンドラー。Markdown の相対パスを受け取る。
   * 省略した場合は、選び直す操作を表示しない。
   */
  onSelectMarkdownFile?: (relativePath: string) => void;
  /** リセットハンドラー。 */
  onReset: () => void;
  /** 公開処理の実行中フラグ。 */
  isPublishing?: boolean;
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

/**
 * 選択・投入されたファイル一覧およびプレビューを表示するコンポーネント。
 *
 * @param props - コンポーネントのプロパティ。
 * @returns ファイル一覧およびプレビューUI。
 */
export function SelectedFileList({
  parsedFiles,
  reconciliation,
  previewUrlMap,
  ast,
  title,
  nonImageNotations = [],
  hostedAssetUrls = [],
  isResolving,
  isReadyToPublish: _isReadyToPublish,
  onOpenMissingModal,
  onClearCandidateSelection,
  onRemoveAsset,
  onSelectMarkdownFile,
  onReset,
  isPublishing = false,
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
}: SelectedFileListProps) {
  const { markdownFile, otherMarkdownFiles, assetFiles, totalSize } =
    parsedFiles;
  /** 本文の候補の Markdown (相対パスの順)。 */
  const markdownCandidates = [
    ...(markdownFile ? [markdownFile] : []),
    ...otherMarkdownFiles,
  ].sort(compareRelativePaths);
  /** アップロードするファイル、除外するファイル、公開を止める問題の判定。 */
  const fileAssessment = assessPublishFiles(parsedFiles, reconciliation);
  const hasBlockingIssues = fileAssessment.hasBlockingIssues;
  /**
   * 利用者が直すべきファイルの問題があるかどうか。
   * 照合が古いことは、照合のやり直しで解消するため含めない (公開は `hasBlockingIssues` で止める)。
   */
  const hasFileErrors =
    fileAssessment.isMarkdownSizeExceeded ||
    fileAssessment.isUploadTotalSizeExceeded ||
    fileAssessment.unsupportedReferencedAssets.length > 0 ||
    fileAssessment.oversizedReferencedAssets.length > 0;
  /** 形式やサイズに問題があるが、本文から参照されないため除外するファイルの数。 */
  const excludedProblemCount = fileAssessment.excludedAssets.filter(
    (asset) => asset.isTypeUnsupported || asset.isSizeExceeded,
  ).length;

  const [activeTab, setActiveTab] = useState<FileListView>('files');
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
    widgetProps: turnstileProps,
    take: takeTurnstileToken,
  } = useTurnstileToken();

  const assetList = Array.from(assetFiles.values());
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
  /** 同名のファイルが複数あって決まらない未解決の画像があるかどうか。 */
  const hasAmbiguousMissing =
    reconciliation?.missing.some(
      (asset) => asset.reason === 'ambiguous_basename',
    ) ?? false;
  /** 添付の相対パスから、照合で採用した解決済みの画像を引く表。 */
  const resolvedByRelativePath = new Map<string, ResolvedAsset>();
  /** 添付の相対パスから、ファイル名だけの一致で採用した参照のパスを引く表。 */
  const basenameMatchesByRelativePath = new Map<string, string[]>();
  /** 添付の相対パスから、利用者が候補から選んで採用した参照のパスを引く表。 */
  const selectedMatchesByRelativePath = new Map<string, string[]>();
  for (const asset of reconciliation?.resolved.values() ?? []) {
    resolvedByRelativePath.set(asset.relativePath, asset);
    const matches =
      asset.matchType === 'basename'
        ? basenameMatchesByRelativePath
        : asset.matchType === 'selected'
          ? selectedMatchesByRelativePath
          : null;
    if (matches) {
      const cleanPaths = matches.get(asset.relativePath) ?? [];
      cleanPaths.push(asset.cleanPath);
      matches.set(asset.relativePath, cleanPaths);
    }
  }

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
    <div className="space-y-6">
      {/* 全体サマリーおよびタブ切替 */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-neutral-800 pb-4">
        <div>
          <h2 className="text-base font-bold text-neutral-100">
            受け付けたドキュメント
          </h2>
          <p className="mt-0.5 text-xs text-neutral-400">
            合計: {assetList.length + markdownCandidates.length} 件 (
            {formatFileSize(totalSize)})
            {reconciliation && (
              <>
                {' '}
                • アップロード:{' '}
                {fileAssessment.uploadAssets.length + (markdownFile ? 1 : 0)} 件
                (
                <span
                  className={
                    fileAssessment.isUploadTotalSizeExceeded
                      ? 'font-bold text-red-400'
                      : 'text-neutral-300'
                  }
                >
                  圧縮前 {formatFileSize(fileAssessment.uploadTotalSize)}
                </span>
                )
              </>
            )}
          </p>
        </div>

        {/* タブ切り替えコントロール */}
        <div className="flex items-center gap-2">
          <Tabs<FileListView>
            label="表示の切り替え"
            items={[
              {
                id: 'files',
                label: 'ファイル構成',
                elementId: `${VIEW_TAB_ID_PREFIX}files`,
                panelId: VIEW_PANEL_ID,
              },
              {
                id: 'preview',
                label: 'プレビュー',
                elementId: `${VIEW_TAB_ID_PREFIX}preview`,
                panelId: VIEW_PANEL_ID,
              },
            ]}
            selected={activeTab}
            onSelect={setActiveTab}
            disabled={isPublishing}
            className="flex rounded-lg border border-neutral-800 bg-neutral-950 p-0.5 text-xs"
            tabClassName={(isSelected) =>
              `rounded-md px-3 py-1 font-medium transition-colors ${
                isSelected
                  ? 'bg-neutral-800 text-neutral-100 shadow-xs'
                  : 'text-neutral-400 hover:text-neutral-200'
              }`
            }
          />

          <button
            type="button"
            disabled={isPublishing}
            onClick={onReset}
            className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-700/80 bg-neutral-800/60 px-3 py-1.5 text-xs font-medium text-neutral-300 transition-colors hover:border-neutral-600 hover:bg-neutral-800 hover:text-neutral-100 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <CloseSvg className="size-3.5" />
            <span>選び直す</span>
          </button>
        </div>
      </div>

      {/* 制約違反エラー警告表示 */}
      {hasFileErrors && (
        <div className="rounded-lg border border-red-500/30 bg-red-950/20 p-3 text-xs text-red-300">
          <p className="font-semibold">一部のファイルに問題があります。</p>
          <ul className="mt-1 list-inside list-disc space-y-0.5 text-red-400/90">
            {fileAssessment.isUploadTotalSizeExceeded && (
              <li>
                アップロードするファイルの合計サイズが上限(30MB)を超過しています。
              </li>
            )}
            {fileAssessment.isMarkdownSizeExceeded && (
              <li>Markdownファイルのサイズが上限(10MB)を超過しています。</li>
            )}
            {fileAssessment.oversizedReferencedAssets.length > 0 && (
              <li>
                本文から参照されている画像に、単一ファイルサイズの上限を超過しているものがあります。
              </li>
            )}
            {fileAssessment.unsupportedReferencedAssets.length > 0 && (
              <li>
                本文から参照されているファイルに、対応していない形式のものがあります。
              </li>
            )}
          </ul>
        </div>
      )}

      {/* 本文から参照されないため除外する、問題のあるファイルの案内 */}
      {excludedProblemCount > 0 && !isResolving && (
        <p className="text-xs text-neutral-400">
          非対応の形式またはサイズ超過のファイルが {excludedProblemCount}{' '}
          件ありますが、本文から参照されていないため公開から除外します。
        </p>
      )}

      {/* 未解決画像アラートバナー */}
      {missingCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-950/20 p-3.5 text-xs text-amber-300">
          <div className="flex items-center gap-2.5">
            <WarningSvg className="size-5 shrink-0 text-amber-400" />
            <div>
              <p className="font-semibold">
                未解決の画像が {missingCount} 件あります。
              </p>
              <p className="mt-0.5 text-amber-400/80">
                {hasAmbiguousMissing
                  ? '同じ名前の画像が複数あります。使う画像を選んでください。見つからない画像は追加ドロップで補うことができます。'
                  : 'ドキュメント内で参照されている画像が見つかりません。追加ドロップで補うことができます。'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isPublishing}
            onClick={onOpenMissingModal}
            className="shrink-0 rounded-lg bg-amber-500/20 px-3 py-1.5 text-xs font-semibold text-amber-200 transition-colors hover:bg-amber-500/30 disabled:cursor-not-allowed disabled:opacity-50"
          >
            不足画像を追加する
          </button>
        </div>
      )}

      {/* 画像の記法として扱われない書き方の案内 */}
      {nonImageNotations.length > 0 && (
        <div
          data-non-image-notations
          className="rounded-lg border border-amber-500/30 bg-amber-950/20 p-3 text-xs text-amber-300"
        >
          <p className="font-semibold">
            画像として扱われない書き方が {nonImageNotations.length} 件あります。
          </p>
          <p className="mt-0.5 text-amber-400/80">
            公開はできますが、これらは画像として表示されません。画像は
            ![代替テキスト](パス)
            の形で書いてください。パスに空白を含む場合は、パスを &lt; と &gt;
            で囲んでください。
          </p>
          <ul className="mt-1.5 list-inside list-disc space-y-0.5 break-all">
            {nonImageNotations.map((notation, index) => (
              <li key={index}>
                {`${notation.line} 行目: `}
                <code className="font-mono">{notation.text}</code> (
                {NON_IMAGE_NOTATION_LABELS[notation.kind]})
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* 公開済みの画像の参照の案内 */}
      {hostedAssetUrls.length > 0 && (
        <div
          data-hosted-asset-urls
          className="rounded-lg border border-neutral-800 bg-neutral-900/50 p-3 text-xs text-neutral-300"
        >
          <p className="font-semibold">
            公開済みの画像を {hostedAssetUrls.length} 件参照しています。
          </p>
          <p className="mt-0.5 text-neutral-400">
            これらの画像はアップロードせず、公開済みの画像をそのまま参照します。元の文書の削除、有効期限の切れ、有効期限の延長などで、表示されなくなることがあります。
          </p>
          <ul className="mt-1.5 list-inside list-disc space-y-0.5 font-mono break-all">
            {hostedAssetUrls.map((url) => (
              <li key={url}>{url}</li>
            ))}
          </ul>
        </div>
      )}

      {/* タブコンテンツ */}
      <div
        id={VIEW_PANEL_ID}
        role="tabpanel"
        aria-labelledby={`${VIEW_TAB_ID_PREFIX}${activeTab}`}
      >
        {activeTab === 'files' ? (
          <div className="space-y-6">
            {/* Markdownファイル表示 */}
            <div className="space-y-2">
              <span className="text-xs font-semibold tracking-wider text-neutral-400 uppercase">
                Markdownドキュメント
              </span>
              {markdownFile ? (
                <div className="flex items-center justify-between rounded-xl border border-blue-500/30 bg-blue-950/10 p-3.5 sm:p-4">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-blue-600/20 text-blue-400">
                      <FileDocumentSvg className="size-5" />
                    </div>
                    <div className="min-w-0 truncate">
                      <p className="truncate text-sm font-semibold text-neutral-100">
                        {markdownFile.relativePath}
                      </p>
                      <p className="text-xs text-neutral-400">
                        {formatFileSize(markdownFile.file.size)}
                        {title ? ` • タイトル: "${title}"` : ''}
                      </p>
                    </div>
                  </div>
                  {markdownFile.isSizeExceeded && (
                    <span className="shrink-0 rounded bg-red-900/60 px-2 py-0.5 text-[11px] font-medium text-red-300">
                      サイズ超過
                    </span>
                  )}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-amber-500/40 bg-amber-950/10 p-4 text-xs text-amber-300">
                  Markdownファイル (.md)
                  が含まれていません。Markdownファイルをドロップしてください。
                </div>
              )}
              {markdownFile &&
                markdownCandidates.length > 1 &&
                onSelectMarkdownFile && (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <label
                      htmlFor="markdown-file-select"
                      className="text-neutral-400"
                    >
                      Markdownが {markdownCandidates.length}{' '}
                      件あります。本文にするファイル:
                    </label>
                    <select
                      id="markdown-file-select"
                      disabled={isPublishing}
                      value={markdownFile.relativePath}
                      onChange={(e) => onSelectMarkdownFile(e.target.value)}
                      className="max-w-full rounded-lg border border-neutral-700 bg-neutral-900 px-2.5 py-1.5 font-mono text-xs text-neutral-200 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {markdownCandidates.map((candidate) => (
                        <option
                          key={candidate.relativePath}
                          value={candidate.relativePath}
                        >
                          {candidate.relativePath}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
            </div>

            {/* 添付アセット一覧 */}
            {assetList.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold tracking-wider text-neutral-400 uppercase">
                    添付アセット画像 ({assetList.length}件)
                  </span>
                  {reconciliation && (
                    <span className="text-[11px] text-neutral-400">
                      解決済み: {reconciliation.totalResolvedCount}件 / 未参照:{' '}
                      {reconciliation.unused.length}件
                    </span>
                  )}
                </div>

                <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                  {assetList.map((asset: VirtualFile) => {
                    const resolvedAsset = resolvedByRelativePath.get(
                      asset.relativePath,
                    );
                    const isResolved = Boolean(resolvedAsset);
                    const blobUrl = resolvedAsset
                      ? previewUrlMap.get(resolvedAsset.cleanPath)
                      : undefined;
                    const isUnused = reconciliation?.unused.some(
                      (u) => u.relativePath === asset.relativePath,
                    );
                    const basenameMatches = basenameMatchesByRelativePath.get(
                      asset.relativePath,
                    );
                    const selectedMatches = selectedMatchesByRelativePath.get(
                      asset.relativePath,
                    );

                    return (
                      <div
                        key={asset.relativePath}
                        className="flex items-center justify-between rounded-lg border border-neutral-800 bg-neutral-900/40 p-2.5 text-xs transition-colors hover:border-neutral-700"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          {/* サムネイルまたはアイコンプレビュー */}
                          <div className="flex size-9 shrink-0 items-center justify-center overflow-hidden rounded bg-neutral-800 text-neutral-400">
                            {blobUrl ? (
                              <img
                                src={blobUrl}
                                alt={asset.relativePath}
                                className="size-full object-cover"
                                loading="lazy"
                                decoding="async"
                              />
                            ) : (
                              <ImageSvg className="size-4" />
                            )}
                          </div>

                          <div className="min-w-0">
                            <p className="truncate font-mono text-neutral-200">
                              {asset.relativePath}
                            </p>
                            <div className="flex items-center gap-2 text-[11px] text-neutral-500">
                              <span>{formatFileSize(asset.file.size)}</span>
                              {isResolved && (
                                <span className="inline-flex items-center gap-1 text-emerald-400">
                                  <CheckSvg className="size-3" />
                                  <span>解決済み</span>
                                </span>
                              )}
                              {basenameMatches && (
                                <span
                                  data-match="basename"
                                  title={`本文の参照: ${basenameMatches.join(', ')}`}
                                  className="text-amber-400"
                                >
                                  ファイル名で一致
                                  <span className="sr-only">
                                    {` (本文の参照: ${basenameMatches.join(', ')})`}
                                  </span>
                                </span>
                              )}
                              {selectedMatches && (
                                <span
                                  data-match="selected"
                                  title={`本文の参照: ${selectedMatches.join(', ')}`}
                                  className="text-sky-400"
                                >
                                  候補から選択
                                  <span className="sr-only">
                                    {` (本文の参照: ${selectedMatches.join(', ')})`}
                                  </span>
                                </span>
                              )}
                              {isUnused && (
                                <span className="text-neutral-500">
                                  (本文未参照・除外)
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-2 pl-2">
                          {selectedMatches && onClearCandidateSelection && (
                            <button
                              type="button"
                              disabled={isPublishing}
                              onClick={() => {
                                for (const cleanPath of selectedMatches) {
                                  onClearCandidateSelection(cleanPath);
                                }
                              }}
                              aria-label={`${asset.relativePath} の選択を取り消して候補を選び直す`}
                              className="rounded bg-neutral-800 px-2 py-1 text-[11px] text-neutral-300 transition-colors hover:bg-neutral-700 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              候補を選び直す
                            </button>
                          )}
                          {onRemoveAsset && (
                            <button
                              type="button"
                              disabled={isPublishing}
                              onClick={() => onRemoveAsset(asset.relativePath)}
                              aria-label={`${asset.relativePath} を外す`}
                              className="rounded bg-neutral-800 px-2 py-1 text-[11px] text-neutral-300 transition-colors hover:bg-neutral-700 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              外す
                            </button>
                          )}
                          {asset.isSizeExceeded && (
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] ${
                                isUnused
                                  ? 'bg-neutral-800 text-neutral-400'
                                  : 'bg-red-900/60 text-red-300'
                              }`}
                            >
                              サイズ超過
                            </span>
                          )}
                          {asset.isTypeUnsupported && (
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] ${
                                isUnused
                                  ? 'bg-neutral-800 text-neutral-400'
                                  : 'bg-amber-900/60 text-amber-300'
                              }`}
                            >
                              非対応形式
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        ) : (
          /* ドキュメントプレビュータブ */
          <MarkdownPreview
            title={title}
            ast={ast}
            reconciliation={reconciliation}
            previewUrlMap={previewUrlMap}
          />
        )}
      </div>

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
        <div className="rounded-xl border border-red-500/30 bg-red-950/20 p-3.5 text-xs text-red-300">
          <p className="font-semibold">公開処理に失敗しました。</p>
          <p className="mt-1 text-red-400">{publishErrorMessage}</p>
        </div>
      )}

      {destinationFields}

      <div className="flex justify-center border-t border-neutral-800/60 pt-4">
        <TurnstileWidget {...turnstileProps} theme="dark" size="flexible" />
      </div>

      {/* 公開アクションエリア */}
      <div className="flex flex-col gap-4 border-t border-neutral-800 pt-5">
        <div className="min-w-0">
          {isPublishing ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-neutral-300">
                <span className="font-medium">{progressMessage}</span>
                <span className="font-mono text-neutral-400">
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
                  : missingCount > 0 && !allowIncompletePublish
                    ? `未解決の画像が ${missingCount} 件残っています。不足ファイルを追加するか、そのまま公開にチェックを入れてください。`
                    : hasFileErrors
                      ? 'ファイルエラーを解消してください。'
                      : !isPasscodeValid
                        ? `パスコードは${MIN_PASSCODE_LENGTH}〜${MAX_PASSCODE_LENGTH}文字で入力してください。`
                        : isFolderRequiredToPublish
                          ? 'このサイトでは、指定のフォルダの中にだけ公開できます。投稿先のフォルダを選んでください。'
                          : !isDestinationValid
                            ? isDestinationPending
                              ? '投稿先のフォルダを確認しています...'
                              : '投稿先の入力を直してください。'
                            : isFilesReady && !turnstileToken
                              ? 'ボット検証(認証)を行っています...'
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
                type={showPasscode ? 'text' : 'password'}
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder={`パスコード (${MIN_PASSCODE_LENGTH}〜${MAX_PASSCODE_LENGTH}文字)`}
                disabled={isPublishing}
                maxLength={MAX_PASSCODE_LENGTH}
                className="w-44 rounded-lg border border-neutral-700 bg-neutral-900 px-8 py-1.5 text-xs text-neutral-200 placeholder:text-neutral-500 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
              />
              <button
                type="button"
                onClick={() => setShowPasscode(!showPasscode)}
                className="absolute right-2 text-neutral-400 hover:text-neutral-200"
                tabIndex={-1}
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
                className="text-xs text-neutral-500"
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
                ? 'cursor-pointer bg-blue-600 text-white hover:bg-blue-500 hover:shadow-blue-500/20 active:scale-98'
                : 'cursor-not-allowed bg-neutral-800 text-neutral-500'
            }`}
          >
            {isPublishing ? (
              <>
                <SpinnerSvg className="size-4" />
                <span>公開中...</span>
              </>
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
    </div>
  );
}
