/**
 * `DocumentViewTabs` のテストで使う、設定の状態を持つ親の代わり。
 *
 * 実際の画面では、切り替えの項目は操作の行のメニューにある。ここではボタン 1 つで代える。
 *
 * @module
 */
import { DocumentViewTabs } from '../components/revisions/DocumentViewTabs';
import { useRevisionSetting } from '../components/revisions/useRevisionSetting';

/** 切り替えを求めるボタンの `id`。ボタンの文言は、現在の設定 (「有効」か「無効」) になる。 */
export const REVISION_TOGGLE_ID = 'revision-toggle';

/** `DocumentViewTabsWithSetting` の `props`。 */
export interface DocumentViewTabsWithSettingProps {
  /** 文書の ID。 */
  documentId: string;
  /** 描画の時点での、履歴の保存の設定。 */
  initialRevisionsEnabled: boolean;
  /** 本文を包む要素の `id`。 */
  bodyContainerId: string;
}

/** 設定の状態を持ち、切り替えを求めるボタンを添えて、タブを描画する。 */
export function DocumentViewTabsWithSetting({
  documentId,
  initialRevisionsEnabled,
  bodyContainerId,
}: DocumentViewTabsWithSettingProps) {
  const revisions = useRevisionSetting(initialRevisionsEnabled);
  return (
    <>
      <button
        type="button"
        id={REVISION_TOGGLE_ID}
        onClick={() => revisions.onRequestChange(!revisions.enabled)}
      >
        {revisions.enabled ? '有効' : '無効'}
      </button>
      <DocumentViewTabs
        {...revisions}
        documentId={documentId}
        bodyContainerId={bodyContainerId}
      />
    </>
  );
}
