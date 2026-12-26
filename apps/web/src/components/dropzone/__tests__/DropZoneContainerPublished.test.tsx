// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { executePublishPipeline } from '../../../lib/api/pipeline/publish';
import { DropZoneContainer } from '../DropZoneContainer';

/** 検証済みのトークンを、描画の直後と、リセットの後に渡す Turnstile の代役。 */
vi.mock('../../turnstile', async () => {
  const react = await import('react');
  return {
    TurnstileWidget: ({
      ref,
      onSuccess,
    }: {
      ref?: React.Ref<{ reset: () => void }>;
      onSuccess?: (token: string) => void;
    }) => {
      react.useImperativeHandle(ref, () => ({
        reset: () => queueMicrotask(() => onSuccess?.('next-token')),
      }));
      react.useEffect(() => {
        onSuccess?.('token');
      }, []);
      return null;
    },
  };
});

vi.mock('../../../lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/api/client')>()),
  fetchCurrentUser: vi.fn(async () => null),
  fetchSiteConfig: vi.fn(async () => ({
    allowAnonymousUpload: true,
    editProtectedFolders: null,
  })),
  fetchFolder: vi.fn(),
}));

vi.mock('../../../lib/api/folderAdmin', () => ({
  fetchOwnedFolders: vi.fn(async () => []),
}));

// 通信だけを差し替え、公開の状態の遷移は実物を使う。
vi.mock('../../../lib/api/pipeline/publish', () => ({
  executePublishPipeline: vi.fn(async () => ({
    id: 'published123',
    url: '#published',
    editToken: 'pt_edt_token',
    modifyToken: 'pt_mod_token',
  })),
}));

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('DropZoneContainer 公開の前後のページの移動', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.mocked(executePublishPipeline).mockClear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    window.localStorage.clear();
    window.history.replaceState({}, '', '/');
  });

  /** 公開のボタンを返す。表示していなければ `undefined`。 */
  const findPublishButton = () =>
    Array.from(container.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('公開する'),
    );

  /** Markdown を 1 つ選び、公開のボタンが押せるまで待つ。 */
  async function selectMarkdown() {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    const input = container.querySelector<HTMLInputElement>(
      'input[aria-label="Markdownまたは添付ファイルを選択"]',
    );
    Object.defineProperty(input!, 'files', {
      configurable: true,
      value: [
        new File(['# 題名\n'], 'doc.md', {
          type: 'text/markdown',
        }),
      ],
    });
    await act(async () => {
      input!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await vi.waitFor(() => {
      expect(findPublishButton()?.disabled).toBe(false);
    });
  }

  /** 公開のボタンを押し、成功の表示が出るまで待つ。 */
  async function publishDocument() {
    await act(async () => {
      findPublishButton()!.click();
    });
    await vi.waitFor(() => {
      expect(executePublishPipeline).toHaveBeenCalledTimes(1);
    });
  }

  /** `pageshow` を送る。`persisted` は、戻る操作で保存されたページが復元されたことを表す。 */
  async function showPage(persisted: boolean) {
    const event = new Event('pageshow');
    Object.defineProperty(event, 'persisted', { value: persisted });
    await act(async () => {
      window.dispatchEvent(event);
    });
  }

  /** 離脱の確認を出すか。`beforeunload` を送り、取り消されたかで確かめる。 */
  function isLeaveBlocked() {
    const leave = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(leave);
    return leave.defaultPrevented;
  }

  it('ファイルを選んだ後は、公開の前と失敗の後に離脱の確認を出し、選び直すと出さない。', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    expect(isLeaveBlocked()).toBe(false);

    await selectMarkdown();
    expect(isLeaveBlocked()).toBe(true);

    vi.mocked(executePublishPipeline).mockRejectedValueOnce(
      new Error('送信に失敗'),
    );
    await publishDocument();
    await vi.waitFor(() => {
      expect(container.textContent).toContain('送信に失敗');
    });
    expect(isLeaveBlocked()).toBe(true);

    await act(async () => {
      Array.from(container.querySelectorAll('button'))
        .find((button) => button.textContent?.includes('選び直す'))!
        .click();
    });
    expect(isLeaveBlocked()).toBe(false);
    vi.mocked(console.error).mockRestore();
  });

  it('遷移が終わるまで、公開の操作を受け付けず、成功を表示する。', async () => {
    await selectMarkdown();
    await publishDocument();

    const enabledButtons = Array.from(
      container.querySelectorAll('button'),
    ).filter((button) => !button.disabled);
    expect(enabledButtons.map((button) => button.textContent)).not.toContain(
      '公開する',
    );
    expect(container.textContent).toContain('文書の公開に成功。');

    // 成功の後の遷移では、離脱の確認を出さない。
    const leave = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(leave);
    expect(leave.defaultPrevented).toBe(false);
  });

  it('公開の後に「戻る」でページが復元されたら、最初の画面に戻す。', async () => {
    await selectMarkdown();
    // 公開の前の復元では、選んだファイルを保つ。
    await showPage(true);
    expect(container.textContent).toContain('doc.md');

    await publishDocument();
    await showPage(true);

    expect(container.textContent).not.toContain('doc.md');
    expect(container.textContent).toContain(
      'Markdownファイルや画像をここにドロップ',
    );
  });
});
