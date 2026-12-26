// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { FolderListItem } from '@patto-md/shared';
import { ApiError } from '../../../../lib/api/client';
import {
  FolderConfirmRequiredError,
  fetchOwnedFolders,
  moveFolder,
} from '../../../../lib/api/folderAdmin';
import { FolderMoveModal, type FolderMoveModalProps } from '../FolderMoveModal';

vi.mock('../../../../lib/api/folderAdmin', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../lib/api/folderAdmin')>()),
  fetchOwnedFolders: vi.fn(),
  moveFolder: vi.fn(),
}));

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const mockedFetchOwnedFolders = vi.mocked(fetchOwnedFolders);
const mockedMoveFolder = vi.mocked(moveFolder);

/** テスト用のフォルダ。 */
function folder(
  id: string,
  parentId: string | null,
  overrides: Partial<FolderListItem> = {},
): FolderListItem {
  const visibility = overrides.visibility ?? 'public';
  return {
    id,
    slug: `slug-${id}`,
    title: `フォルダ ${id}`,
    description: null,
    parentId,
    depth: 0,
    visibility,
    effectiveVisibility: overrides.effectiveVisibility ?? visibility,
    acceptSubmissions: false,
    documentCount: 0,
    createdAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

/**
 * 階層:
 *   p (保護) ┬ m (移すフォルダ。保護を引き継ぐ) ─ m1
 *            └ sib (m の兄弟。同じ保護を引き継ぐ)
 *   top (公開)
 *   guard (別のパスコードの保護)
 */
function sampleFolders(): FolderListItem[] {
  return [
    folder('p', null, { visibility: 'protected' }),
    folder('m', 'p', {
      depth: 1,
      visibility: 'public',
      effectiveVisibility: 'protected',
    }),
    folder('m1', 'm', {
      depth: 2,
      visibility: 'public',
      effectiveVisibility: 'protected',
    }),
    folder('sib', 'p', {
      depth: 1,
      visibility: 'public',
      effectiveVisibility: 'protected',
    }),
    folder('top', null),
    folder('guard', null, { visibility: 'protected' }),
  ];
}

describe('フォルダの移動モーダル(`FolderMoveModal`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let props: FolderMoveModalProps;

  /** モーダルを描画し、一覧の読み込みまで待つ。 */
  async function render(overrides: Partial<FolderMoveModalProps> = {}) {
    props = { ...props, ...overrides };
    await act(async () => {
      root.render(<FolderMoveModal {...props} />);
    });
  }

  /** セレクタで要素を探す。 */
  function find<T extends HTMLElement>(selector: string): T {
    const found = container.querySelector<T>(selector);
    if (!found) throw new Error(`${selector} が見つかりません。`);
    return found;
  }

  /** 文言でボタンを探す。 */
  function button(label: string): HTMLButtonElement {
    const found = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === label,
    );
    if (!found) throw new Error(`${label} のボタンが見つかりません。`);
    return found;
  }

  /** 移動先を選ぶ。 */
  async function choose(parentId: string) {
    const select = find<HTMLSelectElement>('#folder-move-parent');
    await act(async () => {
      select.value = parentId;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }

  /** 影響の確認のチェックを切り替える。 */
  async function toggleConfirm() {
    await act(async () =>
      find<HTMLInputElement>('input[type="checkbox"]').click(),
    );
  }

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    props = {
      folder: { id: 'm', slug: 'slug-m', title: '移すフォルダ' },
      apiBaseUrl: 'http://api.test',
      onClose: vi.fn(),
      onMoved: vi.fn(),
    };
    mockedFetchOwnedFolders.mockReset();
    mockedMoveFolder.mockReset();
    mockedFetchOwnedFolders.mockResolvedValue(sampleFolders());
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('開くと、「キャンセル」へフォーカスを移す。', async () => {
    await render();
    expect(document.activeElement).toBe(button('キャンセル'));
  });

  it('今の親を選んだ状態で開き、今の親に印を付け、自分と子孫は選べなくする。', async () => {
    await render();
    const select = find<HTMLSelectElement>('#folder-move-parent');
    expect(select.value).toBe('p');
    const byValue = (value: string) =>
      find<HTMLOptionElement>(`option[value="${value}"]`);
    expect(byValue('p').textContent).toContain('(今の親)');
    expect(byValue('m').disabled).toBe(true);
    expect(byValue('m').textContent).toContain('自分自身は選べません');
    expect(byValue('m1').disabled).toBe(true);
    expect(byValue('m1').textContent).toContain(
      '自分の下の階層へは移動できません',
    );
    expect(byValue('top').disabled).toBe(false);
  });

  it('今と同じ場所では、案内を出し、移動を押せない。', async () => {
    await render();
    expect(container.textContent).toContain('今と同じ場所です。');
    expect(button('移動').disabled).toBe(true);
  });

  it('公開範囲が変わらない移動先では、案内を出し、確認なしで実行できる。', async () => {
    mockedMoveFolder.mockResolvedValue({} as never);
    await render();
    await choose('sib');
    expect(container.textContent).toContain(
      '移動しても、公開範囲は変わりません。',
    );
    expect(container.querySelector('input[type="checkbox"]')).toBeNull();
    await act(async () => button('移動').click());
    await act(async () => {
      find('form').dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }),
      );
    });
    expect(mockedMoveFolder).toHaveBeenCalledWith(
      'slug-m',
      { parentId: 'sib' },
      'http://api.test',
    );
    expect(props.onMoved).toHaveBeenCalledTimes(1);
  });

  it('別のパスコードの保護のフォルダへ移すときは、公開範囲が保護のままでも、警告を出し、影響の確認を要する。', async () => {
    mockedMoveFolder.mockResolvedValue({} as never);
    await render();
    await choose('guard');

    expect(container.textContent).toContain(
      '2 件のフォルダで、閲覧に要るパスコードが',
    );
    expect(button('移動').disabled).toBe(true);
    await toggleConfirm();
    await act(async () => {
      find('form').dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }),
      );
    });
    expect(mockedMoveFolder).toHaveBeenCalledWith(
      'slug-m',
      { parentId: 'guard', confirm: true },
      'http://api.test',
    );
  });

  it('緩む移動先では、警告を出し、影響の確認を済ませるまで実行できず、確認付きで送る。', async () => {
    mockedMoveFolder.mockResolvedValue({} as never);
    await render();
    await choose('top');
    expect(container.textContent).toContain(
      '2 件のフォルダの公開範囲が、今より緩く',
    );
    expect(button('移動').disabled).toBe(true);
    await toggleConfirm();
    expect(button('移動').disabled).toBe(false);
    await act(async () => {
      find('form').dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }),
      );
    });
    expect(mockedMoveFolder).toHaveBeenCalledWith(
      'slug-m',
      { parentId: 'top', confirm: true },
      'http://api.test',
    );
  });

  it('移動先を選び直すと、済ませた影響の確認を取り消す。', async () => {
    await render();
    await choose('top');
    await toggleConfirm();
    await choose('p');
    await choose('top');
    expect(find<HTMLInputElement>('input[type="checkbox"]').checked).toBe(
      false,
    );
    expect(button('移動').disabled).toBe(true);
  });

  it('最上位へも移せる。親の ID は null で送る。', async () => {
    mockedMoveFolder.mockResolvedValue({} as never);
    await render();
    await choose('');
    expect(find<HTMLSelectElement>('#folder-move-parent').value).toBe('');
    expect(container.textContent).toContain(
      '2 件のフォルダの公開範囲が、今より緩く',
    );
    await toggleConfirm();
    await act(async () => {
      find('form').dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }),
      );
    });
    expect(mockedMoveFolder).toHaveBeenCalledWith(
      'slug-m',
      { parentId: null, confirm: true },
      'http://api.test',
    );
  });

  it('影響を確認していない緩む移動は、送信を直接起こしても、API を呼ばない。', async () => {
    await render();
    await choose('top');
    await act(async () => {
      find('form').dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }),
      );
    });
    expect(mockedMoveFolder).not.toHaveBeenCalled();
  });

  it('移動に失敗したときは、競合に備えて、一覧を取り直す。', async () => {
    mockedMoveFolder.mockRejectedValue(new ApiError('競合しました。', 409));
    await render();
    await choose('sib');
    await act(async () => {
      find('form').dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }),
      );
    });
    expect(mockedFetchOwnedFolders).toHaveBeenCalledTimes(2);
  });

  it('一覧を取り直している間と、取り直しに失敗した後も、直前の選択肢と移動先を残す。', async () => {
    mockedMoveFolder.mockRejectedValue(new ApiError('競合しました。', 409));
    await render();
    await choose('sib');
    let fail!: (error: Error) => void;
    mockedFetchOwnedFolders.mockReturnValue(
      new Promise<FolderListItem[]>((_resolve, reject) => {
        fail = reject;
      }),
    );
    await act(async () => {
      find('form').dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }),
      );
    });
    expect(find<HTMLSelectElement>('#folder-move-parent').value).toBe('sib');
    expect(mockedFetchOwnedFolders).toHaveBeenCalledTimes(2);
    expect(container.textContent).not.toContain('読み込んでいます');

    await act(async () => fail(new Error('取り直しに失敗しました。')));

    expect(find<HTMLSelectElement>('#folder-move-parent').value).toBe('sib');
    expect(container.textContent).toContain('取り直しに失敗しました。');
  });

  it('API が確認を求めたときは、API の件数で警告を出し、確認後に確認付きで送り直す。', async () => {
    mockedMoveFolder
      .mockRejectedValueOnce(new FolderConfirmRequiredError('確認が必要。', 4))
      .mockResolvedValueOnce({} as never);
    await render();
    await choose('sib');
    await act(async () => {
      find('form').dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }),
      );
    });
    expect(container.textContent).toContain(
      '4 件のフォルダの公開範囲が緩むか、閲覧に要るパスコードが変わります',
    );
    expect(props.onMoved).not.toHaveBeenCalled();
    expect(button('移動').disabled).toBe(true);
    // 確認の要求は誤りではないため、一覧を取り直さず、誤りの文言も出さない。
    expect(mockedFetchOwnedFolders).toHaveBeenCalledTimes(1);
    expect(container.textContent).not.toContain('確認が必要。');
    await toggleConfirm();
    await act(async () => {
      find('form').dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }),
      );
    });
    expect(mockedMoveFolder).toHaveBeenLastCalledWith(
      'slug-m',
      { parentId: 'sib', confirm: true },
      'http://api.test',
    );
    expect(props.onMoved).toHaveBeenCalledTimes(1);
  });

  it('移動先を選び直すと、API の警告と送信の誤りを消す。', async () => {
    mockedMoveFolder
      .mockRejectedValueOnce(new FolderConfirmRequiredError('確認が必要。', 4))
      .mockRejectedValueOnce(new ApiError('移動に失敗しました。', 500));
    await render();
    await choose('sib');
    const submit = async () =>
      act(async () => {
        find('form').dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        );
      });
    await submit();
    expect(container.textContent).toContain('4 件のフォルダ');
    await choose('p');
    await choose('sib');
    expect(container.textContent).not.toContain('4 件のフォルダ');
    await submit();
    expect(container.textContent).toContain('移動に失敗しました。');
    await choose('p');
    expect(container.textContent).not.toContain('移動に失敗しました。');
  });

  /** 背景の上で押して離す。 */
  async function clickBackdrop() {
    await act(async () => {
      const backdrop = find('[role="dialog"]');
      backdrop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      backdrop.click();
    });
  }

  it('背景のクリックで閉じる。送信中は閉じない。', async () => {
    await render();
    await clickBackdrop();
    expect(props.onClose).toHaveBeenCalledTimes(1);
    mockedMoveFolder.mockReturnValue(new Promise(() => {}));
    await choose('sib');
    await act(async () => {
      find('form').dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }),
      );
    });
    await clickBackdrop();
    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(
      container.querySelector<HTMLButtonElement>('button[aria-label="閉じる"]')!
        .disabled,
    ).toBe(true);
  });

  it('移動に失敗すると、理由を出し、移動先を保って、もう一度実行できる。', async () => {
    mockedMoveFolder.mockRejectedValue(
      new ApiError('深さの上限を超えます。', 400),
    );
    await render();
    await choose('sib');
    await act(async () => {
      find('form').dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }),
      );
    });
    expect(container.textContent).toContain('深さの上限を超えます。');
    expect(find<HTMLSelectElement>('#folder-move-parent').value).toBe('sib');
    expect(button('移動').disabled).toBe(false);
    expect(document.activeElement).not.toBe(document.body);
    expect(props.onMoved).not.toHaveBeenCalled();
  });

  it('移動に失敗した後は「移動」へ、影響の確認を求められた後はチェックへフォーカスを移す。', async () => {
    mockedMoveFolder
      .mockRejectedValueOnce(new ApiError('失敗しました。', 500))
      .mockRejectedValueOnce(new FolderConfirmRequiredError('確認が必要。', 4));
    await render();
    await choose('sib');
    button('移動').focus();
    await act(async () => button('移動').click());
    expect(document.activeElement).toBe(button('移動'));

    await act(async () => button('移動').click());
    expect(document.activeElement).toBe(find('input[type="checkbox"]'));
  });

  it('一覧の取得に失敗すると、理由と再読み込みを出し、取り直せる。', async () => {
    mockedFetchOwnedFolders.mockRejectedValueOnce(
      new ApiError('フォルダ一覧の取得に失敗しました。', 500),
    );
    await render();
    expect(container.textContent).toContain(
      'フォルダ一覧の取得に失敗しました。',
    );
    expect(button('移動').disabled).toBe(true);
    await act(async () => button('再試行').click());
    expect(find<HTMLSelectElement>('#folder-move-parent').value).toBe('p');
  });

  it('移すフォルダが一覧に無いときは、その旨を出し、移動を押せない。', async () => {
    mockedFetchOwnedFolders.mockResolvedValue([folder('top', null)]);
    await render();
    expect(container.textContent).toContain(
      '移すフォルダが、自分のフォルダの一覧に見つかりません。',
    );
    expect(button('移動').disabled).toBe(true);
  });

  it('Escape キーとキャンセルで閉じる。日本語の変換中と送信中は閉じない。', async () => {
    await render();
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', isComposing: true }),
      );
    });
    expect(props.onClose).not.toHaveBeenCalled();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(props.onClose).toHaveBeenCalledTimes(1);
    await act(async () => button('キャンセル').click());
    expect(props.onClose).toHaveBeenCalledTimes(2);

    mockedMoveFolder.mockReturnValue(new Promise(() => {}));
    await choose('sib');
    await act(async () => {
      find('form').dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }),
      );
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(props.onClose).toHaveBeenCalledTimes(2);
  });
});
