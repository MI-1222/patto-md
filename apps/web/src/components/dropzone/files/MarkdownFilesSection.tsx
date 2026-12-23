import { FileDocumentSvg } from '../../svg/FileIcons';
import type { VirtualFile } from '../../../lib/publish/types';
import { formatFileSize } from '../../../lib/format/fileSize';

/** `MarkdownFilesSection` のプロパティ。 */
export interface MarkdownFilesSectionProps {
  /** 本文にする Markdown。含まれていない場合は `null`。 */
  markdownFile: VirtualFile | null;
  /** 本文の候補の Markdown (相対パスの順)。 */
  candidates: VirtualFile[];
  /** 文書の題名。 */
  title: string | null;
  /** 公開処理の実行中か。 */
  isPublishing: boolean;
  /**
   * 本文にする Markdown を選び直す。Markdown の相対パスを受け取る。
   * 省略した場合は、選び直す操作を表示しない。
   */
  onSelectMarkdownFile?: (relativePath: string) => void;
}

/**
 * 本文にする Markdown と、候補が複数ある場合の選び直しの欄を表示する。
 *
 * @param props - コンポーネントのプロパティ。
 * @returns Markdown の欄。
 */
export function MarkdownFilesSection({
  markdownFile,
  candidates,
  title,
  isPublishing,
  onSelectMarkdownFile,
}: MarkdownFilesSectionProps) {
  return (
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
      {markdownFile && candidates.length > 1 && onSelectMarkdownFile && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label htmlFor="markdown-file-select" className="text-neutral-400">
            Markdownが {candidates.length} 件あります。本文にするファイル:
          </label>
          <select
            id="markdown-file-select"
            disabled={isPublishing}
            value={markdownFile.relativePath}
            onChange={(e) => onSelectMarkdownFile(e.target.value)}
            className="max-w-full rounded-lg border border-neutral-700 bg-neutral-900 px-2.5 py-1.5 font-mono text-xs text-neutral-200 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
          >
            {candidates.map((candidate) => (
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
  );
}
