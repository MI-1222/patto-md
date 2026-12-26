import { useCallback, useMemo, useState, type FC } from 'react';
import { getApiBaseUrl } from '../../../lib/api/client';
import { organizeDocument } from '../../../lib/api/documentAdmin';
import { planBulkOrganize } from '../../../lib/publish/bulkOrganize';
import {
  KEEP_FOLDER_VALUE,
  parseTagInput,
} from '../../../lib/publish/destination';
import { collectRemovableTags } from '../../../lib/publish/tagSuggest';
import { getDocumentTokens } from '../../../lib/storage/tokens';
import { PublishDestinationFields } from '../../destination/PublishDestinationFields';
import { usePublishDestination } from '../../destination/usePublishDestination';
import { TagSuggestInput } from '../../tags/TagSuggestInput';
import { BulkRunStatus } from './BulkRunStatus';
import { DocumentActionModal } from '../../documentActions/DocumentActionModal';
import { useBulkRun } from './useBulkRun';

/** 一括の整理の対象の文書。 */
export interface BulkOrganizeTargetDocument {
  /** 文書の ID。 */
  id: string;
  /** 文書の題名。 */
  title: string;
  /** 今の所属先。所属しないときは `null`、公開されない所属で分からないときは `undefined`。 */
  folder?: { id: string; slug: string; title: string } | null;
  /** 今のタグ。分からないときは `undefined`。 */
  tags?: readonly string[];
}

/** 文書の一括の整理のモーダルの `props` 定義。 */
export interface BulkOrganizeModalProps {
  /** 整理する文書。 */
  documents: readonly BulkOrganizeTargetDocument[];
  /** ログインしているか。自分のフォルダを選択肢に出すかを決める。 */
  isSignedIn: boolean | null;
  /** 接続先 API のベース URL。省略した場合は既定の接続先を使う。 */
  apiBaseUrl?: string;
  /** モーダルを閉じる。1 件以上整理できていた場合は `hasChanges` が `true` で、呼び出し側は一覧を取り直すこと。 */
  onClose: (hasChanges: boolean) => void;
  /** すべて整理できたときに呼ぶ。成功した後は送信中の状態を保つため、呼び出し側が一覧を取り直すこと。 */
  onCompleted: () => void;
}

/**
 * 選んだ文書の所属先のフォルダと、タグを、まとめて付け替えるモーダル。
 *
 * - フォルダ: 既定は「今のまま」。選んだフォルダへ全文書を移すか、フォルダから外す。
 * - タグ: 「付けるタグ」を全文書へ加え、「外すタグ」を全文書から除く。文書ごとの今のタグは保つ。
 * - 整理は文書ごとに API を呼ぶ (同時に `DEFAULT_BULK_CONCURRENCY` 件まで)。
 *   変わらない文書は呼ばない。一部が失敗した場合は、失敗した文書だけをやり直せる。
 */
