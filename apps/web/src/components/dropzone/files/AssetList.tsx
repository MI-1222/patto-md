import { CheckSvg, ImageSvg } from '../../svg/FileIcons';
import type { VirtualFile } from '../../../lib/publish/types';
import type {
  ReconciliationResult,
  ResolvedAsset,
} from '../../../lib/markdown';
import { formatFileSize } from '../../../lib/format/fileSize';
import { TOUCH_TARGET_CLASS } from '../../ui/classes';

/** 行の中の小さなボタンのクラス。 */
const ROW_BUTTON_CLASS = `rounded-control bg-surface-strong px-2 py-1 text-xs text-fg transition-colors not-disabled:hover:bg-line-strong disabled:cursor-not-allowed disabled:opacity-50 max-sm:min-w-11 pointer-coarse:min-w-11 ${TOUCH_TARGET_CLASS}`;

/** `AssetList` と `AssetRow` に共通のプロパティ。 */
export interface AssetActionProps {
  /** 公開処理の実行中か。 */
  isPublishing: boolean;
  /**
   * 同名のファイルの候補から選んだ画像の選択を取り消す。参照のパス (`cleanPath`) を受け取る。
   * 省略した場合は、選び直す操作を表示しない。
   */
  onClearCandidateSelection?: (cleanPath: string) => void;
  /**
   * 添付のファイルを外す。添付の相対パスを受け取る。
   * 省略した場合は、外す操作を表示しない。
   */
  onRemoveAsset?: (relativePath: string) => void;
}

/** `AssetList` のプロパティ。 */
export interface AssetListProps extends AssetActionProps {
  /** 添付のファイル。 */
  assets: VirtualFile[];
  /** 突合結果。 */
  reconciliation: ReconciliationResult | null;
  /** 参照のパスから、プレビュー用 URL を引く表。 */
  previewUrlMap: Map<string, string>;
}

/**
 * 添付のファイルの一覧を、照合の結果とともに表示する。
 *
 * @param props - コンポーネントのプロパティ。
 * @returns 一覧。添付が無い場合は `null`。
 */
export function AssetList({
  assets,
  reconciliation,
  previewUrlMap,
  isPublishing,
  onClearCandidateSelection,
  onRemoveAsset,
}: AssetListProps) {
  if (assets.length === 0) {
    return null;
  }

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

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        <span className="text-xs font-semibold tracking-wider text-neutral-400 uppercase">
          添付アセット画像 ({assets.length}件)
        </span>
        {reconciliation && (
          <span className="text-xs text-fg-muted">
            解決済み: {reconciliation.totalResolvedCount}件 / 未参照:{' '}
            {reconciliation.unused.length}件
          </span>
        )}
      </div>

      <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
        {assets.map((asset) => {
          const resolvedAsset = resolvedByRelativePath.get(asset.relativePath);

          return (
            <AssetRow
              key={asset.relativePath}
              asset={asset}
              isResolved={Boolean(resolvedAsset)}
              blobUrl={
                resolvedAsset
                  ? previewUrlMap.get(resolvedAsset.cleanPath)
                  : undefined
              }
              isUnused={
                reconciliation?.unused.some(
                  (u) => u.relativePath === asset.relativePath,
                ) ?? false
              }
              basenameMatches={basenameMatchesByRelativePath.get(
                asset.relativePath,
              )}
              selectedMatches={selectedMatchesByRelativePath.get(
                asset.relativePath,
              )}
              isPublishing={isPublishing}
              onClearCandidateSelection={onClearCandidateSelection}
              onRemoveAsset={onRemoveAsset}
            />
          );
        })}
      </div>
    </div>
  );
}

/** `AssetRow` のプロパティ。 */
interface AssetRowProps extends AssetActionProps {
  /** 添付のファイル。 */
  asset: VirtualFile;
  /** 照合で採用されたか。 */
  isResolved: boolean;
  /** サムネイルの URL。 */
  blobUrl: string | undefined;
  /** 本文から参照されていないか。 */
  isUnused: boolean;
  /** ファイル名だけの一致で採用した参照のパス。 */
  basenameMatches: string[] | undefined;
  /** 利用者が候補から選んで採用した参照のパス。 */
  selectedMatches: string[] | undefined;
}

/** 添付のファイル 1 件の行。 */
function AssetRow({
  asset,
  isResolved,
  blobUrl,
  isUnused,
  basenameMatches,
  selectedMatches,
  isPublishing,
  onClearCandidateSelection,
  onRemoveAsset,
}: AssetRowProps) {
  return (
    <div className="flex items-center justify-between rounded-lg border border-neutral-800 bg-neutral-900/40 p-2.5 text-xs transition-colors hover:border-neutral-700">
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
          <div className="flex flex-wrap items-center gap-x-2 text-xs text-fg-subtle">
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
              <span className="text-fg-subtle">(本文未参照・除外)</span>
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
            className={ROW_BUTTON_CLASS}
          >
            候補を選び直す
          </button>
        )}
        {onRemoveAsset && (
          <button
            type="button"
            data-remove-asset
            disabled={isPublishing}
            onClick={() => onRemoveAsset(asset.relativePath)}
            aria-label={`${asset.relativePath} を外す`}
            className={ROW_BUTTON_CLASS}
          >
            外す
          </button>
        )}
        {asset.isSizeExceeded && (
          <span
            className={`rounded px-1.5 py-0.5 text-xs ${
              isUnused
                ? 'bg-neutral-800 text-neutral-400'
                : 'bg-danger/10 text-red-300'
            }`}
          >
            サイズ超過
          </span>
        )}
        {asset.isTypeUnsupported && (
          <span
            className={`rounded px-1.5 py-0.5 text-xs ${
              isUnused
                ? 'bg-neutral-800 text-neutral-400'
                : 'bg-warning/10 text-amber-300'
            }`}
          >
            非対応形式
          </span>
        )}
      </div>
    </div>
  );
}
