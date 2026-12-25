/**
 * 閲覧画面の操作の行、タブ、題名を固定するバー。
 *
 * 操作の行とタブで履歴の保存の設定を共有するため、1 つの island にまとめる。
 *
 * @module
 */
import type { DocumentResponse } from '@patto-md/shared';
import { DocumentViewTabs } from '../revisions/DocumentViewTabs';
import { useRevisionSetting } from '../revisions/useRevisionSetting';
import { useDocumentEditAccess } from '../../lib/session/useDocumentEditAccess';
import {
  DocumentActionBar,
  type DocumentActionBarProps,
} from './DocumentActionBar';
import { PinnedTitleBar } from './PinnedTitleBar';
import { SkipBodyLink } from './SkipBodyLink';
import { DOCUMENT_BODY_CONTAINER_ID } from '../../lib/viewer/viewerLayout';

/** `DocumentControls` の `props`。 */
export interface DocumentControlsProps extends Omit<
  DocumentActionBarProps,
  'revisionsEnabled' | 'onRequestRevisions'
> {
  /** 描画の時点での、履歴の保存の設定。 */
  initialRevisionsEnabled: boolean;
}

/**
 * 文書の応答から、操作の行とタブに渡す `props` を作る。
 *
 * 閲覧ページは island の `props` として HTML に書き出すため、添付は zip の作成に使う項目だけを渡す。
 *
 * @param doc - 文書の応答。
 * @returns `DocumentControls` の `props`。
 */
export function toDocumentControlsProps(
  doc: DocumentResponse,
): DocumentControlsProps {
  return {
    documentId: doc.id,
    title: doc.title,
    rawMarkdown: doc.content,
    attachments: doc.attachments.map(({ fileName, r2Key, mimeType }) => ({
      fileName,
      r2Key,
      mimeType,
    })),
    expiresAt: doc.expiresAt,
    createdAt: doc.createdAt,
    visibility: doc.visibility,
    ownerUserId: doc.ownerUserId,
    ownerProvider: doc.ownerProvider,
    folder: doc.folder,
    tags: doc.tags,
    initialRevisionsEnabled: doc.revisionsEnabled ?? false,
  };
}

/** 閲覧画面の操作の行とタブ。 */
export function DocumentControls({
  initialRevisionsEnabled,
  ...actionBarProps
}: DocumentControlsProps) {
  const revisions = useRevisionSetting(initialRevisionsEnabled);
  // 切り替えには `edit` の権限が要る。`modify` トークンも持つ所有者を含めるため、操作の行の判定とは別に確かめる。
  const { canEdit } = useDocumentEditAccess(actionBarProps.documentId);
  return (
    <>
      <DocumentActionBar
        {...actionBarProps}
        revisionsEnabled={revisions.enabled}
        onRequestRevisions={canEdit ? revisions.onRequestChange : undefined}
      />
      <SkipBodyLink />
      <DocumentViewTabs
        {...revisions}
        documentId={actionBarProps.documentId}
        bodyContainerId={DOCUMENT_BODY_CONTAINER_ID}
      />
      <PinnedTitleBar title={actionBarProps.title} />
    </>
  );
}
