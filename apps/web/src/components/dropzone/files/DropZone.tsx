import { useRef, type Ref } from 'react';
import { CloudUploadSvg } from '../../svg/CloudUploadIcon';

/** ドロップゾーンプレゼンテーションコンポーネントのプロパティ定義。 */
export interface DropZoneProps {
  /** ドロップゾーンの上にドラッグしているか。 */
  isDragOver: boolean;
  /** ドラッグ侵入イベントハンドラー。 */
  onDragEnter: (e: React.DragEvent) => void;
  /** ドラッグ退出イベントハンドラー。 */
  onDragLeave: (e: React.DragEvent) => void;
  /** ドラッグオーバーイベントハンドラー。 */
  onDragOver: (e: React.DragEvent) => void;
  /** ドロップイベントハンドラー。 */
  onDrop: (e: React.DragEvent) => void;
  /** ファイル選択変更イベントハンドラー。 */
  onFileInputChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  /**
   * ファイルを選んだ後の、追加の受付欄にするか。文字と枠を控えめにする。
   * マウスで操作する端末では、ドロップしやすい高さを残す。タッチ端末では 1 行にする。
   */
  compact?: boolean;
  /** 受付欄の要素への参照。操作の後にフォーカスを移すために使う。 */
  areaRef?: Ref<HTMLDivElement>;
}

/**
 * D&Dおよびファイル選択を受け付けるドロップゾーンUIコンポーネント。
 *
 * @param props - コンポーネントプロパティ。
 * @returns ドロップゾーンUI。
 */
export function DropZone({
  isDragOver,
  onDragEnter,
  onDragLeave,
  onDragOver,
  onDrop,
  onFileInputChange,
  compact = false,
  areaRef,
}: DropZoneProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleAreaClick = () => {
    fileInputRef.current?.click();
  };

  return (
    <div
      ref={areaRef}
      onDragEnter={onDragEnter}
      onDragLeave={onDragLeave}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onClick={handleAreaClick}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleAreaClick();
        }
      }}
      className={`group relative flex cursor-pointer items-center justify-center border-dashed text-center transition-[background-color,border-color,box-shadow,scale] duration-200 ${
        compact
          ? 'min-h-11 flex-wrap gap-x-2 gap-y-1 rounded-surface border p-3 pointer-fine:min-h-36 pointer-fine:flex-col pointer-fine:flex-nowrap'
          : 'flex-col rounded-2xl border-2 p-8 sm:p-12'
      } ${
        isDragOver
          ? 'border-blue-500 bg-blue-950/20 shadow-lg shadow-blue-950/40 motion-safe:scale-101'
          : 'border-neutral-700/80 bg-neutral-900/30 hover:border-neutral-500 hover:bg-neutral-900/60'
      }`}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".md,.markdown,text/markdown,image/png,image/jpeg,image/gif,image/webp,image/svg+xml"
        onChange={onFileInputChange}
        className="hidden"
        aria-label="Markdownまたは添付ファイルを選択"
      />

      {compact ? (
        <>
          <span className="pointer-events-none text-sm font-medium text-accent underline underline-offset-2">
            ファイルを追加
          </span>
          <span className="pointer-events-none text-xs text-fg-muted">
            ここにドロップもできます
          </span>
        </>
      ) : (
        <>
          <div
            className={`pointer-events-none mb-4 flex size-14 items-center justify-center rounded-2xl border transition-colors ${
              isDragOver
                ? 'border-blue-500/50 bg-blue-600/20 text-blue-400'
                : 'border-neutral-800 bg-neutral-800/80 text-neutral-400 group-hover:border-neutral-700 group-hover:text-neutral-200'
            }`}
          >
            <CloudUploadSvg className="size-7" />
          </div>

          <div className="pointer-events-none space-y-1.5 text-balance">
            <p className="text-base font-semibold text-heading sm:text-lg">
              Markdownファイルや画像をここにドロップ
            </p>
            <p className="text-xs text-fg-muted sm:text-sm">
              または
              <span className="ml-1 font-medium text-accent underline underline-offset-2">
                ファイルを選択
              </span>
            </p>
            <p className="text-xs text-fg-muted sm:text-sm">
              フォルダは、ドロップすると中の画像も読み込みます
            </p>
          </div>

          <div className="pointer-events-none mt-6 flex flex-wrap items-center justify-center gap-2 text-xs text-fg-subtle">
            <span className="rounded-sm border border-line bg-surface px-2 py-0.5">
              .md / .markdown
            </span>
            <span className="rounded-sm border border-line bg-surface px-2 py-0.5">
              PNG / JPEG / WebP / GIF / SVG
            </span>
            <span className="rounded-sm border border-line bg-surface px-2 py-0.5">
              画像最大 25MB (その他 10MB)
            </span>
            <span className="rounded-sm border border-line bg-surface px-2 py-0.5">
              合計最大 30MB
            </span>
          </div>
        </>
      )}
    </div>
  );
}
