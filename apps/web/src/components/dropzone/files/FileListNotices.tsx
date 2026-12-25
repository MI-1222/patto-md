import { NON_IMAGE_NOTATION_LABELS } from '@patto-md/shared/markdown';
import { WarningSvg } from '../../svg/FileIcons';
import type {
  NonImageNotation,
  ReconciliationResult,
} from '../../../lib/markdown';
import type { PublishFileAssessment } from '../../../lib/api/pipeline/publishFiles';

/** `FileListNotices` のプロパティ。 */
export interface FileListNoticesProps {
  /** アップロードするファイル、除外するファイル、公開を止める問題の判定。 */
  assessment: PublishFileAssessment;
  /** 利用者が直すべきファイルの問題があるか。 */
  hasFileErrors: boolean;
  /** 本文の読み込みか解析に失敗したか。 */
  hasParseFailed: boolean;
  /** 本文が空か。 */
  hasEmptyContent: boolean;
  /** 突合結果。 */
  reconciliation: ReconciliationResult | null;
  /** 画像のつもりで書かれたが、画像の記法として扱われない書き方。 */
  nonImageNotations: NonImageNotation[];
  /** 公開済みの画像の配信パスの参照。 */
  hostedAssetUrls: string[];
  /** 突合・解析中か。 */
  isResolving: boolean;
  /** 公開処理の実行中か。 */
  isPublishing: boolean;
  /** 不足画像モーダルを開く。 */
  onOpenMissingModal: () => void;
}

/**
 * 受け付けたファイルと本文について、直すべき問題と知らせる事柄を並べる。
 *
 * 該当の無い案内は出さない。要素で囲まずに返すため、間隔は呼び出し側が決める。
 *
 * @param props - コンポーネントのプロパティ。
 * @returns 案内の並び。
 */
export function FileListNotices({
  assessment,
  hasFileErrors,
  hasParseFailed,
  hasEmptyContent,
  reconciliation,
  nonImageNotations,
  hostedAssetUrls,
  isResolving,
  isPublishing,
  onOpenMissingModal,
}: FileListNoticesProps) {
  /** 形式やサイズに問題があるが、本文から参照されないため除外するファイルの数。 */
  const excludedProblemCount = assessment.excludedAssets.filter(
    (asset) => asset.isTypeUnsupported || asset.isSizeExceeded,
  ).length;
  const missingCount = reconciliation?.missing.length || 0;
  /** 同名のファイルが複数あって決まらない未解決の画像があるかどうか。 */
  const hasAmbiguousMissing =
    reconciliation?.missing.some(
      (asset) => asset.reason === 'ambiguous_basename',
    ) ?? false;

  return (
    <>
      {/* 制約違反エラー警告表示 */}
      {hasFileErrors && (
        <div
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-950/20 p-3 text-xs text-red-300"
        >
          <p className="font-semibold">一部のファイルに問題があります。</p>
          <ul className="mt-1 list-inside list-disc space-y-0.5 text-red-400/90">
            {hasParseFailed && (
              <li>
                Markdownファイルの読み込みか解析に失敗しました。ファイルを確認して、選び直してください。
              </li>
            )}
            {hasEmptyContent && (
              <li>
                Markdownファイルが空です。本文を書いたファイルを選んでください。
              </li>
            )}
            {assessment.isUploadTotalSizeExceeded && (
              <li>
                アップロードするファイルの合計サイズが上限(30MB)を超過しています。
              </li>
            )}
            {assessment.isMarkdownSizeExceeded && (
              <li>Markdownファイルのサイズが上限(10MB)を超過しています。</li>
            )}
            {assessment.oversizedReferencedAssets.length > 0 && (
              <li>
                本文から参照されている画像に、単一ファイルサイズの上限を超過しているものがあります。
              </li>
            )}
            {assessment.unsupportedReferencedAssets.length > 0 && (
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
    </>
  );
}
