// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { TagCountResponse } from '@patto-md/shared';
import { TagFilterModal } from '../TagFilterModal';
import { clearTagCandidates } from '../../../lib/documents/tagCandidateCache';
import { EMPTY_TAG_FILTER } from '../../../lib/documents/tagFilter';

const removeFolderTag = vi.fn();
vi.mock('../../../lib/api/folderAdmin', () => ({
  removeFolderTag: (...args: unknown[]) => removeFolderTag(...args),
}));

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('タグの絞り込みのモーダルのタグの削除 (`TagFilterModal`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let counts: TagCountResponse;
  const onRemoved = vi.fn();

  beforeEach(() => {
    clearTagCandidates();
    removeFolderTag.mockReset();
    onRemoved.mockReset();
    counts = {
      items: [
        { tag: 'rust', count: 9 },
        { tag: 'go', count: 5 },
      ],
      basis: 'all',
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(counts), { status: 200 })),
    );
    if (!HTMLDialogElement.prototype.showModal) {
      HTMLDialogElement.prototype.showModal = function () {
        this.setAttribute('open', '');
      };
    }
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  /** モーダルを描画する。 */
  async function renderModal(withRemoval: boolean) {
    await act(async () => {
      root.render(
        <TagFilterModal
          initial={EMPTY_TAG_FILTER}
          scope={{ folder: 'notes', descendants: true }}
          apiBaseUrl="http://localhost:8787"
          onApply={() => {}}
          onClose={() => {}}
          removal={
            withRemoval
              ? { folderSlug: 'notes', folderTitle: 'メモ', onRemoved }
              : undefined
          }
        />,
      );
    });
  }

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
    Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === text,
    )!;

  it('削除の設定が無いときは、削除のボタンを出さない。', async () => {
    await renderModal(false);

    expect(container.querySelector('ul button[aria-pressed]')).not.toBeNull();
    expect(removeButton('rust')).toBeNull();
  });

  it('削除を押すと、範囲を明記した確認を出し、取り消せる。', async () => {
    await renderModal(true);

    await click(removeButton('rust')!);

    const confirm = container.querySelector('[role="alertdialog"]');
    expect(confirm?.textContent).toContain('タグ「rust」');
    expect(confirm?.textContent).toContain('フォルダ「メモ」');
    expect(confirm?.textContent).toContain(
      '子フォルダのすべての文書から外します',
    );
    expect(removeFolderTag).not.toHaveBeenCalled();

    await click(findButton('取り消す'));
    expect(container.querySelector('[role="alertdialog"]')).toBeNull();
    expect(removeFolderTag).not.toHaveBeenCalled();
  });

  it('確認して削除すると、フォルダの slug とタグで API を呼び、候補を取り直す。', async () => {
    removeFolderTag.mockResolvedValue({
      tag: 'rust',
      removedCount: 9,
      scope: 'subtree',
    });
    await renderModal(true);
    await click(removeButton('rust')!);
    counts = { items: [{ tag: 'go', count: 5 }], basis: 'all' };

    await click(findButton('削除する'));

    expect(removeFolderTag).toHaveBeenCalledWith(
      'notes',
      'rust',
      'http://localhost:8787',
    );
    expect(onRemoved).toHaveBeenCalledWith('rust', 9);
    expect(container.querySelector('[role="alertdialog"]')).toBeNull();
    expect(removeButton('rust')).toBeNull();
    expect(removeButton('go')).not.toBeNull();
  });

  it('削除に失敗したら、理由を示し、確認を残す。', async () => {
    removeFolderTag.mockRejectedValue(new Error('権限がありません。'));
    await renderModal(true);
    await click(removeButton('rust')!);

    await click(findButton('削除する'));

    expect(
      container.querySelector('[role="alertdialog"] [role="alert"]')
        ?.textContent,
    ).toBe('権限がありません。');
    expect(onRemoved).not.toHaveBeenCalled();
    expect(removeButton('rust')).not.toBeNull();
  });

  it('選んでいたタグを削除したら、選択から外す。', async () => {
    removeFolderTag.mockResolvedValue({
      tag: 'rust',
      removedCount: 9,
      scope: 'subtree',
    });
    await renderModal(true);
    const rustCandidate = container.querySelector<HTMLButtonElement>(
      'ul button[aria-pressed]',
    )!;
    await click(rustCandidate);
    expect(
      container.querySelector('ul[aria-label="選んだタグ"]')?.textContent,
    ).toContain('rust');
    await click(removeButton('rust')!);
    counts = { items: [{ tag: 'go', count: 5 }], basis: 'all' };

    await click(findButton('削除する'));

    expect(container.querySelector('ul[aria-label="選んだタグ"]')).toBeNull();
  });

  it('削除の通信中は、閉じる操作を受け付けない。', async () => {
    let finish!: (value: unknown) => void;
    removeFolderTag.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await renderModal(true);
    await click(removeButton('rust')!);
    await click(findButton('削除する'));

    const closeButton = container.querySelector<HTMLButtonElement>(
      'button[aria-label="閉じる"]',
    )!;
    expect(closeButton.disabled).toBe(true);
    expect(findButton('取り消す').disabled).toBe(true);
    expect(findButton('削除しています...').disabled).toBe(true);
    const dialog = container.querySelector('dialog')!;
    const cancel = new Event('cancel', { cancelable: true });
    dialog.dispatchEvent(cancel);
    expect(cancel.defaultPrevented).toBe(true);

    await act(async () => {
      finish({ tag: 'rust', removedCount: 1, scope: 'subtree' });
    });
    expect(closeButton.disabled).toBe(false);
  });

  it('確認を出したら、「取り消す」へフォーカスを移す。', async () => {
    await renderModal(true);

    await click(removeButton('rust')!);

    expect(document.activeElement?.textContent).toBe('取り消す');
  });

  it('確認の対象を替えたら、「取り消す」へフォーカスを移し直す。', async () => {
    await renderModal(true);
    await click(removeButton('rust')!);
    removeButton('go')!.focus();

    await click(removeButton('go')!);

    expect(document.activeElement?.textContent).toBe('取り消す');
  });

  it('確認を出したままタブを往復しても、フォーカスを「取り消す」へ移さない。', async () => {
    await renderModal(true);
    await click(removeButton('rust')!);

    await click(findButton('式で絞り込む(詳細設定)'));
    const selectTab = findButton('選んで絞り込む');
    selectTab.focus();
    await click(selectTab);

    expect(container.querySelector('[role="alertdialog"]')).not.toBeNull();
    expect(document.activeElement).toBe(selectTab);
  });

  it('確認を取り消したら、押した「削除」へフォーカスを戻す。', async () => {
    await renderModal(true);
    await click(removeButton('go')!);

    await click(findButton('取り消す'));

    expect(document.activeElement).toBe(removeButton('go'));
  });

  it('削除に成功したら「タグを探す」の欄へ、失敗したら「削除する」へフォーカスを移す。', async () => {
    removeFolderTag
      .mockRejectedValueOnce(new Error('削除できません。'))
      .mockResolvedValueOnce({ tag: 'go', removedCount: 5, scope: 'subtree' });
    await renderModal(true);
    await click(removeButton('go')!);

    findButton('削除する').focus();
    await click(findButton('削除する'));
    expect(document.activeElement).toBe(findButton('削除する'));

    await click(findButton('削除する'));
    expect(document.activeElement?.getAttribute('aria-label')).toBe(
      'タグを探す',
    );
  });
});
