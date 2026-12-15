// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { FolderListItem } from '@patto-md/shared';
import { DocumentOrganizeModal } from '../DocumentOrganizeModal';

const fetchOwnedFolders = vi.fn();
const organizeDocument = vi.fn();

vi.mock('../../../lib/api/folderAdmin', () => ({
  fetchOwnedFolders: (...args: unknown[]) => fetchOwnedFolders(...args),
}));
vi.mock('../../../lib/api/documentAdmin', () => ({
  organizeDocument: (...args: unknown[]) => organizeDocument(...args),
}));

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** 自分のフォルダの一覧の 1 件を作る。 */
function ownedItem(id: string, slug: string, title: string): FolderListItem {
  return {
    id,
    slug,
    title,
    description: null,
    parentId: null,
    depth: 0,
    visibility: 'public',
    effectiveVisibility: 'public',
    acceptSubmissions: false,
    documentCount: 0,
    createdAt: '2026-12-01T00:00:00.000Z',
  };
}

describe('文書の整理モーダル (`DocumentOrganizeModal`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  const onClose = vi.fn();
  const onOrganized = vi.fn();

  beforeEach(() => {
    fetchOwnedFolders.mockReset();
    organizeDocument.mockReset();
    onClose.mockReset();
    onOrganized.mockReset();
    fetchOwnedFolders.mockResolvedValue([
      ownedItem('f1', 'first', '設計'),
      ownedItem('f2', 'second', '運用'),
    ]);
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

  /** モーダルを描画する。 */
  async function render(
    props: Partial<React.ComponentProps<typeof DocumentOrganizeModal>> = {},
  ) {
    await act(async () => {
      root.render(
        <DocumentOrganizeModal
          document={{
            id: 'doc1',
            title: '文書',
            folder: { id: 'f1', slug: 'first', title: '設計' },
            tags: ['メモ'],
          }}
          token="pt_edt_x"
          isSignedIn={true}
          apiBaseUrl="https://api.test"
          onClose={onClose}
          onOrganized={onOrganized}
          {...props}
        />,
      );
    });
  }

  const submitButton = () =>
    Array.from(container.querySelectorAll('button')).find(
      (button) => button.type === 'submit',
    )!;

  /** 入力欄の値を、React の変更の通知つきで書き換える。 */
  async function typeInto(input: HTMLInputElement, value: string) {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!;
    await act(async () => {
      setter.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  /** フォルダの選択を変える。 */
  async function chooseFolder(value: string) {
    const select = container.querySelector<HTMLSelectElement>(
      '#destination-folder-select',
    )!;
    await act(async () => {
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }

  it('今のタグを入力欄に入れ、フォルダは「今のまま」にし、変更が無い間は保存できない。', async () => {
    await render();

    expect(
      container.querySelector<HTMLInputElement>('#destination-tags-input')
        ?.value,
    ).toBe('メモ');
    expect(
      container.querySelector<HTMLSelectElement>('#destination-folder-select')
        ?.value,
    ).toBe('__keep__');
    expect(container.textContent).toContain('今のまま (設計)');
    expect(container.textContent).toContain('変更はありません。');
    expect(submitButton().disabled).toBe(true);
  });

  it('別のフォルダを選んで保存すると、folderId だけを edit トークン付きで送る。', async () => {
    organizeDocument.mockResolvedValue({
      id: 'doc1',
      folderId: 'f2',
      tags: ['メモ'],
      updatedAt: '2026-12-02T00:00:00.000Z',
    });
    await render();

    await chooseFolder('f2');
    expect(submitButton().disabled).toBe(false);
    await act(async () => {
      submitButton().click();
    });

    expect(organizeDocument).toHaveBeenCalledWith(
      'doc1',
      { folderId: 'f2' },
      'pt_edt_x',
      'https://api.test',
    );
    expect(onOrganized).toHaveBeenCalledTimes(1);
  });

  it('タグを付け替えて保存すると、tags だけを送る。', async () => {
    organizeDocument.mockResolvedValue({
      id: 'doc1',
      folderId: 'f1',
      tags: ['設計', '運用'],
      updatedAt: '2026-12-02T00:00:00.000Z',
    });
    await render();

    await typeInto(
      container.querySelector<HTMLInputElement>('#destination-tags-input')!,
      '設計 運用',
    );
    await act(async () => {
      submitButton().click();
    });

    expect(organizeDocument).toHaveBeenCalledWith(
      'doc1',
      { tags: ['設計', '運用'] },
      'pt_edt_x',
      'https://api.test',
    );
  });

  it('フォルダから外すと、folderId に null を送る。', async () => {
    organizeDocument.mockResolvedValue({
      id: 'doc1',
      folderId: null,
      tags: ['メモ'],
      updatedAt: '2026-12-02T00:00:00.000Z',
    });
    await render();

    await chooseFolder('');
    await act(async () => {
      submitButton().click();
    });

    expect(organizeDocument).toHaveBeenCalledWith(
      'doc1',
      { folderId: null },
      'pt_edt_x',
      'https://api.test',
    );
  });

  it('タグの入力に誤りがある間は、保存できない。', async () => {
    await render();

    await typeInto(
      container.querySelector<HTMLInputElement>('#destination-tags-input')!,
      '-古い',
    );

    expect(container.textContent).toContain('使えないタグがあります');
    expect(submitButton().disabled).toBe(true);
  });

  it('トークンを持たない所有者は、token に null を渡してセッションで認可させる。', async () => {
    organizeDocument.mockResolvedValue({
      id: 'doc1',
      folderId: 'f2',
      tags: ['メモ'],
      updatedAt: '2026-12-02T00:00:00.000Z',
    });
    await render({ token: null });

    await chooseFolder('f2');
    await act(async () => {
      submitButton().click();
    });

    expect(organizeDocument).toHaveBeenCalledWith(
      'doc1',
      { folderId: 'f2' },
      null,
      'https://api.test',
    );
  });

  it('API が失敗したら、理由を示し、閉じずに保存し直せる。', async () => {
    organizeDocument.mockRejectedValue(new Error('権限がありません。'));
    await render();
    await chooseFolder('f2');

    await act(async () => {
      submitButton().click();
    });

    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      '権限がありません。',
    );
    expect(onOrganized).not.toHaveBeenCalled();
    expect(submitButton().disabled).toBe(false);
  });

  it('今の所属先が分からないとき、「今のまま」と書き、外すときは null を送る。', async () => {
    organizeDocument.mockResolvedValue({
      id: 'doc1',
      folderId: null,
      tags: [],
      updatedAt: '2026-12-02T00:00:00.000Z',
    });
    await render({
      document: { id: 'doc1', title: '文書', folder: undefined, tags: [] },
    });

    const keepOption = container.querySelector<HTMLOptionElement>(
      '#destination-folder-select option[value="__keep__"]',
    );
    expect(keepOption?.textContent).toBe('今のまま');

    await chooseFolder('');
    await act(async () => {
      submitButton().click();
    });

    expect(organizeDocument).toHaveBeenCalledWith(
      'doc1',
      { folderId: null },
      'pt_edt_x',
      'https://api.test',
    );
  });

  it('フォルダに入っていない文書は、その旨を書き、「フォルダから外す」を選んでも変更にしない。', async () => {
    await render({
      document: { id: 'doc1', title: '文書', folder: null, tags: [] },
    });

    const keepOption = container.querySelector<HTMLOptionElement>(
      '#destination-folder-select option[value="__keep__"]',
    );
    expect(keepOption?.textContent).toBe('今のまま (フォルダに入っていません)');
    await chooseFolder('');
    expect(submitButton().disabled).toBe(true);
    expect(container.textContent).toContain('変更はありません。');
  });

  it('自分のフォルダでない所属先は、「指定したフォルダ」に出さず、受付の案内も出さない。', async () => {
    await render({
      document: {
        id: 'doc1',
        title: '文書',
        folder: { id: 'other', slug: 'other', title: '他人のフォルダ' },
        tags: [],
      },
    });

    const select = container.querySelector<HTMLSelectElement>(
      '#destination-folder-select',
    )!;
    expect(
      Array.from(select.options).find((option) => option.value === 'other'),
    ).toBeUndefined();
    expect(select.options[0].textContent).toBe('今のまま (他人のフォルダ)');
  });

  it('保存の途中は、二重の送信、Escape、背景のクリック、閉じるボタンを受け付けない。', async () => {
    let finish!: (value: unknown) => void;
    organizeDocument.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await render();
    await chooseFolder('f2');
    await act(async () => {
      submitButton().click();
    });
    expect(submitButton().disabled).toBe(true);

    await act(async () => {
      submitButton().form!.dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }),
      );
    });
    expect(organizeDocument).toHaveBeenCalledTimes(1);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      const backdrop = container.querySelector<HTMLElement>('[role="dialog"]')!;
      backdrop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      backdrop.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    const closeButton = container.querySelector<HTMLButtonElement>(
      'button[aria-label="閉じる"]',
    )!;
    expect(closeButton.disabled).toBe(true);
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      finish({
        id: 'doc1',
        folderId: 'f2',
        tags: ['メモ'],
        updatedAt: '2026-12-02T00:00:00.000Z',
      });
    });
    expect(onOrganized).toHaveBeenCalledTimes(1);
  });

  it('変換中の Escape では閉じず、背景のクリックでは閉じる。', async () => {
    await render();

    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', isComposing: true }),
      );
    });
    expect(onClose).not.toHaveBeenCalled();

    const backdrop = container.querySelector<HTMLElement>('[role="dialog"]')!;
    // カードの中で押し始め、背景の上で離したときは、閉じない。
    await act(async () => {
      container
        .querySelector<HTMLElement>('#destination-tags-input')!
        .dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      backdrop.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      backdrop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      backdrop.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('開いたらフォルダの選択へフォーカスを移し、閉じたら元の要素へ戻す。', async () => {
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();
    await render();

    expect(document.activeElement?.id).toBe('destination-folder-select');

    await act(async () => {
      root.unmount();
    });
    expect(document.activeElement).toBe(opener);
    opener.remove();
    // afterEach の unmount のために、空の描画で作り直す。
    root = createRoot(container);
  });

  it('開いている間は、Tab キーの移動をモーダルの中に閉じ込め、背景を不活性にする。', async () => {
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    try {
      await render();
      const buttons = Array.from(container.querySelectorAll('button'));
      const closeButton = buttons.find(
        (button) => button.getAttribute('aria-label') === '閉じる',
      )!;
      // 保存できない状態では、確定のボタンが無効のため、キャンセルが最後に止まる要素になる。
      const cancelButton = buttons.find(
        (button) => button.textContent === 'キャンセル',
      )!;
      expect(outside.hasAttribute('inert')).toBe(true);

      cancelButton.focus();
      const forward = new KeyboardEvent('keydown', {
        key: 'Tab',
        bubbles: true,
        cancelable: true,
      });
      await act(async () => {
        window.dispatchEvent(forward);
      });
      expect(forward.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(closeButton);

      const backward = new KeyboardEvent('keydown', {
        key: 'Tab',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      });
      await act(async () => {
        window.dispatchEvent(backward);
      });
      expect(backward.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(cancelButton);

      await act(async () => {
        root.unmount();
      });
      expect(outside.hasAttribute('inert')).toBe(false);
      // afterEach の unmount のために、空の描画で作り直す。
      root = createRoot(container);
    } finally {
      outside.remove();
    }
  });

  it('今のフォルダを選び直しても、変更にしない。', async () => {
    await render();

    await chooseFolder('f2');
    expect(submitButton().disabled).toBe(false);
    await chooseFolder('f1');

    expect(submitButton().disabled).toBe(true);
  });

  it('保存の結果を、呼び出し側へ渡す。', async () => {
    const result = {
      id: 'doc1',
      folderId: 'f2',
      tags: ['メモ'],
      updatedAt: '2026-12-02T00:00:00.000Z',
    };
    organizeDocument.mockResolvedValue(result);
    await render();
    await chooseFolder('f2');

    await act(async () => {
      submitButton().click();
    });

    expect(onOrganized).toHaveBeenCalledWith(result);
  });

  it('失敗の表示は、入力を直すと消える。', async () => {
    organizeDocument.mockRejectedValue(new Error('権限がありません。'));
    await render();
    await chooseFolder('f2');
    await act(async () => {
      submitButton().click();
    });
    expect(container.querySelector('[role="alert"]')).not.toBeNull();

    await chooseFolder('__keep__');
    expect(container.querySelector('[role="alert"]')).toBeNull();

    await chooseFolder('f2');
    await act(async () => {
      submitButton().click();
    });
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    await typeInto(
      container.querySelector<HTMLInputElement>('#destination-tags-input')!,
      'メモ 追加',
    );
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('キャンセルと Escape で閉じる。', async () => {
    await render();

    const cancel = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === 'キャンセル',
    );
    await act(async () => cancel!.click());
    expect(onClose).toHaveBeenCalledTimes(1);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
