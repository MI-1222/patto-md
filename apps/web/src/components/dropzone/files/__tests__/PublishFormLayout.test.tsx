// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResolvedAsset } from '../../../../lib/markdown';
import { PublishForm, type PublishFormProps } from '../PublishForm';

/** ボット検証の代役。成功、失敗、操作待ちを通知するボタンと、作り直しを数える目印を持つ。 */
const turnstileMounts = vi.fn();
vi.mock('../../../turnstile', async () => {
  const react = await import('react');
  return {
    TurnstileWidget: ({
      onSuccess,
      onError,
      onInteractiveChange,
    }: {
      onSuccess: (token: string) => void;
      onError?: () => void;
      onInteractiveChange?: (isInteractive: boolean) => void;
    }) => {
      react.useEffect(() => {
        turnstileMounts();
      }, []);
      return (
        <div data-turnstile>
          <button type="button" data-success onClick={() => onSuccess('token')}>
            成功の代役
          </button>
          <button type="button" data-failure onClick={() => onError?.()}>
            失敗の代役
          </button>
          <button
            type="button"
            data-interactive
            onClick={() => onInteractiveChange?.(true)}
          >
            操作待ちの代役
          </button>
        </div>
      );
    },
  };
});

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('公開の画面の配置 (`PublishForm`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  /** 画面の幅が 900px 以上か。 */
  let isWide: boolean;
  const listeners = new Set<() => void>();

  beforeEach(() => {
    isWide = true;
    turnstileMounts.mockClear();
    listeners.clear();
    vi.stubGlobal('matchMedia', (query: string) => ({
      get matches() {
        // 境界の幅が変わった場合は、広い画面と判定させない。
        return query === '(min-width: 900px)' && isWide;
      },
      addEventListener: (_: string, listener: () => void) =>
        listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) =>
        listeners.delete(listener),
    }));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  const render = (props: Partial<PublishFormProps> = {}) =>
    act(async () => {
      root.render(
        <PublishForm
          markdownFile={{
            file: new File(['本文'], 'doc.md'),
            relativePath: 'doc.md',
            isSizeExceeded: false,
            isTypeUnsupported: false,
          }}
          reconciliation={{
            resolved: new Map(),
            missing: [],
            unused: [],
            isComplete: true,
            totalResolvedCount: 0,
            totalRefsCount: 0,
          }}
          hasBlockingIssues={false}
          hasFileErrors={false}
          isResolving={false}
          isPublishing={false}
          destinationFields={<p data-destination>投稿先の欄</p>}
          appendArea={<p data-append>追加の欄</p>}
          {...props}
        >
          <p data-files>受け付けた内容</p>
        </PublishForm>,
      );
    });

  /** 指定の要素が、この順に記述されていることを確かめる。 */
  const expectOrder = (selectors: string[]) => {
    const elements = selectors.map((selector) =>
      container.querySelector(selector)!,
    );
    elements.slice(1).forEach((element, index) => {
      expect(
        elements[index].compareDocumentPosition(element) &
          Node.DOCUMENT_POSITION_FOLLOWING,
        `${selectors[index]} の後ろに ${selectors[index + 1]}`,
      ).toBeTruthy();
    });
  };

  const publishButton = () =>
    Array.from(container.querySelectorAll('button')).find((button) =>
      button.textContent?.match(/公開|検証中|検証できません|検証の操作待ち/),
    )!;

  const click = (selector: string) =>
    act(async () =>
      container.querySelector<HTMLButtonElement>(selector)!.click(),
    );

  /** 「期限を過ぎた後の扱い」の欄を示すセレクタ。 */
  const NOTES_SELECTOR = 'details.text-xs';

  it('900px 以上は、内容の列の後ろに、設定、検証、公開ボタン、注意書きを置く。', async () => {
    await render();

    expect((container.firstElementChild as HTMLElement).className).toContain(
      'grid',
    );
    expectOrder([
      '[data-files]',
      '[data-destination]',
      '[data-append]',
      '#visibility-select',
      '[data-turnstile]',
      '[aria-live]',
      NOTES_SELECTOR,
    ]);
    expect(container.querySelector('.bottom-0')).toBeNull();
    const [main, side] = Array.from(container.firstElementChild!.children);
    for (const selector of [
      '[data-files]',
      '[data-destination]',
      '[data-append]',
    ]) {
      expect(main.querySelector(selector), selector).not.toBeNull();
    }
    for (const selector of [
      '#visibility-select',
      '[data-turnstile]',
      '[aria-live]',
      NOTES_SELECTOR,
    ]) {
      expect(side.querySelector(selector), selector).not.toBeNull();
    }
    expect(side.contains(publishButton())).toBe(true);
    expect(side.className).toContain('sticky');
  });

  it('900px 未満は 1 列で、注意書き、設定、検証の順に置き、公開ボタンを下端に固定する。', async () => {
    isWide = false;
    await render();

    expectOrder([
      '[data-files]',
      '[data-destination]',
      '[data-append]',
      NOTES_SELECTOR,
      '#visibility-select',
      '[data-turnstile]',
      '[aria-live]',
    ]);
    // 下の余白の指定 (global.css) は、この属性で欄を見分ける。
    const bar = container.querySelector('[data-publish-bar].sticky.bottom-0')!;
    expect(bar.contains(publishButton())).toBe(true);
    expect(bar.querySelector('[aria-live]')).not.toBeNull();
  });

  it('下端に固定した欄の高さを、ページの下の余白に渡し、欄がなくなれば外す。', async () => {
    let notify = () => {};
    const disconnect = vi.fn();
    const observe = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          notify = callback;
        }
        observe = observe;
        disconnect = disconnect;
      },
    );
    const height = () =>
      document.documentElement.style.getPropertyValue('--publish-bar-height');
    isWide = false;
    await render();
    const bar = container.querySelector('[data-publish-bar]')!;
    Object.defineProperty(bar, 'offsetHeight', { value: 199 });
    expect(observe).toHaveBeenCalledWith(bar);

    await act(async () => notify());
    expect(height()).toBe('199px');

    await act(async () => {
      isWide = true;
      listeners.forEach((listener) => listener());
    });
    expect(disconnect).toHaveBeenCalled();
    expect(height()).toBe('');
  });

  it('幅が変わっても、ボット検証の欄は作り直さない。', async () => {
    await render();
    const widget = container.querySelector('[data-turnstile]');

    await act(async () => {
      isWide = false;
      listeners.forEach((listener) => listener());
    });

    expect(container.querySelector('.sticky.bottom-0')).not.toBeNull();
    expect(container.querySelector('[data-turnstile]')).toBe(widget);
    expect(turnstileMounts).toHaveBeenCalledTimes(1);
  });

  /** 検証の欄へ移るボタンを返す。 */
  const findShortcut = () =>
    Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === '検証の欄へ',
    );

  it('検証中は欄が出ないため移る操作を出さず、操作待ちになったら、操作を求めて欄へ移れるようにする。', async () => {
    isWide = false;
    await render();
    const live = container.querySelector('[aria-live]')!;
    expect(live.textContent).toBe('ボット検証を行っています...');
    expect(findShortcut()).toBeUndefined();

    await click('[data-interactive]');

    expect(live.textContent).toContain(
      '上の欄でボット検証を完了してください。',
    );
    expect(publishButton().textContent).toBe('検証の操作待ち');
    expect(findShortcut()).toBeDefined();

    await click('[data-success]');
    expect(findShortcut()).toBeUndefined();
    expect(publishButton().disabled).toBe(false);
  });

  it('1 列では、今の公開範囲と有効期限を公開ボタンの近くに添え、設定の変更に合わせる。', async () => {
    await render();
    expect(container.querySelector('#publish-settings-summary')).toBeNull();

    await act(async () => {
      isWide = false;
      listeners.forEach((listener) => listener());
    });
    const summary = () =>
      container.querySelector('[data-publish-bar] #publish-settings-summary');
    expect(summary()?.textContent).toBe('公開範囲: 全体公開、有効期限: 7日間');
    expect(publishButton().getAttribute('aria-describedby')).toBe(
      summary()?.id,
    );

    for (const [selector, value] of [
      ['#visibility-select', 'unlisted'],
      ['#expiration-select', '1day'],
    ]) {
      await act(async () => {
        const select = container.querySelector<HTMLSelectElement>(selector)!;
        select.value = value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });
    }
    expect(summary()?.textContent).toBe('公開範囲: 限定公開、有効期限: 24時間');
  });

  it('公開できるときの文は、画像の有無に合わせる。', async () => {
    await render();
    await click('[data-success]');
    const live = container.querySelector('[aria-live]')!;
    expect(live.textContent).toBe('公開できます。');

    await render({
      reconciliation: {
        resolved: new Map([['a.png', {} as ResolvedAsset]]),
        missing: [],
        unused: [],
        isComplete: true,
        totalResolvedCount: 1,
        totalRefsCount: 1,
      },
    });
    expect(live.textContent).toBe('画像はすべて見つかりました。公開できます。');
  });

  it('公開先のフォルダが限られる場合は、投稿先の欄の見出しで必須と示す。', async () => {
    await render();
    const heading = () =>
      container.querySelector('[data-destination]')!.closest('details')!
        .firstElementChild!.textContent;
    expect(heading()).toBe('投稿先とタグ (任意)');

    await render({ isDestinationRequired: true });
    expect(heading()).toBe('投稿先 (必須) とタグ');
  });

  it('公開に失敗したら、失敗の理由へフォーカスを移す。', async () => {
    await render();
    await click('[data-success]');
    publishButton().focus();
    await render({ isPublishing: true });

    // 送った検証の結果は使い切るため、失敗の後も公開ボタンは無効のままになる。
    await click('[data-failure]');
    await render({ publishErrorMessage: '保存に失敗しました。' });

    const alert = container.querySelector('[role="alert"]')!;
    expect(alert.textContent).toContain('保存に失敗しました。');
    expect(document.activeElement).toBe(alert);
  });

  it('1 列では、検証の失敗の理由から、検証の欄へ移れる。', async () => {
    isWide = false;
    await render();
    await click('[data-failure]');
    expect(container.querySelector('[aria-live]')?.textContent).toContain(
      'ボット検証に失敗しました。',
    );

    await act(async () => findShortcut()!.click());

    expect(document.activeElement?.getAttribute('aria-label')).toBe(
      'ボット検証',
    );
  });

  it('公開中は、進捗バーに役割、名前、値を持たせる。', async () => {
    await render({ isPublishing: true, progressPercent: 40 });

    const bar = container.querySelector('[role="progressbar"]');
    expect(bar?.getAttribute('aria-label')).toBe('公開の進捗');
    expect(bar?.getAttribute('aria-valuemin')).toBe('0');
    expect(bar?.getAttribute('aria-valuemax')).toBe('100');
    expect(bar?.getAttribute('aria-valuenow')).toBe('40');
  });

  it('投稿先の欄は閉じておき、開く理由が変わるたびに開く。閉じた後と、理由がなくなった後は、そのままにする。', async () => {
    await render();
    const details = () =>
      container.querySelector('[data-destination]')!.closest('details')!;
    const close = () =>
      act(async () => {
        details().open = false;
        details().dispatchEvent(new Event('toggle'));
      });
    expect(details().open).toBe(false);

    await render({ destinationOpenReason: '指定あり' });
    expect(details().open).toBe(true);

    await close();
    await render({ destinationOpenReason: '指定あり' });
    expect(details().open).toBe(false);

    await render({ destinationOpenReason: 'フォルダが見つかりません。' });
    expect(details().open).toBe(true);

    await render({ destinationOpenReason: '' });
    expect(details().open).toBe(true);
  });

  it('照合の途中は、公開できる状態でも、公開を受け付けない。', async () => {
    await render();
    await click('[data-success]');
    expect(publishButton().disabled).toBe(false);

    await render({ isResolving: true });

    expect(container.querySelector('[aria-live]')?.textContent).not.toContain(
      '公開できます。',
    );
    expect(publishButton().disabled).toBe(true);
  });
});