export const BulkOrganizeModal: FC<BulkOrganizeModalProps> = ({
  documents,
  isSignedIn,
  apiBaseUrl = getApiBaseUrl(),
  onClose,
  onCompleted,
}) => {
  const destination = usePublishDestination(isSignedIn, apiBaseUrl, {
    readQuery: false,
    initialFolderId: KEEP_FOLDER_VALUE,
  });
  const [removeText, setRemoveText] = useState('');
  // 外すタグは、複数の文書から外すものを並べるため、1 文書の上限は検査しない。
  const removeResult = useMemo(
    () => parseTagInput(removeText, { enforceLimit: false }),
    [removeText],
  );
  /** 外すタグの候補。選んだ文書に付いているタグを、付いている文書の多い順に並べる。通信はしない。 */
  const removableTags = useMemo(
    () => collectRemovableTags(documents),
    [documents],
  );
  const addTags = destination.tags;
  /** 付けるタグと外すタグの両方にあるタグ。矛盾するため保存させない。 */
  const conflictingTags = addTags.filter((tag) =>
    removeResult.tags.includes(tag),
  );

  const runOne = useCallback(
    async (target: BulkOrganizeTargetDocument) => {
      const plan = planBulkOrganize({
        selectedFolderId: destination.selectedFolderId,
        currentFolderId:
          target.folder === undefined ? undefined : (target.folder?.id ?? null),
        currentTags: target.tags,
        addTags,
        removeTags: removeResult.tags,
      });
      if (plan.error !== null) throw new Error(plan.error);
      if (plan.request === null) return;
      await organizeDocument(
        target.id,
        plan.request,
        getDocumentTokens(target.id)?.editToken ?? null,
        apiBaseUrl,
      );
    },
    [destination.selectedFolderId, addTags, removeResult.tags, apiBaseUrl],
  );
  const bulk = useBulkRun(documents, runOne);

  const hasChange =
    destination.selectedFolderId !== KEEP_FOLDER_VALUE ||
    addTags.length > 0 ||
    removeResult.tags.length > 0;
  const canSubmit =
    hasChange &&
    destination.isValid &&
    removeResult.error === null &&
    conflictingTags.length === 0 &&
    bulk.remaining.length > 0;

  const handleSubmit = useCallback(async () => {
    const isAllSucceeded = await bulk.run();
    // 失敗の表示と取り違えないよう、完了の通知は処理の外で呼ぶ。
    if (isAllSucceeded) onCompleted();
  }, [bulk, onCompleted]);

  const handleClose = useCallback(
    () => onClose(bulk.succeededCount > 0),
    [bulk.succeededCount, onClose],
  );

  return (
    <DocumentActionModal
      title={`${documents.length} 件の文書を整理`}
      titleId="bulk-organize-title"
      isBusy={bulk.isRunning}
      onClose={handleClose}
      onSubmit={handleSubmit}
      canSubmit={canSubmit}
      submitLabel={
        bulk.failures.length > 0
          ? `失敗した ${bulk.remaining.length} 件を再試行`
          : '保存'
      }
      busyLabel="保存しています..."
      cancelLabel={bulk.succeededCount > 0 ? '閉じる' : undefined}
      size="lg"
    >
      <PublishDestinationFields
        destination={destination}
        isSignedIn={isSignedIn}
        disabled={bulk.isRunning}
        legend="フォルダと、付けるタグ"
        noneLabel="フォルダから外す"
        tagsLabel="付けるタグ:"
        tagsHelp="選んだ文書すべてに加えます。文書ごとの今のタグは残ります。"
        leadingOptions={[{ value: KEEP_FOLDER_VALUE, label: '今のまま' }]}
        apiBaseUrl={apiBaseUrl}
      />

      <div className="space-y-1.5 rounded-surface border border-line p-3.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <label
            htmlFor="bulk-remove-tags-input"
            className="text-xs text-fg-muted"
          >
            外すタグ:
          </label>
          <TagSuggestInput
            id="bulk-remove-tags-input"
            value={removeText}
            disabled={bulk.isRunning}
            onChange={setRemoveText}
            candidates={removableTags}
            placeholder="空白かカンマで区切る (例: 保留)"
            invalid={removeResult.error !== null || conflictingTags.length > 0}
            describedBy="bulk-remove-tags-help"
            className="w-72 max-w-full"
          />
        </div>
        <p
          id="bulk-remove-tags-help"
          role={
            removeResult.error || conflictingTags.length > 0
              ? 'alert'
              : undefined
          }
          className={`text-xs ${
            removeResult.error || conflictingTags.length > 0
              ? 'text-danger'
              : 'text-fg-subtle'
          }`}
        >
          {removeResult.error ??
            (conflictingTags.length > 0
              ? `付けるタグと外すタグに、同じタグがあります: ${conflictingTags.map((tag) => `「${tag}」`).join('')}`
              : '選んだ文書すべてから外します。付いていない文書は、そのままにします。')}
        </p>
      </div>

      {!hasChange && (
        <p className="text-xs text-fg-subtle">変更はありません。</p>
      )}
      <BulkRunStatus
        progress={bulk.progress}
        failures={bulk.failures}
        succeededCount={bulk.succeededCount}
        rateLimitWait={bulk.rateLimitWait}
        onCancel={bulk.cancel}
      />
    </DocumentActionModal>
  );
};
