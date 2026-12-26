// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ReportModal } from '../ReportModal';
import { renderMarkdown } from '../../../lib/markdown';
import { reportDocument } from '../../../lib/api/client';
import type { TurnstileTokenWidgetProps } from '../../turnstile/useTurnstileToken';

// 通報の送信を成功させるため、Turnstile の検証済みトークンと API の応答を差し替える。
const turnstile = vi.hoisted(() => ({
  autoSolve: true,
  props: null as null | Omit<TurnstileTokenWidgetProps, 'ref'>,
}));
vi.mock('../../turnstile/TurnstileWidget', () => ({
  TurnstileWidget: (props: TurnstileTokenWidgetProps) => {
    const { onSuccess } = props;
    turnstile.props = props;
    React.useEffect(() => {
      if (turnstile.autoSolve) onSuccess('test-token');
    }, [onSuccess]);
    return null;
  },
}));
vi.mock('../../../lib/api/client', () => ({
  reportDocument: vi.fn(async () => ({ message: '通報を受け付けました。' })),
}));

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** テスト用のドキュメントID。 */
const DOCUMENT_ID = 'AbCdEf123456';

/** 通報モーダルを開くボタンの表示文言。 */
const OPEN_BUTTON_TEXT = '規約違反を通報';

describe('ReportModal 通報モーダル', () => {
  let article: HTMLElement;
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    turnstile.autoSolve = true;
    window.localStorage.clear();
    article = document.createElement('article');
    document.body.appendChild(article);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    article.remove();
    window.localStorage.clear();
    vi.useRealTimers();
  });

  it('本文に通報モーダルの旧い ID と同じ見出しがあっても、aria-labelledby と label はモーダル内の要素を指す。', async () => {
    const { html } = await renderMarkdown(
      '# report-modal-title\n\n## report-details',
    );
    article.innerHTML = html;
    expect(
      Array.from(article.querySelectorAll('h1, h2'), (heading) => heading.id),
    ).toEqual(['report-modal-title', 'report-details']);

    await act(async () => {
      root.render(<ReportModal documentId={DOCUMENT_ID} />);
    });
    const openButton = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.includes('規約違反を通報'),
    );
    await act(async () => {
      openButton?.click();
    });

    const dialog = container.querySelector('dialog');
    expect(dialog).not.toBeNull();

    const labelledById = dialog?.getAttribute('aria-labelledby') ?? '';
    const titleElement = document.getElementById(labelledById);
    expect(titleElement?.textContent).toBe('文書の通報');
    expect(dialog?.contains(titleElement)).toBe(true);

    const detailsLabel = Array.from(
      dialog?.querySelectorAll('label') ?? [],
    ).find((label) => label.htmlFor !== '');
    const detailsInput = document.getElementById(detailsLabel?.htmlFor ?? '');
    expect(detailsInput?.tagName).toBe('TEXTAREA');
    expect(dialog?.contains(detailsInput)).toBe(true);
  });

  it('開いたとき、外側の要素が不透明度のフェードで現れる。', async () => {
    await act(async () => {
      root.render(<ReportModal documentId={DOCUMENT_ID} />);
    });
    const openButton = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.includes('規約違反を通報'),
    );
    await act(async () => {
      openButton?.click();
    });

    const overlay = container.querySelector('dialog');
    expect(overlay).not.toBeNull();
    expect(overlay?.classList.contains('animate-fade-in')).toBe(true);
  });

  /** 通報モーダルを描画して開く。 */
  const openModal = async () => {
    await act(async () => {
      root.render(<ReportModal documentId={DOCUMENT_ID} />);
    });
    const openButton = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.includes(OPEN_BUTTON_TEXT),
    );
    await act(async () => {
      openButton?.click();
    });
    return openButton;
  };

  describe('モーダルの役割とフォーカス', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('dialog 要素を showModal で開き、閉じた状態で表示させないクラスを使う。', async () => {
      const showModalSpy = vi.spyOn(HTMLDialogElement.prototype, 'showModal');

      await openModal();

      const modal = container.querySelector('dialog');
      expect(modal).toBeInstanceOf(HTMLDialogElement);
      expect(showModalSpy).toHaveBeenCalledTimes(1);
      expect(modal?.open).toBe(true);
      expect(modal?.classList.contains('open:flex')).toBe(true);
      expect(modal?.classList.contains('flex')).toBe(false);
      expect(modal?.classList.contains('backdrop:bg-transparent')).toBe(true);
    });

    it('キャンセルで閉じると、モーダルを描画から外し、開いたボタンへフォーカスを戻す。', async () => {
      const openButton = await openModal();
      const cancelButton = Array.from(
        container.querySelectorAll('dialog button'),
      ).find((button) => button.textContent === 'キャンセル');

      await act(async () => {
        (cancelButton as HTMLButtonElement).click();
      });

      expect(container.querySelector('dialog')).toBeNull();
      expect(document.activeElement).toBe(openButton);
    });

    it('送信中は、ブラウザの操作でモーダルが閉じられても、開いたままに戻す。', async () => {
      vi.mocked(reportDocument).mockReturnValueOnce(new Promise(() => {}));
      await openModal();
      const form = container.querySelector('dialog form') as HTMLFormElement;
      await act(async () => {
        form.dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        );
      });

      const modal = container.querySelector('dialog') as HTMLDialogElement;
      await act(async () => {
        modal.close();
      });

      expect(container.querySelector('dialog')).not.toBeNull();
      expect(container.querySelector('dialog')?.open).toBe(true);
    });

    it('背景のクリックで閉じ、カード内のクリックでは閉じない。', async () => {
      await openModal();
      const modal = container.querySelector('dialog') as HTMLDialogElement;

      await act(async () => {
        modal.querySelector('h2')?.click();
      });
      expect(container.querySelector('dialog')).not.toBeNull();

      await act(async () => {
        modal.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        modal.click();
      });
      expect(container.querySelector('dialog')).toBeNull();
    });

    it('カード内で押下を始めた操作が背景の上で終わっても、閉じない。', async () => {
      await openModal();
      const modal = container.querySelector('dialog') as HTMLDialogElement;
      const textarea = modal.querySelector('textarea') as HTMLTextAreaElement;

      await act(async () => {
        textarea.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        modal.click();
      });

      expect(container.querySelector('dialog')).not.toBeNull();
    });

    it('通報の送信後にモーダルが閉じたとき、受付済みの表示へフォーカスを移す。', async () => {
      await openModal();
      const form = container.querySelector('dialog form') as HTMLFormElement;

      await act(async () => {
        form.dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        );
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });

      expect(container.querySelector('dialog')).toBeNull();
      const status = Array.from(container.querySelectorAll('span')).find(
        (span) => span.textContent?.includes('通報を受け付けました'),
      );
      expect(status).toBeDefined();
      expect(document.activeElement).toBe(status);
    });

    it('通報の完了後、1.5 秒で自動的に閉じる。', async () => {
      await openModal();
      const form = container.querySelector('dialog form') as HTMLFormElement;
      await act(async () => {
        form.dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        );
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1499);
      });
      expect(container.querySelector('dialog')).not.toBeNull();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(container.querySelector('dialog')).toBeNull();
    });

    it('送信の完了を待つ間に表示が消えても、タイマーを残さない。', async () => {
      let finish!: () => void;
      vi.mocked(reportDocument).mockReturnValueOnce(
        new Promise((resolve) => {
          finish = () =>
            resolve({ success: true, message: '通報を受け付けました。' });
        }),
      );
      await openModal();
      const form = container.querySelector('dialog form') as HTMLFormElement;
      await act(async () => {
        form.dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        );
      });
      await act(async () => {
        root.unmount();
      });
      vi.clearAllTimers();

      await act(async () => {
        finish();
      });

      expect(vi.getTimerCount()).toBe(0);
      // `afterEach` の 2 回目のアンマウントに備え、空の root を作り直す。
      root = createRoot(container);
    });

    it('理由の選択肢を fieldset と legend でまとめ、各選択肢を label に結び付ける。', async () => {
      await openModal();

      const fieldset = container.querySelector('dialog fieldset');
      expect(fieldset).not.toBeNull();
      expect(fieldset?.querySelector('legend')?.textContent).toContain(
        '通報の理由',
      );
      const radios = Array.from(
        fieldset?.querySelectorAll('input[type="radio"]') ?? [],
      );
      expect(radios.length).toBeGreaterThan(1);
      for (const radio of radios) {
        expect(radio.closest('label')).not.toBeNull();
      }
      // どの入力にも結び付かない孤立した label を残さない。
      const orphanLabels = Array.from(
        container.querySelectorAll<HTMLLabelElement>('dialog label'),
      ).filter(
        (label) =>
          label.htmlFor === '' && label.querySelector('input') === null,
      );
      expect(orphanLabels).toHaveLength(0);
    });

    it('送信に失敗した旨のエラーを role="alert" で知らせる。', async () => {
      vi.mocked(reportDocument).mockRejectedValueOnce(
        new Error('通報の送信に失敗しました。'),
      );
      await openModal();
      const form = container.querySelector('dialog form') as HTMLFormElement;
      expect(container.querySelector('dialog [role="alert"]')).toBeNull();

      await act(async () => {
        form.dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        );
      });

      const alert = container.querySelector('dialog [role="alert"]');
      expect(alert?.textContent).toBe('通報の送信に失敗しました。');
      expect(document.activeElement).toBe(alert);
    });

    it('送信に成功したら、受け付けた旨の文へフォーカスを移す。', async () => {
      await openModal();
      const form = container.querySelector('dialog form') as HTMLFormElement;

      await act(async () => {
        form.dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        );
      });

      expect(document.activeElement?.textContent).toContain(
        '通報を受け付けました。',
      );
      expect(
        container.querySelector('dialog')?.contains(document.activeElement),
      ).toBe(true);
    });
  });

  describe('ボット検証の案内', () => {
    const status = () =>
      container.querySelector('dialog [role="status"]')?.textContent;
    const submitButton = () =>
      container.querySelector<HTMLButtonElement>('dialog [type="submit"]');

    beforeEach(() => {
      turnstile.autoSolve = false;
    });

    it('検証中と操作待ちの理由を示し、検証が済むと消して送信できるようにする。', async () => {
      await openModal();
      expect(status()).toBe('ボット検証を行っています...');
      expect(submitButton()?.disabled).toBe(true);

      await act(async () => turnstile.props?.onInteractiveChange(true));
      expect(status()).toBe('上の欄で、ボット検証を完了してください。');

      await act(async () => turnstile.props?.onSuccess('test-token'));
      expect(status()).toBe('');
      expect(submitButton()?.disabled).toBe(false);
    });

    it('検証の失敗は、欄が理由を出すため重ねず、開き直すと検証中に戻す。', async () => {
      const openButton = await openModal();
      await act(async () => turnstile.props?.onError());
      expect(status()).toBe('');
      expect(submitButton()?.disabled).toBe(true);

      await act(async () => container.querySelector('dialog')?.close());
      await act(async () => openButton?.click());
      expect(status()).toBe('ボット検証を行っています...');
    });

    it('送信に失敗したら、使い切ったトークンを捨てて検証し直す。', async () => {
      vi.mocked(reportDocument).mockRejectedValueOnce(new Error('失敗。'));
      await openModal();
      await act(async () => turnstile.props?.onSuccess('test-token'));

      await act(async () => {
        container
          .querySelector('dialog form')
          ?.dispatchEvent(
            new Event('submit', { bubbles: true, cancelable: true }),
          );
      });

      expect(submitButton()?.disabled).toBe(true);
      expect(status()).toBe('ボット検証を行っています...');
    });
  });
});
