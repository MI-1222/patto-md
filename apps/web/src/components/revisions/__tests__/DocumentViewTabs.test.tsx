// @vitest-environment happy-dom
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { saveDocumentTokens } from '../../../lib/storage';
import { DocumentViewTabs } from '../DocumentViewTabs';

const fetchCurrentUser = vi.fn();
const fetchDocumentOwnership = vi.fn();
const fetchRevisionList = vi.fn();
const updateRevisionSettings = vi.fn();

vi.mock('../../../lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/api/client')>()),
  fetchCurrentUser: (...args: unknown[]) => fetchCurrentUser(...args),
  fetchDocumentOwnership: (...args: unknown[]) =>
    fetchDocumentOwnership(...args),
  getApiBaseUrl: () => 'https://api.example.test',
}));
/** 数式の収め直しが呼ばれた時点での、本文の `hidden` の値。 */
const bodyHiddenAtRefit: boolean[] = [];
vi.mock('../../../lib/math/renderer', () => ({
  refitDisplayMathForPrint: (doc: Document) => {
    bodyHiddenAtRefit.push(doc.getElementById('document-body')?.hidden ?? true);
  },
}));
vi.mock('../../../lib/api/revisions', () => ({
  fetchRevisionList: (...args: unknown[]) => fetchRevisionList(...args),
  fetchRevision: vi.fn(),
  updateRevisionSettings: (...args: unknown[]) =>
    updateRevisionSettings(...args),
}));

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const DOCUMENT_ID = 'doc123456789';

