import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useState,
  type FC,
  type KeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { getTabKeyTarget } from '../../lib/ui/tabKeys';
import { useDocumentEditAccess } from '../../lib/session/useDocumentEditAccess';
import {
  DifferenceIcon,
  HistoryIcon,
  HistoryOffIcon,
} from '../svg/ActionIcons';
import { refitDisplayMathForPrint } from '../../lib/math/renderer';
import { subscribePrintEvents } from '../../lib/viewer/printEvents';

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
export interface DocumentViewTabsProps {
  /** 文書の ID。 */
  documentId: string;
  /** 描画の時点での、履歴の保存の設定。 */
  initialRevisionsEnabled: boolean;
  /** 本文を包む要素の `id`。変更履歴のタブでは、この要素を隠す。 */
  bodyContainerId: string;
}

/** 表示中のタブ。 */
type ActiveTab = 'body' | 'history';

/** タブの並び。左から右の順。 */
const TAB_ORDER: readonly ActiveTab[] = ['body', 'history'];

/** 通知を出しておく時間 (ミリ秒)。 */
const NOTICE_DISPLAY_MS = 4000;

/**
 * 文書の「本文」と「変更履歴」のタブ。
 *
 * 履歴を保存している文書では、閲覧者にも「変更履歴」のタブを出す。保存していない文書は、
 * 閲覧者には何も出さず、編集の権限を持つ人にだけ、履歴を有効にする入口として出す。
 * 本文は描画済みの要素のまま (大きい文書はブラウザで描画した結果) にして、変更履歴のタブの間だけ、その要素を隠す。
 * 変更履歴のタブは、開いたときに初めて履歴を取得する。
 */
export const DocumentViewTabs: FC<DocumentViewTabsProps> = ({
  documentId,
  initialRevisionsEnabled,
  bodyContainerId,
}) => {
  const { canEdit, editToken } = useDocumentEditAccess(documentId);
  const [enabled, setEnabled] = useState(initialRevisionsEnabled);
  const [tab, setTab] = useState<ActiveTab>('body');
  /** 設定の変更のモーダル。変更後の設定を持ち、閉じているときは `null`。 */
  const [modalNextEnabled, setModalNextEnabled] = useState<boolean | null>(
    null,
  );
  /** 設定を変えたときに、パネルを作り直して履歴を取得し直すための通し番号。 */
  const [panelKey, setPanelKey] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);

  const isVisible = enabled || canEdit;

  useEffect(() => {
    const body = document.getElementById(bodyContainerId);
    if (!body) return;
    const shouldHide = tab === 'history' && isVisible;
    body.hidden = shouldHide;
    // タブが出ている間は、本文の要素を本文のタブのタブパネルとして結び付ける。
    if (isVisible) {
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
  }, [tab, isVisible, bodyContainerId]);

  useEffect(() => {
    if (notice === null) return;
    const timer = window.setTimeout(() => setNotice(null), NOTICE_DISPLAY_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const handleChanged = useCallback(
    (result: { enabled: boolean; deletedCount: number }) => {
      setEnabled(result.enabled);
      setPanelKey((key) => key + 1);
      setModalNextEnabled(null);
      setNotice(
        result.enabled
          ? '履歴の保存を有効にしました。'
          : `履歴の保存をやめ、${result.deletedCount} 件の履歴を削除しました。`,
      );
    },
    [],
  );

  if (!isVisible) {
    return null;
  }

  /** 矢印キーと Home、End で、タブの選択を移す。 */
  const handleTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = getTabKeyTarget<ActiveTab>(event.key, tab, TAB_ORDER, event);
    if (next === null) return;
    event.preventDefault();
    setTab(next);
    document.getElementById(`document-tab-${next}`)?.focus();
  };

  const tabClass = (active: boolean) =>
    `inline-flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-blue-500 ${
      active
        ? 'border-blue-400 text-blue-300'
        : 'border-transparent text-neutral-400 hover:text-neutral-200'
    }`;

  return (
    <div className="border-b border-neutral-800 bg-neutral-900/30 print:hidden">
      <div className="flex items-center justify-between gap-3 px-4 sm:px-6">
        <div
          role="tablist"
          aria-label="文書の表示"
          onKeyDown={handleTabKeyDown}
          className="flex gap-1"
        >
          <button
            type="button"
            role="tab"
            id="document-tab-body"
            aria-selected={tab === 'body'}
            aria-controls={bodyContainerId}
            tabIndex={tab === 'body' ? 0 : -1}
            onClick={() => setTab('body')}
            className={tabClass(tab === 'body')}
          >
            本文
          </button>
          <button
            type="button"
            role="tab"
            id="document-tab-history"
            aria-selected={tab === 'history'}
            aria-controls={
              tab === 'history' ? 'document-history-panel' : undefined
            }
            tabIndex={tab === 'history' ? 0 : -1}
            onClick={() => setTab('history')}
            className={tabClass(tab === 'history')}
          >
            <DifferenceIcon className="size-4" />
            変更履歴
          </button>
        </div>

        {canEdit && (
          <button
            type="button"
            onClick={() => setModalNextEnabled(!enabled)}
            className="inline-flex items-center gap-1.5 rounded-md border border-neutral-700 bg-neutral-800/80 px-2.5 py-1.5 text-xs font-medium text-neutral-200 transition-colors hover:border-neutral-600 hover:bg-neutral-700 focus:ring-1 focus:ring-blue-500 focus:outline-none"
            title={
              enabled
                ? '履歴の保存を、やめる (履歴をすべて削除する)'
                : '履歴の保存を、有効にする'
            }
          >
            {enabled ? (
              <HistoryIcon className="size-3.5 text-blue-400" />
            ) : (
              <HistoryOffIcon className="size-3.5 text-neutral-400" />
            )}
            <span>履歴の保存: {enabled ? '有効' : '無効'}</span>
          </button>
        )}
      </div>

      <div role="status" aria-live="polite" className="px-4 sm:px-6">
        {notice !== null && (
          <p className="py-2 text-xs text-emerald-400">{notice}</p>
        )}
      </div>

      {tab === 'history' && (
        <div
          id="document-history-panel"
          role="tabpanel"
          aria-labelledby="document-tab-history"
          className="border-t border-neutral-800 bg-neutral-900/40"
        >
          <Suspense
            fallback={
              <p
                role="status"
                className="px-6 py-10 text-center text-sm text-neutral-500"
              >
                履歴を読み込み中…
              </p>
            }
          >
            <RevisionHistoryPanel
              key={panelKey}
              documentId={documentId}
              canEdit={canEdit}
              onRequestEnable={() => setModalNextEnabled(true)}
            />
          </Suspense>
        </div>
      )}

      {modalNextEnabled !== null &&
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
              nextEnabled={modalNextEnabled}
              token={editToken}
              onClose={() => setModalNextEnabled(null)}
              onChanged={handleChanged}
            />
          </Suspense>,
          document.body,
        )}
    </div>
  );
};
