import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useState,
  type FC,
} from 'react';
import { createPortal } from 'react-dom';
import { Tabs } from '../ui/Tabs';
import { useDocumentEditAccess } from '../../lib/session/useDocumentEditAccess';
import { DifferenceIcon } from '../svg/ActionIcons';
import { refitDisplayMathForPrint } from '../../lib/math/renderer';
import { subscribePrintEvents } from '../../lib/ui/printEvents';
import type { RevisionSetting } from './useRevisionSetting';

/**
 * 変更履歴のパネル。
 * 差分の表示 (`diff`) を含んで大きく、履歴のタブを開くまで使わないため、開いたときに読み込む。
 */
const RevisionHistoryPanel = lazy(() =>
  import('./RevisionHistoryPanel').then((module) => ({
    default: module.RevisionHistoryPanel,
  })),
);

/** 履歴の保存の設定のモーダル。所有者が開くまで使わないため、開いたときに読み込む。 */
const RevisionSettingsModal = lazy(() =>
  import('./RevisionSettingsModal').then((module) => ({
    default: module.RevisionSettingsModal,
  })),
);

/** 文書の本文と変更履歴を切り替えるタブの `props` 定義。 */
export interface DocumentViewTabsProps extends RevisionSetting {
  /** 文書の ID。 */
  documentId: string;
  /** 本文を包む要素の `id`。変更履歴のタブでは、この要素を隠す。 */
  bodyContainerId: string;
}

/** 表示中のタブ。 */
type ActiveTab = 'body' | 'history';

/** 通知を出しておく時間 (ミリ秒)。 */
const NOTICE_DISPLAY_MS = 4000;

/**
 * 文書の「本文」と「変更履歴」のタブ。
 *
 * タブは、履歴を保存している文書にだけ出す。保存の切り替えは操作の行のメニューから求め、
 * ここでは確認のモーダルと、結果の通知を出す。通知の領域は、タブが無い場合も置いておく。
 * 本文は描画済みの要素のまま (大きい文書はブラウザで描画した結果) にして、変更履歴のタブの間だけ、その要素を隠す。
 * 変更履歴のタブは、開いたときに初めて履歴を取得する。
 */
export const DocumentViewTabs: FC<DocumentViewTabsProps> = ({
  documentId,
  enabled,
  requestedEnabled,
  onRequestChange,
  onEnabledChange,
  bodyContainerId,
}) => {
  const { canEdit, editToken } = useDocumentEditAccess(documentId);
  const [selectedTab, setTab] = useState<ActiveTab>('body');
  /** 設定を変えたときに、パネルを作り直して履歴を取得し直すための通し番号。 */
  const [panelKey, setPanelKey] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);

  /** 表示中のタブ。タブが無い間は、本文にする。 */
  const tab: ActiveTab = enabled ? selectedTab : 'body';

  useEffect(() => {
    const body = document.getElementById(bodyContainerId);
    if (!body) return;
    const shouldHide = tab === 'history';
    body.hidden = shouldHide;
    // タブが出ている間は、本文の要素を本文のタブのタブパネルとして結び付ける。
    if (enabled) {
      body.setAttribute('role', 'tabpanel');
      body.setAttribute('aria-labelledby', 'document-tab-body');
    }
    // 履歴のタブから印刷しても、本文が紙面に出るようにする。`hidden` は印刷用の CSS で上書きできないため、印刷の間だけ外す。
    const showForPrint = () => {
      body.hidden = false;
      // 数式の収め直しは、本文が表示されていないと幅を測れない。表示した後に、改めて行う。
      refitDisplayMathForPrint(document);
    };
    const restoreAfterPrint = () => {
      body.hidden = shouldHide;
    };
    const unsubscribePrint = subscribePrintEvents(window, {
      onBeforePrint: showForPrint,
      onAfterPrint: restoreAfterPrint,
    });
    return () => {
      unsubscribePrint();
      body.hidden = false;
      body.removeAttribute('role');
      body.removeAttribute('aria-labelledby');
    };
  }, [tab, enabled, bodyContainerId]);

  useEffect(() => {
    if (notice === null) return;
    const timer = window.setTimeout(() => setNotice(null), NOTICE_DISPLAY_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const handleChanged = useCallback(
    (result: { enabled: boolean; deletedCount: number }) => {
      onEnabledChange(result.enabled);
      // 保存をやめるとタブが消えるため、次に保存を始めたときは本文から表示する。
      if (!result.enabled) setTab('body');
      setPanelKey((key) => key + 1);
      onRequestChange(null);
      setNotice(
        result.enabled
          ? '履歴の保存を有効にしました。'
          : `履歴の保存をやめ、${result.deletedCount} 件の履歴を削除しました。`,
      );
    },
    [onEnabledChange, onRequestChange],
  );

  const tabClass = (active: boolean) =>
    `inline-flex items-center gap-1.5 border-b-2 py-2.5 text-sm transition-colors max-sm:min-h-11 max-sm:min-w-11 pointer-coarse:min-h-11 pointer-coarse:min-w-11 focus:outline-none focus-visible:ring-1 focus-visible:ring-blue-500 ${
      active
        ? 'border-blue-400 text-blue-300'
        : 'border-transparent text-neutral-400 hover:text-neutral-200'
    }`;

  return (
    <div className="print:hidden">
      {enabled && (
        <Tabs<ActiveTab>
          label="文書の表示"
          items={[
            {
              id: 'body',
              label: '本文',
              elementId: 'document-tab-body',
              panelId: bodyContainerId,
            },
            {
              id: 'history',
              label: (
                <>
                  <DifferenceIcon className="size-4" />
                  変更履歴
                </>
              ),
              elementId: 'document-tab-history',
              panelId: tab === 'history' ? 'document-history-panel' : undefined,
            },
          ]}
          selected={tab}
          onSelect={setTab}
          className="-mb-px flex gap-5"
          tabClassName={tabClass}
        />
      )}

      <div role="status" aria-live="polite">
        {notice !== null && (
          <p className="py-2 text-xs text-emerald-400">{notice}</p>
        )}
      </div>

      {tab === 'history' && (
        <div
          id="document-history-panel"
          role="tabpanel"
          aria-labelledby="document-tab-history"
          className="border-t border-line"
        >
          {/*
           * パネルは自身の余白を持つため、画面の左右の余白まで広げる。
           * 広い画面の幅は、`global.css` の `revision-history-frame` の指定で決める。
           */}
          <div className="revision-history-frame -mx-4 sm:-mx-6">
            <Suspense
              fallback={
                <p
                  role="status"
                  className="px-6 py-10 text-center text-sm text-fg-subtle"
                >
                  履歴を読み込み中…
                </p>
              }
            >
              <RevisionHistoryPanel
                key={panelKey}
                documentId={documentId}
                canEdit={canEdit}
                onRequestEnable={() => onRequestChange(true)}
              />
            </Suspense>
          </div>
        </div>
      )}

      {requestedEnabled !== null &&
        createPortal(
          <Suspense
            fallback={
              <p role="status" className="sr-only">
                履歴の設定を読み込んでいます。
              </p>
            }
          >
            <RevisionSettingsModal
              documentId={documentId}
              nextEnabled={requestedEnabled}
              token={editToken}
              onClose={() => onRequestChange(null)}
              onChanged={handleChanged}
            />
          </Suspense>,
          document.body,
        )}
    </div>
  );
};
