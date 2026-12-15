// @vitest-environment happy-dom
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  DocumentActionModal,
  type DocumentActionModalProps,
} from '../DocumentActionModal';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('文書の操作のモーダルの外枠 (`DocumentActionModal`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let opener: HTMLButtonElement;
  let onClose: Mock<() => void>;
  let onSubmit: Mock<() => void>;

  beforeEach(() => {
    onClose = vi.fn<() => void>();
    onSubmit = vi.fn<() => void>();
    opener = document.createElement('button');
    document.body.appendChild(opener);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    opener.remove();
  });

  async function renderModal(
    overrides: Partial<DocumentActionModalProps> = {},
  ) {
    opener.focus();
    await act(async () => {
      root.render(
        <DocumentActionModal
          title="見出し"
          titleId="test-title"
          isBusy={false}
          onClose={onClose}
          onSubmit={onSubmit}
          canSubmit
          submitLabel="実行する"
          busyLabel="実行しています..."
          {...overrides}
        >
          <input aria-label="入力" />
        </DocumentActionModal>,
      );
    });
  }

  const dialog = () => container.querySelector('[role="dialog"]')!;
  const button = (label: string) =>
    Array.from(container.querySelectorAll('button')).find(
      (candidate) => candidate.textContent === label,
    ) as HTMLButtonElement;
  const press = async (key: string, init: KeyboardEventInit = {}) => {
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key, ...init }));
    });
  };

  it('見出しを aria-labelledby に結び付け、開いたら最初の入力欄へフォーカスを移す。', async () => {
    await renderModal();

    expect(dialog().getAttribute('aria-labelledby')).toBe('test-title');
    expect(container.querySelector('#test-title')?.textContent).toBe('見出し');
    expect(document.activeElement).toBe(
      container.querySelector('input[aria-label="入力"]'),
    );
  });

  it('本文を aria-describedby に結び付け、確認の説明をダイアログの説明として読めるようにする。', async () => {
    await act(async () => {
      root.render(
        <DocumentActionModal
          title="見出し"
          titleId="test-title"
          isBusy={false}
          onClose={onClose}
          onSubmit={onSubmit}
          canSubmit
          submitLabel="実行する"
          busyLabel="実行しています..."
        >
          <p>この操作は取り消せません。</p>
        </DocumentActionModal>,
      );
    });

    const describedBy = dialog().getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    expect(container.querySelector(`#${describedBy}`)?.textContent).toContain(
      'この操作は取り消せません。',
    );
  });

  it('入力欄が無いときは、「キャンセル」へフォーカスを移す。', async () => {
    opener.focus();
    await act(async () => {
      root.render(
        <DocumentActionModal
          title="見出し"
          titleId="test-title"
          isBusy={false}
          onClose={onClose}
          onSubmit={onSubmit}
          canSubmit
          submitLabel="実行する"
          busyLabel="実行しています..."
        >
          <p>本文</p>
        </DocumentActionModal>,
      );
    });

    expect(document.activeElement).toBe(button('キャンセル'));
  });

  it('閉じたら、開く前のフォーカスへ戻す。', async () => {
    await renderModal();

    await act(async () => root.render(<div />));

    expect(document.activeElement).toBe(opener);
  });

  it('Escape で閉じる。日本語の変換中の Escape は閉じない。', async () => {
    await renderModal();

    await press('Escape', { isComposing: true });
    expect(onClose).not.toHaveBeenCalled();
    await press('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('背景のクリックで閉じる。モーダルの中で押し始めたドラッグでは閉じない。', async () => {
    await renderModal();
    const backdrop = dialog() as HTMLElement;
    const card = backdrop.firstElementChild as HTMLElement;

    await act(async () => {
      card.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      backdrop.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      backdrop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      backdrop.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('送信中は、Escape、背景、✕、キャンセル、確定のすべてを無効にする。', async () => {
    await renderModal({ isBusy: true });
    const backdrop = dialog() as HTMLElement;

    await press('Escape');
    await act(async () => {
      backdrop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      backdrop.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(onClose).not.toHaveBeenCalled();
    expect(button('✕').disabled).toBe(true);
    expect(button('キャンセル').disabled).toBe(true);
    expect(button('実行しています...').disabled).toBe(true);
  });

  it('確定のボタンで onSubmit を呼ぶ。canSubmit が偽なら呼ばない。', async () => {
    await renderModal();
    await act(async () => button('実行する').click());
    expect(onSubmit).toHaveBeenCalledTimes(1);

    await renderModal({ canSubmit: false });
    expect(button('実行する').disabled).toBe(true);
  });

  it('取り返しのつかない操作では、確定のボタンを赤にする。', async () => {
    await renderModal({ isDestructive: true });

    expect(button('実行する').className).toContain('bg-red-600');
  });
});
