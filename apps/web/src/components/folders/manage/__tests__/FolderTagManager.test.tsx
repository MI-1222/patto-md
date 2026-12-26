// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  MAX_TAG_COUNT_LIMIT,
  MAX_TAGS_PER_FOLDER,
  type TagCountResponse,
} from '@patto-md/shared';
import { FolderTagManager } from '../FolderTagManager';

const clearTagCandidates = vi.fn();
vi.mock('../../../../lib/documents/tagCandidateCache', () => ({
  clearTagCandidates: () => clearTagCandidates(),
}));

const removeFolderTag = vi.fn();
vi.mock('../../../../lib/api/folderAdmin', () => ({
  removeFolderTag: (...args: unknown[]) => removeFolderTag(...args),
}));

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('フォルダのタグの管理 (`FolderTagManager`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let counts: TagCountResponse;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    removeFolderTag.mockReset();
    clearTagCandidates.mockReset();
    counts = {
      items: [
        { tag: 'rust', count: 9 },
        { tag: 'go', count: 5 },
        { tag: 'astro', count: 2 },
      ],
      basis: 'all',
    };
    fetchMock = vi.fn(
      async () => new Response(JSON.stringify(counts), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  /** 描画し、件数の取得を流し切る。 */
  async function render(
    tagLimit: number | null = null,
    onRemoved?: (tag: string, removedCount: number) => void,
  ) {
    await act(async () => {
      root.render(
        <FolderTagManager
          slug="notes"
          title="メモ"
          tagLimit={tagLimit}
          apiBaseUrl="http://localhost:8787"
          onRemoved={onRemoved}
        />,
      );
    });
  }

  const rows = () =>
    [...container.querySelectorAll('ul li')].map((li) => li.textContent);
  const removeButton = (tag: string) =>
    container.querySelector<HTMLButtonElement>(
      `button[aria-label="タグ「${tag}」を削除"]`,
    );
  const click = async (element: HTMLElement) => {
    await act(async () => {
      element.click();
    });
  };
  const findButton = (text: string) =>
    [...container.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === text,
    )!;

  it('フォルダと子孫の範囲で、タグの件数を取得して、件数とともに並べる。', async () => {
    await render();

    const url = new URL(String(fetchMock.mock.calls[0][0]));
    expect(url.searchParams.get('folder')).toBe('notes');
    expect(url.searchParams.get('descendants')).toBe('true');
    expect(url.searchParams.get('limit')).toBe(String(MAX_TAG_COUNT_LIMIT));
    expect(rows()).toEqual(['rust9削除', 'go5削除', 'astro2削除']);
  });

  it('使用中のタグの種類と上限を、メーターで示す。上限が未設定なら既定の上限を使う。', async () => {
    await render();

    const meter = container.querySelector('[role="progressbar"]')!;
    expect(meter.getAttribute('aria-valuenow')).toBe('3');
    expect(meter.getAttribute('aria-valuemax')).toBe(
      String(MAX_TAGS_PER_FOLDER),
    );
    expect(container.textContent).toContain(`3 / ${MAX_TAGS_PER_FOLDER}`);
  });

  it('設定した上限を使い、上限に達したメーターは使い切りの表示にする。', async () => {
    await render(3);

    const meter = container.querySelector('[role="progressbar"]')!;
    expect(meter.getAttribute('aria-valuemax')).toBe('3');
    expect(meter.querySelector('.bg-red-500')).not.toBeNull();
    expect(container.textContent).toContain('3 / 3');
  });

  it('取得の上限まで並んだときは、「以上」と示す。', async () => {
    counts = {
      items: Array.from({ length: MAX_TAG_COUNT_LIMIT }, (_, index) => ({
        tag: `t${index}`,
        count: 1,
      })),
      basis: 'all',
    };
    await render();

    expect(container.textContent).toContain(`${MAX_TAG_COUNT_LIMIT} 以上 /`);
    expect(container.textContent).toContain(
      `件数の多い ${MAX_TAG_COUNT_LIMIT} 種類まで表示しています。`,
    );
  });

  it('検索語に合うタグだけに絞る。', async () => {
    await render();
    const input = container.querySelector<HTMLInputElement>(
      'input[aria-label="タグを探す"]',
    )!;
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!;

    await act(async () => {
      setter.call(input, 'RU');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });

    expect(rows()).toEqual(['rust9削除']);
  });

  it('タグが無いときの案内を出す。', async () => {
    counts = { items: [], basis: 'all' };
    await render();

    expect(container.textContent).toContain('タグはありません');
  });

  it('検索語に一致するタグが無いときの案内を出す。', async () => {
    await render();
    const input = container.querySelector<HTMLInputElement>(
      'input[aria-label="タグを探す"]',
    )!;
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!;

    await act(async () => {
      setter.call(input, 'zzz');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });

    expect(container.textContent).toContain('一致するタグがありません。');
  });

  it('検索欄で Enter を押しても、囲むフォームを送信しない。', async () => {
    await render();
    const input = container.querySelector<HTMLInputElement>(
      'input[aria-label="タグを探す"]',
    )!;
    const event = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    });

    await act(async () => {
      input.dispatchEvent(event);
    });

    expect(event.defaultPrevented).toBe(true);
  });

  it('上限の 8 割に達したメーターは警告の色にする。', async () => {
    counts = {
      items: Array.from({ length: 4 }, (_, index) => ({
        tag: `t${index}`,
        count: 1,
      })),
      basis: 'all',
    };
    await render(5);

    const meter = container.querySelector('[role="progressbar"]')!;
    expect(meter.querySelector('.bg-amber-500')).not.toBeNull();
    expect(meter.querySelector('.bg-red-500')).toBeNull();
  });

  it('上限を超えているときは、メーターを上限で止めて使い切りの表示にする。', async () => {
    await render(2);

    const meter = container.querySelector('[role="progressbar"]')!;
    expect(meter.getAttribute('aria-valuenow')).toBe('2');
    expect(meter.querySelector('.bg-red-500')).not.toBeNull();
    expect(container.textContent).toContain('3 / 2');
  });

  it('上限が 0 のときは、使い切りの表示にする。', async () => {
    await render(0);

    const meter = container.querySelector('[role="progressbar"]')!;
    expect(meter.querySelector('.bg-red-500')).not.toBeNull();
  });

  it('一覧に載らないタグがある旨と、上限の判定には数える旨を示す。', async () => {
    await render();

    expect(container.textContent).toContain(
      'パスコードで保護された文書や、期限を過ぎた文書にだけあるタグは載りませんが、上限の判定には数えます。',
    );
  });

  it('取得の上限に 1 つ足りないときは、「以上」と示さない。', async () => {
    counts = {
      items: Array.from({ length: MAX_TAG_COUNT_LIMIT - 1 }, (_, index) => ({
        tag: `t${index}`,
        count: 1,
      })),
      basis: 'all',
    };
    await render();

    expect(container.textContent).not.toContain('以上');
  });

  it('上限の 8 割に満たないメーターは通常の色にする。', async () => {
    await render(5);

    const meter = container.querySelector('[role="progressbar"]')!;
    expect(meter.querySelector('.bg-blue-500')).not.toBeNull();
  });

  it('タグが 1 つも無く上限が 0 のときも、メーターを描ける。', async () => {
    counts = { items: [], basis: 'all' };
    await render(0);

    const meter = container.querySelector('[role="progressbar"]')!;
    expect(meter.getAttribute('aria-valuenow')).toBe('0');
    expect(container.textContent).toContain('0 / 0');
  });

  it('削除の確認を出したら、「取り消す」へフォーカスを移す。', async () => {
    await render();
    await click(removeButton('rust')!);

    expect(document.activeElement).toBe(findButton('取り消す'));
  });

  it('削除を確認すると、API を呼び、結果を知らせて、一覧を取り直す。', async () => {
    removeFolderTag.mockResolvedValue({
      tag: 'rust',
      removedCount: 9,
      scope: 'subtree',
    });
    const onRemoved = vi.fn();
    await render(null, onRemoved);
    await click(removeButton('rust')!);
    expect(
      container.querySelector('[role="alertdialog"]')?.textContent,
    ).toContain('フォルダ「メモ」');
    counts = {
      items: [
        { tag: 'go', count: 5 },
        { tag: 'astro', count: 2 },
      ],
      basis: 'all',
    };

    await click(findButton('削除する'));

    expect(removeFolderTag).toHaveBeenCalledWith(
      'notes',
      'rust',
      'http://localhost:8787',
    );
    expect(container.textContent).toContain(
      'タグ「rust」を、9 件の文書から外しました。',
    );
    expect(rows()).toEqual(['go5削除', 'astro2削除']);
    expect(clearTagCandidates).toHaveBeenCalledTimes(1);
    expect(onRemoved).toHaveBeenCalledWith('rust', 9);
  });

  it('削除に成功した後で一覧の取り直しに失敗しても、成功の通知を残す。', async () => {
    removeFolderTag.mockResolvedValue({
      tag: 'rust',
      removedCount: 9,
      scope: 'subtree',
    });
    await render();
    await click(removeButton('rust')!);
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { message: '取得できません。' } }), {
        status: 500,
      }),
    );

    await click(findButton('削除する'));

    expect(container.textContent).toContain(
      'タグ「rust」を、9 件の文書から外しました。',
    );
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      '取得できません。',
    );
  });

  it('管理するフォルダが変わると、件数を取り直す。', async () => {
    await render();

    await act(async () => {
      root.render(
        <FolderTagManager
          slug="other"
          title="別のメモ"
          tagLimit={null}
          apiBaseUrl="http://localhost:8787"
        />,
      );
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const url = new URL(String(fetchMock.mock.calls[1][0]));
    expect(url.searchParams.get('folder')).toBe('other');
  });

  it('削除に失敗したときは、候補のキャッシュを消さず、親へ知らせない。', async () => {
    removeFolderTag.mockRejectedValue(new Error('権限がありません。'));
    const onRemoved = vi.fn();
    await render(null, onRemoved);
    await click(removeButton('rust')!);

    await click(findButton('削除する'));

    expect(clearTagCandidates).not.toHaveBeenCalled();
    expect(onRemoved).not.toHaveBeenCalled();
  });

  it('取り消すと、API を呼ばない。', async () => {
    await render();
    await click(removeButton('rust')!);

    await click(findButton('取り消す'));

    expect(removeFolderTag).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it('削除に失敗したら、理由を示し、確認を残す。', async () => {
    removeFolderTag.mockRejectedValue(new Error('権限がありません。'));
    await render();
    await click(removeButton('rust')!);

    await click(findButton('削除する'));

    expect(
      container.querySelector('[role="alertdialog"] [role="alert"]')
        ?.textContent,
    ).toBe('権限がありません。');
    expect(rows()).toHaveLength(3);
  });

  it('件数の取得に失敗したら、理由と再試行を示す。', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { message: '取得できません。' } }), {
        status: 500,
      }),
    );
    await render();

    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      '取得できません。',
    );
    await click(findButton('再試行'));
    expect(rows()).toHaveLength(3);
  });

  it('取り消したら押した「削除」へ、削除したら取り直しの後に「タグを探す」の欄へフォーカスを移す。', async () => {
    removeFolderTag.mockResolvedValue({ tag: 'go', removedCount: 5 });
    await render();
    await click(removeButton('go')!);
    await click(findButton('取り消す'));
    expect(document.activeElement).toBe(removeButton('go'));

    await click(removeButton('go')!);
    await click(findButton('削除する'));
    expect(document.activeElement?.getAttribute('aria-label')).toBe(
      'タグを探す',
    );
  });
});
