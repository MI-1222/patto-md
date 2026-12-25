// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  DocumentViewTabsWithSetting,
  REVISION_TOGGLE_ID,
} from '../../../test-utils/documentViewTabs';

const fetchCurrentUser = vi.fn();
const fetchDocumentOwnership = vi.fn();
const fetchRevisionList = vi.fn();

vi.mock('../../../lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/api/client')>()),
  fetchCurrentUser: (...args: unknown[]) => fetchCurrentUser(...args),
  fetchDocumentOwnership: (...args: unknown[]) =>
    fetchDocumentOwnership(...args),
  getApiBaseUrl: () => 'https://api.example.test',
}));
vi.mock('../../../lib/api/revisions', () => ({
  fetchRevisionList: (...args: unknown[]) => fetchRevisionList(...args),
  fetchRevision: vi.fn(),
  updateRevisionSettings: vi.fn(),
}));

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * 遅延読み込みの境界の検査。
 * このファイルでは部品を事前に読み込まないため、初回の表示は読み込み中の表示になる。
 * 同期の `act` で操作し、読み込みの完了を待たずに、その時点の表示を確かめる。
 */
describe('DocumentViewTabs の遅延読み込み', () => {
  let container: HTMLDivElement;
  let body: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    window.localStorage.clear();
    body = document.createElement('div');
    body.id = 'document-body';
    document.body.appendChild(body);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    fetchCurrentUser.mockReset().mockResolvedValue(null);
    fetchDocumentOwnership.mockReset().mockResolvedValue(false);
    fetchRevisionList.mockReset().mockResolvedValue({
      enabled: true,
      items: [],
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    body.remove();
    window.localStorage.clear();
  });

  /** タブを描画し、権限の判定が落ち着くまで待つ。 */
  const render = async () => {
    await act(async () => {
      root.render(
        <DocumentViewTabsWithSetting
          documentId="doc123456789"
          initialRevisionsEnabled
          bodyContainerId="document-body"
        />,
      );
    });
    await act(async () => {
      await Promise.resolve();
    });
  };

  it('履歴のタブを開いた直後は、読み込み中を role="status" で示し、読み込みが終わると履歴を取得することに成功。', async () => {
    await render();
    const historyTab =
      container.querySelectorAll<HTMLButtonElement>('[role="tab"]')[1];

    act(() => {
      historyTab.click();
    });

    const loading = [
      ...container.querySelectorAll('#document-history-panel [role="status"]'),
    ].find((el) => el.textContent === '履歴を読み込み中…');
    expect(loading).toBeDefined();
    expect(fetchRevisionList).not.toHaveBeenCalled();

    await vi.waitFor(async () => {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(fetchRevisionList).toHaveBeenCalledTimes(1);
    });
  });

  it('設定のモーダルを開いた直後は、読み込み中を role="status" で示し、読み込みが終わるとモーダルを表示することに成功。', async () => {
    fetchCurrentUser.mockResolvedValue({ id: 'github:owner' });
    fetchDocumentOwnership.mockResolvedValue(true);
    await render();
    const settings = container.querySelector<HTMLButtonElement>(
      `#${REVISION_TOGGLE_ID}`,
    );
    expect(settings).not.toBeNull();

    act(() => {
      settings?.click();
    });

    const loading = [...document.body.querySelectorAll('[role="status"]')].find(
      (el) => el.textContent === '履歴の設定を読み込んでいます。',
    );
    expect(loading).toBeDefined();

    await vi.waitFor(async () => {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(document.body.textContent).toContain('元に戻せません');
    });
  });
});
