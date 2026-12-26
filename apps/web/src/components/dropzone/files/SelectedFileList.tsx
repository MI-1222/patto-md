import { useRef, useState, type RefObject } from 'react';
import type { Root } from 'mdast';
import { CloseSvg } from '../../svg/FileIcons';
import { MarkdownPreview } from './MarkdownPreview';
import { FileListNotices } from './FileListNotices';
import { MarkdownFilesSection } from './MarkdownFilesSection';
import { AssetList } from './AssetList';
import { PublishForm, type PublishFormOptions } from './PublishForm';
import type { ParsedFiles } from '../../../lib/publish/types';
import { compareRelativePaths } from '../../../lib/publish/scanFiles';
import type {
  NonImageNotation,
  ReconciliationResult,
} from '../../../lib/markdown';
import { formatFileSize } from '../../../lib/format/fileSize';
import { assessPublishFiles } from '../../../lib/api/pipeline/publishFiles';
import { useFocusRequest } from '../../../lib/ui/useFocusRequest';
import { TOUCH_TARGET_CLASS } from '../../ui/classes';
import { Tabs } from '../../ui/Tabs';

/** 一覧の表示。ファイルの構成か、本文のプレビュー。 */
type FileListView = 'files' | 'preview';

/** 表示の切り替えのタブの `id` の接頭辞。 */
const VIEW_TAB_ID_PREFIX = 'file-list-tab-';
/** 表示の切り替えの内容の領域の `id`。 */
const VIEW_PANEL_ID = 'file-list-tab-panel';

/** 選択済みファイル一覧プレビューコンポーネントのプロパティ定義。 */
export interface SelectedFileListProps extends PublishFormOptions {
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
  /** 本文の読み込みか解析に失敗したか。省略した場合は、偽として扱う。 */
  hasParseFailed?: boolean;
  /** 本文が空か。真の間は公開できない。省略した場合は、偽として扱う。 */
  hasEmptyContent?: boolean;
  /** 公開の準備ができたか。このコンポーネントの表示には使わない。 */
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
  /** 見出しへの参照。操作の後にフォーカスを移すために使う。 */
  headingRef?: RefObject<HTMLHeadingElement | null>;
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
  hasParseFailed = false,
  hasEmptyContent = false,
  isReadyToPublish: _isReadyToPublish,
  onOpenMissingModal,
  onClearCandidateSelection,
  onRemoveAsset,
  onSelectMarkdownFile,
  onReset,
  isPublishing = false,
  headingRef,
  ...publishOptions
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
  const hasBlockingIssues = fileAssessment.hasBlockingIssues || hasEmptyContent;
  /**
   * 利用者が直すべきファイルの問題があるかどうか。
   * 照合が古いことは、照合のやり直しで解消するため含めない (公開は `hasBlockingIssues` で止める)。
   */
  const hasFileErrors =
    hasParseFailed ||
    hasEmptyContent ||
    fileAssessment.isMarkdownSizeExceeded ||
    fileAssessment.isUploadTotalSizeExceeded ||
    fileAssessment.unsupportedReferencedAssets.length > 0 ||
    fileAssessment.oversizedReferencedAssets.length > 0;

  const [activeTab, setActiveTab] = useState<FileListView>('files');
  const assetList = Array.from(assetFiles.values());
  const panelRef = useRef<HTMLDivElement>(null);
  const requestFocus = useFocusRequest();

  /** 添付を外し、次の添付の「外す」へフォーカスを移す。次が無ければ見出しへ移す。 */
  const handleRemoveAsset = (relativePath: string) => {
    const index = assetList.findIndex(
      (asset) => asset.relativePath === relativePath,
    );
    onRemoveAsset?.(relativePath);
    requestFocus(
      () =>
        panelRef.current?.querySelectorAll<HTMLElement>('[data-remove-asset]')[
          index
        ] ?? headingRef?.current,
    );
  };

  return (
    <PublishForm
      markdownFile={markdownFile}
      reconciliation={reconciliation}
      hasBlockingIssues={hasBlockingIssues}
      hasFileErrors={hasFileErrors}
      isResolving={isResolving}
      isPublishing={isPublishing}
      {...publishOptions}
    >
      {/* 全体サマリーおよびタブ切替 */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-neutral-800 pb-4">
        <div>
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="text-base font-bold text-heading outline-none"
          >
            受け付けた内容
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
            className="flex rounded-surface border border-line bg-canvas p-0.5 text-xs"
            tabClassName={(isSelected) =>
              `rounded-control px-3 py-1 font-medium transition-colors ${TOUCH_TARGET_CLASS} ${
                isSelected
                  ? 'bg-surface-strong text-heading'
                  : 'text-fg-muted hover:text-fg'
              }`
            }
          />

          <button
            type="button"
            disabled={isPublishing}
            onClick={onReset}
            className={`inline-flex items-center gap-1.5 rounded-control border border-line-strong bg-surface px-3 py-1.5 text-xs font-medium text-fg transition-colors not-disabled:hover:bg-surface-strong disabled:cursor-not-allowed disabled:opacity-50 ${TOUCH_TARGET_CLASS}`}
          >
            <CloseSvg className="size-3.5" />
            <span>選び直す</span>
          </button>
        </div>
      </div>

      <FileListNotices
        assessment={fileAssessment}
        hasFileErrors={hasFileErrors}
        hasParseFailed={hasParseFailed}
        hasEmptyContent={hasEmptyContent}
        reconciliation={reconciliation}
        nonImageNotations={nonImageNotations}
        hostedAssetUrls={hostedAssetUrls}
        isResolving={isResolving}
        isPublishing={isPublishing}
        onOpenMissingModal={onOpenMissingModal}
      />

      {/* タブコンテンツ */}
      <div
        ref={panelRef}
        id={VIEW_PANEL_ID}
        role="tabpanel"
        aria-labelledby={`${VIEW_TAB_ID_PREFIX}${activeTab}`}
      >
        {activeTab === 'files' ? (
          <div className="space-y-6">
            <MarkdownFilesSection
              markdownFile={markdownFile}
              candidates={markdownCandidates}
              title={title}
              isPublishing={isPublishing}
              onSelectMarkdownFile={onSelectMarkdownFile}
            />
            <AssetList
              assets={assetList}
              reconciliation={reconciliation}
              previewUrlMap={previewUrlMap}
              isPublishing={isPublishing}
              onClearCandidateSelection={onClearCandidateSelection}
              onRemoveAsset={onRemoveAsset && handleRemoveAsset}
            />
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
    </PublishForm>
  );
}