describe('DocumentViewTabs 本文と変更履歴のタブ', () => {
  let container: HTMLDivElement;
  let body: HTMLDivElement;
  let root: Root;

  beforeAll(async () => {
    // 遅延読み込みの部品を先に読み込み、テストの実行順や単独実行に結果が左右されないようにする。
    await Promise.all([
      import('../RevisionHistoryPanel'),
      import('../RevisionSettingsModal'),
    ]);
  });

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
    updateRevisionSettings.mockReset();
    bodyHiddenAtRefit.length = 0;
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    body.remove();
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  /** タブを描画し、権限の判定が落ち着くまで待つ。 */
  const render = async (initialRevisionsEnabled: boolean) => {
    await act(async () => {
      root.render(
        <DocumentViewTabs
          documentId={DOCUMENT_ID}
          initialRevisionsEnabled={initialRevisionsEnabled}
          bodyContainerId="document-body"
        />,
      );
    });
    await act(async () => {
      await Promise.resolve();
    });
  };

  /** 遅延読み込みの部品 (履歴のパネル、設定のモーダル) が描画されるまで待つ。 */
  const waitForLazyRender = async (isRendered: () => boolean) => {
    await vi.waitFor(async () => {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(isRendered()).toBe(true);
    });
  };

  /** ログイン中の所有者として、判定させる。 */
  const loginAsOwner = () => {
    fetchCurrentUser.mockResolvedValue({ id: 'github:owner' });
    fetchDocumentOwnership.mockResolvedValue(true);
  };

  it('履歴を保存していない文書は、閲覧者には何も描画しないことに成功。', async () => {
    await render(false);

    expect(container.innerHTML).toBe('');
    expect(fetchRevisionList).not.toHaveBeenCalled();
  });

  it('履歴を保存している文書は、閲覧者にも変更履歴のタブを出し、開くまで履歴を取得しないことに成功。', async () => {
    await render(true);

    expect(container.textContent).toContain('変更履歴');
    expect(container.textContent).not.toContain('履歴の保存:');
    expect(fetchRevisionList).not.toHaveBeenCalled();
  });

  it('変更履歴のタブでは本文を隠し、本文のタブへ戻すと表示することに成功。', async () => {
    await render(true);
    const tabs = container.querySelectorAll<HTMLButtonElement>('[role="tab"]');

    await act(async () => {
      tabs[1].click();
    });
    await waitForLazyRender(() => fetchRevisionList.mock.calls.length > 0);
    expect(body.hidden).toBe(true);
    expect(fetchRevisionList).toHaveBeenCalledTimes(1);
    expect(tabs[1].getAttribute('aria-selected')).toBe('true');

    await act(async () => {
      tabs[0].click();
    });
    expect(body.hidden).toBe(false);
  });

  it('変更履歴のタブで印刷すると、印刷の間だけ本文を表示し、印刷の後に隠し直すことに成功。', async () => {
    await render(true);
    const tabs = container.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    await act(async () => {
      tabs[1].click();
    });
    expect(body.hidden).toBe(true);

    window.dispatchEvent(new Event('beforeprint'));
    expect(body.hidden).toBe(false);

    window.dispatchEvent(new Event('afterprint'));
    expect(body.hidden).toBe(true);
  });

  it('変更履歴のタブで印刷すると、本文を表示した後に、数式を紙面の幅へ収め直す。', async () => {
    await render(true);
    const tabs = container.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    await act(async () => {
      tabs[1].click();
    });

    window.dispatchEvent(new Event('beforeprint'));

    // 本文が隠れたままだと、数式の幅を測れず、収め直せない。
    expect(bodyHiddenAtRefit).toEqual([false]);
  });

  it('印刷のメディアクエリの変化だけでも、本文を表示して数式を収め直し、印刷の後に隠し直すことに成功。', async () => {
    const changeListeners = new Set<(event: { matches: boolean }) => void>();
    const matchMediaSpy = vi.spyOn(window, 'matchMedia').mockImplementation(
      () =>
        ({
          matches: false,
          addEventListener: (
            _type: string,
            listener: (event: { matches: boolean }) => void,
          ) => changeListeners.add(listener),
          removeEventListener: (
            _type: string,
            listener: (event: { matches: boolean }) => void,
          ) => changeListeners.delete(listener),
        }) as unknown as MediaQueryList,
    );
    await render(true);
    const tabs = container.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    await act(async () => {
      tabs[1].click();
    });
    expect(body.hidden).toBe(true);

    changeListeners.forEach((listener) => listener({ matches: true }));
    expect(body.hidden).toBe(false);
    expect(bodyHiddenAtRefit).toEqual([false]);

    changeListeners.forEach((listener) => listener({ matches: false }));
    expect(body.hidden).toBe(true);
    expect(matchMediaSpy).toHaveBeenCalledWith('print');
    matchMediaSpy.mockRestore();
  });

  it('本文のタブでの印刷の前後で、本文は表示されたままである。', async () => {
    await render(true);

    window.dispatchEvent(new Event('beforeprint'));
    expect(body.hidden).toBe(false);
    window.dispatchEvent(new Event('afterprint'));

    expect(body.hidden).toBe(false);
  });

  it('アンマウントした後は、印刷の前後のイベントで本文の表示を変えない。', async () => {
    await render(true);
    const tabs = container.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    await act(async () => {
      tabs[1].click();
    });
    await act(async () => {
      root.unmount();
    });
    expect(body.hidden).toBe(false);

    window.dispatchEvent(new Event('afterprint'));

    expect(body.hidden).toBe(false);
    root = createRoot(container);
  });

  it('編集の権限を持つ所有者には、履歴を保存していない文書でも、設定のボタンとタブを出すことに成功。', async () => {
    loginAsOwner();

    await render(false);

    expect(container.textContent).toContain('履歴の保存: 無効');
    expect(container.textContent).toContain('変更履歴');
  });

  it('所有者が履歴の保存を有効にすると、設定を送り、表示が有効に変わることに成功。', async () => {
    loginAsOwner();
    updateRevisionSettings.mockResolvedValue({
      enabled: true,
      deletedCount: 0,
    });
    await render(false);
    const settings = [...container.querySelectorAll('button')].find((el) =>
      el.textContent?.includes('履歴の保存: 無効'),
    );

    await act(async () => {
      settings?.click();
    });
    await waitForLazyRender(() =>
      [...document.body.querySelectorAll('button')].some(
        (el) => el.textContent === '有効にする',
      ),
    );
    const submit = [...document.body.querySelectorAll('button')].find(
      (el) => el.textContent === '有効にする',
    );
    expect(submit).toBeDefined();
    await act(async () => {
      submit?.click();
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(updateRevisionSettings).toHaveBeenCalledWith(
      DOCUMENT_ID,
      true,
      null,
      'https://api.example.test',
    );
    expect(container.textContent).toContain('履歴の保存: 有効');
    expect(container.textContent).toContain('履歴の保存を有効にしました。');
  });

  it('所有者が履歴の保存をやめると、削除した件数を知らせることに成功。', async () => {
    loginAsOwner();
    updateRevisionSettings.mockResolvedValue({
      enabled: false,
      deletedCount: 4,
    });
    await render(true);
    const settings = [...container.querySelectorAll('button')].find((el) =>
      el.textContent?.includes('履歴の保存: 有効'),
    );

    await act(async () => {
      settings?.click();
    });
    expect(document.body.textContent).toContain('元に戻せません');
    const submit = [...document.body.querySelectorAll('button')].find(
      (el) => el.textContent === '履歴を削除して無効にする',
    );
    await act(async () => {
      submit?.click();
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(container.textContent).toContain(
      '履歴の保存をやめ、4 件の履歴を削除しました。',
    );
    expect(container.textContent).toContain('履歴の保存: 無効');
  });

  it('編集トークンを持つ場合は、トークンを付けて設定を送ることに成功。', async () => {
    const editToken = `pt_edt_${'A'.repeat(43)}`;
    saveDocumentTokens(DOCUMENT_ID, { editToken });
    updateRevisionSettings.mockResolvedValue({
      enabled: true,
      deletedCount: 0,
    });
    await render(false);

    const settings = [...container.querySelectorAll('button')].find((el) =>
      el.textContent?.includes('履歴の保存: 無効'),
    );
    await act(async () => {
      settings?.click();
    });
    const submit = [...document.body.querySelectorAll('button')].find(
      (el) => el.textContent === '有効にする',
    );
    await act(async () => {
      submit?.click();
    });

    expect(updateRevisionSettings.mock.calls[0][2]).toBe(editToken);
    expect(fetchCurrentUser).not.toHaveBeenCalled();
  });

  it('ログインの確認が失敗した場合は、権限を与えず、無効な文書には何も描画しないことに成功。', async () => {
    fetchCurrentUser.mockRejectedValue(new Error('network'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    await render(false);

    expect(container.innerHTML).toBe('');
  });

  it('未ログインの閲覧者には、有効な文書でも設定のボタンを出さないことに成功。', async () => {
    await render(true);

    expect(container.textContent).toContain('変更履歴');
    expect(container.textContent).not.toContain('履歴の保存:');
    expect(fetchDocumentOwnership).not.toHaveBeenCalled();
  });

  it('アンマウントすると、隠していた本文を表示に戻すことに成功。', async () => {
    await render(true);
    const tabs = container.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    await act(async () => {
      tabs[1].click();
    });
    expect(body.hidden).toBe(true);

    await act(async () => {
      root.unmount();
    });

    expect(body.hidden).toBe(false);
    root = createRoot(container);
  });

  it('タブが出ている間は、本文の要素を本文のタブのタブパネルとして結び付け、出さないときは付けないことに成功。', async () => {
    await render(false);
    expect(body.hasAttribute('role')).toBe(false);
    expect(body.hasAttribute('aria-labelledby')).toBe(false);

    // `initialRevisionsEnabled` は初期値のため、描画し直して切り替える。
    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    await render(true);
    expect(body.getAttribute('role')).toBe('tabpanel');
    expect(body.getAttribute('aria-labelledby')).toBe('document-tab-body');
    expect(container.querySelector('#document-tab-body')).not.toBeNull();

    await act(async () => {
      root.unmount();
    });
    expect(body.hasAttribute('role')).toBe(false);
    expect(body.hasAttribute('aria-labelledby')).toBe(false);
    root = createRoot(container);
  });

  it('履歴を保存していない文書でも、権限の判定の後にタブが出たら、本文の要素にタブパネルの属性を付けることに成功。', async () => {
    loginAsOwner();
    await render(false);
    for (let i = 0; i < 3; i++) {
      await act(async () => {
        await Promise.resolve();
      });
    }

    expect(container.querySelector('[role="tab"]')).not.toBeNull();
    expect(body.getAttribute('role')).toBe('tabpanel');
    expect(body.getAttribute('aria-labelledby')).toBe('document-tab-body');
  });

  it('変更履歴のタブを選んでいる間も、本文のタブは本文の要素を指し、その要素のタブパネルの属性は残ることに成功。', async () => {
    await render(true);
    const tabs = container.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    await act(async () => {
      tabs[1].click();
    });

    expect(tabs[0].getAttribute('aria-controls')).toBe('document-body');
    expect(body.hidden).toBe(true);
    expect(body.getAttribute('role')).toBe('tabpanel');
    expect(body.getAttribute('aria-labelledby')).toBe('document-tab-body');
  });

  it('Alt を押した矢印キーでは、タブを切り替えず、既定の動作を止めないことに成功。', async () => {
    await render(true);
    const tabs = container.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    const event = new KeyboardEvent('keydown', {
      key: 'ArrowRight',
      altKey: true,
      bubbles: true,
      cancelable: true,
    });

    await act(async () => {
      tabs[0].dispatchEvent(event);
    });

    expect(event.defaultPrevented).toBe(false);
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
  });

  it('矢印キーでタブを切り替え、選択中のタブだけを Tab キーの対象にすることに成功。', async () => {
    await render(true);
    const tabs = () =>
      container.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    expect([...tabs()].map((tab) => tab.tabIndex)).toEqual([0, -1]);

    await act(async () => {
      tabs()[0].dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
      );
    });

    expect(tabs()[1].getAttribute('aria-selected')).toBe('true');
    expect([...tabs()].map((tab) => tab.tabIndex)).toEqual([-1, 0]);
    expect(document.activeElement).toBe(tabs()[1]);
    expect(tabs()[1].getAttribute('aria-controls')).toBe(
      'document-history-panel',
    );
    expect(container.querySelector('#document-history-panel')).not.toBeNull();
  });

  it('設定を変えた後は、履歴のパネルを作り直して一覧を取得し直すことに成功。', async () => {
    loginAsOwner();
    updateRevisionSettings.mockResolvedValue({
      enabled: false,
      deletedCount: 2,
    });
    await render(true);
    const tabs = container.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    await act(async () => {
      tabs[1].click();
    });
    expect(fetchRevisionList).toHaveBeenCalledTimes(1);

    const settings = [...container.querySelectorAll('button')].find((el) =>
      el.textContent?.includes('履歴の保存: 有効'),
    );
    await act(async () => {
      settings?.click();
    });
    const submit = [...document.body.querySelectorAll('button')].find(
      (el) => el.textContent === '履歴を削除して無効にする',
    );
    await act(async () => {
      submit?.click();
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(fetchRevisionList).toHaveBeenCalledTimes(2);
  });

  it('通知は、一定の時間が過ぎると消えることに成功。', async () => {
    vi.useFakeTimers();
    try {
      loginAsOwner();
      updateRevisionSettings.mockResolvedValue({
        enabled: true,
        deletedCount: 0,
      });
      await render(false);
      const settings = [...container.querySelectorAll('button')].find((el) =>
        el.textContent?.includes('履歴の保存: 無効'),
      );
      await act(async () => {
        settings?.click();
      });
      const submit = [...document.body.querySelectorAll('button')].find(
        (el) => el.textContent === '有効にする',
      );
      await act(async () => {
        submit?.click();
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(container.textContent).toContain('履歴の保存を有効にしました。');

      await act(async () => {
        vi.advanceTimersByTime(5000);
      });

      expect(container.textContent).not.toContain(
        '履歴の保存を有効にしました。',
      );
    } finally {
      vi.useRealTimers();
    }
  });
});
