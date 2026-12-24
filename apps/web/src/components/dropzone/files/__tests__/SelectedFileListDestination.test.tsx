// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { SelectedFileList } from '../SelectedFileList';
import type { ParsedFiles } from '../../../../lib/publish/types';
import { parseMarkdown, reconcileAssets } from '../../../../lib/markdown';

/** 検証済みのトークンを、描画の直後に渡す Turnstile の代役。 */
let turnstileToken: string | null = null;
/** 真の間は、代役のウィジェットが検証の失敗を通知する。 */
let turnstileFails = false;
/** 代役のウィジェットが受け取った、検証のやり直しの通知。 */
let retryTurnstile: (() => void) | undefined;
vi.mock('../../../turnstile', async () => {
  const react = await import('react');
  return {
    TurnstileWidget: ({
      onSuccess,
      onError,
      onRetry,
    }: {
      onSuccess?: (token: string) => void;
      onError?: () => void;
      onRetry?: () => void;
    }) => {
      retryTurnstile = onRetry;
      react.useEffect(() => {
        if (turnstileFails) onError?.();
        if (turnstileToken) onSuccess?.(turnstileToken);
      }, []);
      return null;
    },
  };
});

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('公開の操作部の投稿先の欄 (`SelectedFileList`)', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    turnstileToken = null;
    turnstileFails = false;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  /** 本文だけの文書を、投稿先の欄を添えて描画する。 */
  async function renderWithDestination(
    isDestinationValid?: boolean,
    isDestinationPending?: boolean,
    onPublishClick?: (params: { turnstileToken?: string }) => void,
  ) {
    const markdown = '# 題名\n\n本文。\n';
    const markdownFile = {
      file: new File([markdown], 'note.md', { type: 'text/markdown' }),
      relativePath: 'note.md',
      isSizeExceeded: false,
      isTypeUnsupported: false,
    };
    const parsedFiles: ParsedFiles = {
      markdownFile,
      assetFiles: new Map(),
      otherMarkdownFiles: [],
      totalSize: markdown.length,
    };
    const parsed = await parseMarkdown(markdown, { basePath: 'note.md' });
    await act(async () => {
      root.render(
        <SelectedFileList
          parsedFiles={parsedFiles}
          reconciliation={reconcileAssets(parsed.imageRefs, new Map())}
          previewUrlMap={new Map()}
          ast={parsed.ast}
          title={parsed.title}
          isResolving={false}
          isReadyToPublish={true}
          onOpenMissingModal={() => {}}
          onReset={() => {}}
          destinationFields={<div data-testid="destination">投稿先の欄</div>}
          isDestinationValid={isDestinationValid}
          isDestinationPending={isDestinationPending}
          onPublishClick={onPublishClick}
        />,
      );
    });
  }

  it('渡された投稿先の欄を、公開のボタンの上に描画する。', async () => {
    await renderWithDestination();

    const destination = container.querySelector('[data-testid="destination"]');
    const publishButton = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.includes('認証中'),
    );
    expect(destination).not.toBeNull();
    expect(publishButton).toBeDefined();
    expect(
      destination!.compareDocumentPosition(publishButton!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('投稿先の入力が誤りの間は、理由を示す。', async () => {
    await renderWithDestination(false);

    expect(container.textContent).toContain('投稿先の入力を直してください。');
  });

  it('投稿先の入力に誤りが無ければ、その理由を示さない。', async () => {
    await renderWithDestination(true);

    expect(container.textContent).not.toContain(
      '投稿先の入力を直してください。',
    );
  });

  it('確認の途中の投稿先は、入力の誤りとは別に「確認しています」と示す。', async () => {
    await renderWithDestination(false, true);

    expect(container.textContent).toContain('投稿先のフォルダを確認しています');
    expect(container.textContent).not.toContain(
      '投稿先の入力を直してください。',
    );
  });

  /** 公開のボタンを返す。 */
  function findPublishButton(): HTMLButtonElement | undefined {
    return Array.from(container.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('Web公開する'),
    );
  }

  it('投稿先が有効なら、検証済みのときに公開のボタンを押せる。', async () => {
    turnstileToken = 'token';
    await renderWithDestination(true);

    expect(findPublishButton()?.disabled).toBe(false);
  });

  it('公開の操作は、検証のトークンを渡し、使ったトークンを捨てる。', async () => {
    turnstileToken = 'token';
    const onPublishClick = vi.fn();
    await renderWithDestination(true, false, onPublishClick);

    await act(async () => {
      findPublishButton()?.click();
    });

    expect(onPublishClick).toHaveBeenCalledWith(
      expect.objectContaining({ turnstileToken: 'token' }),
    );
    // 代役のウィジェットは次のトークンを発行しないため、認証中の表示へ戻る。
    expect(findPublishButton()).toBeUndefined();
    expect(container.textContent).toContain('認証中');
  });

  it('公開の操作は、選んだ有効期限と公開範囲、前後の空白を除いたパスコードを渡す。', async () => {
    turnstileToken = 'token';
    const onPublishClick = vi.fn();
    await renderWithDestination(true, false, onPublishClick);
    /** 入力欄の値を変える。 */
    const change = (selector: string, value: string) =>
      act(async () => {
        const element = container.querySelector(selector) as HTMLInputElement;
        const setter = Object.getOwnPropertyDescriptor(
          Object.getPrototypeOf(element),
          'value',
        )!.set!;
        setter.call(element, value);
        element.dispatchEvent(new Event('input', { bubbles: true }));
        element.dispatchEvent(new Event('change', { bubbles: true }));
      });

    await change('#expiration-select', '30days');
    await change('#visibility-select', 'protected');
    await change('input[type="password"]', '  secret-passcode  ');
    await act(async () => {
      findPublishButton()?.click();
    });

    expect(onPublishClick).toHaveBeenCalledWith({
      expiration: '30days',
      visibility: 'protected',
      passcode: 'secret-passcode',
      allowIncompletePublish: false,
      turnstileToken: 'token',
    });
  });

  it('ボット検証に失敗したら、理由を示してスピナーを止めることに成功。', async () => {
    turnstileFails = true;
    await renderWithDestination(true);

    expect(container.textContent).toContain('認証できません');
    expect(container.textContent).not.toContain('認証中');
    expect(container.textContent).toContain('上の欄から再試行してください。');
    const mainButton = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === '認証できません',
    );
    expect(mainButton?.disabled).toBe(true);

    await act(async () => {
      retryTurnstile?.();
    });

    expect(container.textContent).toContain('認証中...');
    expect(container.textContent).not.toContain('認証できません');
  });

  it('投稿先が無効なら、検証済みでも公開のボタンを押せない。', async () => {
    turnstileToken = 'token';
    await renderWithDestination(false);

    expect(findPublishButton()?.disabled).toBe(true);
  });

  it('期限を過ぎた後の扱い (猶予の日数と、物理削除の時期) を、公開の操作の近くに示す。', async () => {
    await renderWithDestination();

    const details = Array.from(container.querySelectorAll('details')).find(
      (element) =>
        element.querySelector('summary')?.textContent ===
        '期限を過ぎた後の扱い',
    );
    expect(details?.textContent).toContain('一般の閲覧はすぐに止まります');
    expect(details?.textContent).toContain('7 日間');
    expect(details?.textContent).toContain('8 日後');
    expect(details?.textContent).toContain('14 日後');
    expect(details?.textContent).toContain('37 日後');
  });
});
