// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { FolderHeader, type FolderHeaderProps } from '../FolderHeader';
import type { TreeFolder } from '../../../../lib/folders/folderTree';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** テスト用のフォルダ。 */
function folder(id: string, overrides: Partial<TreeFolder> = {}): TreeFolder {
  return {
    id,
    slug: `slug-${id}`,
    title: `フォルダ ${id}`,
    description: `説明 ${id}`,
    effectiveVisibility: 'public',
    acceptSubmissions: false,
    documentCount: 0,
    childCount: 0,
    ...overrides,
  };
}

describe('フォルダの見出し(`FolderHeader`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let writeText: ReturnType<typeof vi.fn>;
  let props: FolderHeaderProps;

  beforeEach(() => {
    vi.useFakeTimers();
    container = window.document.createElement('div');
    window.document.body.appendChild(container);
    root = createRoot(container);
    writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    props = {
      ancestors: [{ id: 'p', slug: 'p slug', title: '親' }],
      path: [folder('r'), folder('a')],
      onSelectFolder: vi.fn(),
    };
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
  });

  /** 描画する。 */
  function render(overrides: Partial<FolderHeaderProps> = {}) {
    props = { ...props, ...overrides };
    act(() => {
      root.render(<FolderHeader {...props} />);
    });
  }

  it('パンくずを、フォルダ、祖先、経路の順に並べ、選んでいるフォルダは見出しにする。', () => {
    render();
    const items = [...container.querySelectorAll('nav li')].map(
      (li) => li.textContent,
    );
    expect(items).toEqual(['フォルダ', '/親', '/フォルダ r']);
    const heading = container.querySelector('h1');
    expect(heading?.textContent).toBe('フォルダ a');
    expect(heading?.closest('nav')).toBeNull();
  });

  it('選んでいるフォルダの説明文を、ホバーしなくても読める位置に出す。', () => {
    render();

    const description = [...container.querySelectorAll('p')].find(
      (p) => p.textContent === '説明 a',
    );
    expect(description).toBeDefined();
    expect(container.textContent).not.toContain('説明 r');
  });

  it.each([null, '', ' \n '])(
    '説明文が %j のフォルダには、親の説明も、空の段落も出さない。',
    (description) => {
      render({ path: [folder('r'), folder('a', { description })] });

      expect(container.querySelector('header p')).toBeNull();
    },
  );

  it('遷移先を渡すと、自分のフォルダの一覧へ戻るリンクを出す。', () => {
    render({ ownedListHref: '/documents?mine=1' });

    const link = [...container.querySelectorAll('a')].find(
      (a) => a.textContent === '自分のフォルダの一覧へ戻る',
    );
    expect(link?.getAttribute('href')).toBe('/documents?mine=1');
  });

  it('遷移先を渡さなければ、戻るリンクを出さない。', () => {
    render();

    expect(container.textContent).not.toContain('自分のフォルダの一覧へ戻る');
  });

  it('祖先は、符号化した slug の、フォルダのページへのリンクにする。', () => {
    render();
    expect(container.querySelector('nav a')?.getAttribute('href')).toBe(
      '/f/p%20slug',
    );
  });

  it('経路の途中のフォルダを押すと、そのフォルダを選ぶ。', () => {
    render();
    const button = container.querySelector<HTMLButtonElement>('nav button');
    act(() => button?.click());
    expect(props.onSelectFolder).toHaveBeenCalledWith('r');
  });

  it('選んでいるフォルダのリンクをコピーし、完了を知らせる。', async () => {
    render();
    const copy = container.querySelector<HTMLButtonElement>(
      'button[aria-label="このフォルダのリンクをコピー"]',
    );
    await act(async () => copy?.click());
    expect(writeText).toHaveBeenCalledWith(
      `${window.location.origin}/f/slug-a`,
    );
    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      'リンクをコピーしました。',
    );

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(container.querySelector('[role="status"]')?.textContent).toBe('');
  });

  it('選んでいるフォルダが変わったら、前のフォルダのコピーの結果を消す。', async () => {
    render();
    const copy = container.querySelector<HTMLButtonElement>(
      'button[aria-label="このフォルダのリンクをコピー"]',
    );
    await act(async () => copy?.click());
    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      'リンクをコピーしました。',
    );
    render({ path: [folder('r'), folder('b')] });
    expect(container.querySelector('[role="status"]')?.textContent).toBe('');
  });

  it('コピーの完了を待つ間にフォルダが変わったら、その結果は新しいフォルダに出さない。', async () => {
    let finish!: () => void;
    writeText.mockReturnValue(
      new Promise<void>((resolve) => (finish = resolve)),
    );
    render();
    const copy = container.querySelector<HTMLButtonElement>(
      'button[aria-label="このフォルダのリンクをコピー"]',
    );
    act(() => copy?.click());
    render({ path: [folder('r'), folder('b')] });
    await act(async () => finish());
    expect(container.querySelector('[role="status"]')?.textContent).toBe('');
  });

  it('コピーの完了を待つ間に表示が消えても、タイマーを残さない。', async () => {
    let finish!: () => void;
    writeText.mockReturnValue(
      new Promise<void>((resolve) => (finish = resolve)),
    );
    render();
    const copy = container.querySelector<HTMLButtonElement>(
      'button[aria-label="このフォルダのリンクをコピー"]',
    );
    act(() => copy?.click());
    act(() => root.unmount());
    await act(async () => finish());
    expect(vi.getTimerCount()).toBe(0);
    root = createRoot(container);
  });

  it('完了を待つ間に続けて押しても、タイマーを重ねない。', async () => {
    const finishers: Array<() => void> = [];
    writeText.mockImplementation(
      () => new Promise<void>((resolve) => finishers.push(resolve)),
    );
    render();
    const copy = container.querySelector<HTMLButtonElement>(
      'button[aria-label="このフォルダのリンクをコピー"]',
    );
    act(() => copy?.click());
    act(() => copy?.click());
    await act(async () => finishers.forEach((finish) => finish()));
    expect(vi.getTimerCount()).toBe(1);
  });

  it('コピーに失敗したときは、失敗を知らせる。', async () => {
    writeText.mockRejectedValue(new Error('拒否'));
    render();
    const copy = container.querySelector<HTMLButtonElement>(
      'button[aria-label="このフォルダのリンクをコピー"]',
    );
    await act(async () => copy?.click());
    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      'コピーに失敗しました。',
    );
  });

  it('公開範囲と、投稿受付中と、件数を、チップで出す。', () => {
    render({
      path: [
        folder('r', {
          effectiveVisibility: 'protected',
          acceptSubmissions: true,
          documentCount: 4,
          childCount: 2,
        }),
      ],
    });
    const chips = [...container.querySelectorAll('ul li')].map(
      (li) => li.textContent,
    );
    expect(chips).toEqual([
      'パスコード保護',
      '投稿受付中',
      '文書 4 件 ・ 子フォルダ 2 件',
    ]);
  });

  it('投稿を受け付けず、子フォルダも無ければ、公開範囲と文書の件数のチップだけを出す。', () => {
    render({ path: [folder('r')] });
    expect(
      [...container.querySelectorAll('ul li')].map((li) => li.textContent),
    ).toEqual(['全体公開', '文書 0 件']);
  });

  it('管理の操作を渡さないと、操作のボタンを出さない。', () => {
    render();
    expect(container.querySelector('[aria-label="フォルダの管理"]')).toBeNull();
  });

  it('管理の操作を渡すと、ボタンを出し、押すと対応する操作を呼ぶ。', async () => {
    const manageActions = {
      onCreateChild: vi.fn(),
      onMove: vi.fn(),
      onOpenSettings: vi.fn(),
    };
    render({ manageActions });
    const group = container.querySelector('[aria-label="フォルダの管理"]');
    const buttons = [...(group?.querySelectorAll('button') ?? [])];
    expect(buttons.map((button) => button.textContent)).toEqual([
      '子フォルダを作成',
      '移動',
      '設定',
    ]);
    const calls = [
      manageActions.onCreateChild,
      manageActions.onMove,
      manageActions.onOpenSettings,
    ];
    for (const [index, button] of buttons.entries()) {
      await act(async () => button.click());
      calls.forEach((call, callIndex) => {
        expect(call).toHaveBeenCalledTimes(callIndex <= index ? 1 : 0);
      });
    }
  });

  it('渡した操作のボタンだけを出す。', () => {
    render({ manageActions: { onCreateChild: vi.fn() } });
    expect(
      [
        ...container.querySelectorAll('[aria-label="フォルダの管理"] button'),
      ].map((button) => button.textContent),
    ).toEqual(['子フォルダを作成']);
  });

  it('操作を 1 つも渡さないときは、管理のグループを出さない。', () => {
    render({ manageActions: {} });
    expect(container.querySelector('[aria-label="フォルダの管理"]')).toBeNull();
  });

  it('経路が空なら、何も描画しない。', () => {
    render({ path: [] });
    expect(container.innerHTML).toBe('');
  });
});
