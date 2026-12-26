/**
 * 文書の行の 2 段目に並べる、期限、公開範囲、タグ。
 *
 * @module
 */

import type { FC } from 'react';
import type { DocumentListItem } from '@patto-md/shared';
import {
  formatGraceNote,
  formatRemainingTime,
  isExpiringSoon,
} from '../../lib/documents/expiry';
import { describeGracePeriod } from '../../lib/documents/gracePeriod';
import { foldTags } from '../../lib/documents/tagFold';
import { ClockIcon } from '../svg/ActionIcons';
import { VISIBILITY_DISPLAY } from './visibilityDisplay';

/** `DocumentMeta` の `props`。 */
export interface DocumentMetaProps {
  /** 文書。 */
  document: DocumentListItem;
}

/**
 * 期限 (猶予期間の注記を含む)、公開範囲、タグを並べる。横並びの枠の中に置く。
 *
 * 期限の枠は、注意が要る状態 (期限切れと、残り 3 日以内) だけに付ける。公開範囲は、全体公開なら出さない。
 *
 * @param props - 文書。
 */
export const DocumentMeta: FC<DocumentMetaProps> = ({ document: doc }) => {
  const remaining = formatRemainingTime(doc.expiresAt);
  const graceNote = formatGraceNote(doc.expiresAt);
  const visibility =
    doc.visibility && doc.visibility !== 'public'
      ? VISIBILITY_DISPLAY[doc.visibility]
      : undefined;
  const { visible: visibleTags, hiddenCount: hiddenTagCount } = foldTags(
    doc.tags,
  );
  const expiryClass =
    remaining === '期限切れ'
      ? 'rounded-sm border border-danger/40 px-1.5 text-danger'
      : isExpiringSoon(doc.expiresAt)
        ? 'rounded-sm border border-warning/40 px-1.5 text-warning'
        : '';

  return (
    <>
      <span
        className={`inline-flex items-center gap-1 whitespace-nowrap ${expiryClass}`}
      >
        {expiryClass && <ClockIcon className="size-3" />}
        {remaining}
      </span>
      {graceNote && (
        <span className="text-danger" title={describeGracePeriod()}>
          {graceNote}
        </span>
      )}
      {visibility && (
        <span className="inline-flex items-center gap-1 whitespace-nowrap">
          <visibility.Icon className="size-3" />
          {visibility.label}
        </span>
      )}
      {visibleTags.map((tag) => (
        <span
          key={tag}
          className="max-w-full truncate rounded-sm border border-line-strong px-1.5"
        >
          {tag}
        </span>
      ))}
      {hiddenTagCount > 0 && (
        <span className="text-fg-subtle">ほか {hiddenTagCount} 件</span>
      )}
    </>
  );
};
