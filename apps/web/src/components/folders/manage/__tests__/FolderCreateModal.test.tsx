// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  FOLDER_SLUG_PATTERN,
  MAX_FOLDER_DEPTH,
  type FolderCreateResponse,
  type FolderListItem,
} from '@patto-md/shared';
import { ApiError } from '../../../../lib/api/client';
import {
  createFolder,
  fetchOwnedFolders,
} from '../../../../lib/api/folderAdmin';
import {
  FolderCreateModal,
  type FolderCreateModalProps,
} from '../FolderCreateModal';

vi.mock('../../../../lib/api/folderAdmin', () => ({
  fetchOwnedFolders: vi.fn(),
  createFolder: vi.fn(),
}));

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const mockedFetchOwnedFolders = vi.mocked(fetchOwnedFolders);
const mockedCreateFolder = vi.mocked(createFolder);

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

/** 作成の応答。 */
const CREATED = { id: 'new', slug: 'new-slug' } as FolderCreateResponse;

describe('フォルダの作成モーダル(`FolderCreateModal`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let props: FolderCreateModalProps;

  /** モーダルを描画し、一覧の読み込みまで待つ。 */
  async function render(overrides: Partial<FolderCreateModalProps> = {}) {
    props = { ...props, ...overrides };
    await act(async () => {
      root.render(<FolderCreateModal {...props} />);
    });
  }

  /** ラベルで入力欄を探す。 */
  function field<T extends HTMLElement>(selector: string): T {
    const found = container.querySelector<T>(selector);
    if (!found) throw new Error(`${selector} が見つかりません。`);
    return found;
  }

  /** 入力欄へ値を入れる。 */
  async function type(selector: string, value: string) {
    const input = field<HTMLInputElement>(selector);
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )?.set;
    await act(async () => {
      setter?.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  /** 文言でボタンを探す。 */
  function button(label: string): HTMLButtonElement {
    const found = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === label,
    );
    if (!found) throw new Error(`${label} のボタンが見つかりません。`);
    return found;
  }

  /** フォームを送信する。 */
  async function submit() {
    await act(async () => {
      field('form').dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }),
      );
    });
  }

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    props = {
      initialParentId: null,
      apiBaseUrl: 'http://api.test',
      onClose: vi.fn(),
      onCreated: vi.fn(),
    };
    mockedFetchOwnedFolders.mockReset();
    mockedCreateFolder.mockReset();
    mockedFetchOwnedFolders.mockResolvedValue([
      folder('a1', 'a', { depth: 1 }),
      folder('a', null),
    ]);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('開くと、名前の入力欄へフォーカスを移す。', async () => {
    await render();
    expect(document.activeElement).toBe(field('#folder-create-title-input'));
  });

  it('自分のフォルダを階層の順に親の選択肢へ出し、初めの親を選んだ状態にする。', async () => {
    await render({ initialParentId: 'a1' });
    const select = field<HTMLSelectElement>('#folder-create-parent');
    expect(
      [...select.options].map((option) => option.textContent?.trim()),
    ).toEqual(['最上位 (親なし)', 'フォルダ a', 'フォルダ a1']);
    expect(select.options[2]?.textContent?.startsWith('\u3000')).toBe(true);
    expect(select.value).toBe('a1');
    expect(mockedFetchOwnedFolders).toHaveBeenCalledWith('http://api.test');
  });

  it('深さの上限に達する親は選べず、理由を出して作成を押せなくする。', async () => {
    mockedFetchOwnedFolders.mockResolvedValue([
      folder('deep', null, { depth: MAX_FOLDER_DEPTH - 1 }),
    ]);
    await render({ initialParentId: 'deep' });
    const option = field<HTMLOptionElement>('option[value="deep"]');
    expect(option.disabled).toBe(true);
    expect(container.textContent).toContain('深さの上限 (10 段) を超えます');
    expect(button('作成').disabled).toBe(true);
  });

  it('名前が空のまま送信すると、誤りを出して、作成を呼ばない。', async () => {
    await render();
    await submit();
    expect(container.textContent).toContain('フォルダ名は必須です。');
    expect(mockedCreateFolder).not.toHaveBeenCalled();
  });

  it('入力に誤りがあれば最初の誤りの欄へ、作成に失敗したら「作成」へフォーカスを移す。', async () => {
    mockedCreateFolder.mockRejectedValue(new ApiError('失敗しました。', 500));
    await render();
    await type('#folder-create-slug', '!');
    button('作成').focus();
    await submit();
    expect(document.activeElement).toBe(field('#folder-create-title-input'));

    await type('#folder-create-title-input', '勉強会');
    await submit();
    expect(document.activeElement).toBe(field('#folder-create-slug'));

    await type('#folder-create-slug', '');
    button('作成').focus();
    await submit();
    expect(document.activeElement).toBe(button('作成'));
  });

  it('入力を検証して作成し、作れたフォルダを渡す。', async () => {
    mockedCreateFolder.mockResolvedValue(CREATED);
    await render({ initialParentId: 'a' });
    await type('#folder-create-title-input', ' 勉強会 ');
    await type('#folder-create-slug', 'Study-2026');
    await submit();
    expect(mockedCreateFolder).toHaveBeenCalledWith(
      {
        parentId: 'a',
        title: '勉強会',
        slug: 'study-2026',
        visibility: 'public',
      },
      'http://api.test',
    );
    expect(props.onCreated).toHaveBeenCalledWith(CREATED);
  });

  it('保護を選ぶとパスコードの入力欄を出し、パスコードを送る。', async () => {
    mockedCreateFolder.mockResolvedValue(CREATED);
    await render();
    expect(container.querySelector('#folder-create-passcode')).toBeNull();
    await act(async () =>
      field<HTMLInputElement>('input[value="protected"]').click(),
    );
    await type('#folder-create-title-input', '限定');
    await submit();
    expect(container.textContent).toContain('パスコードは 8〜32 文字');
    expect(mockedCreateFolder).not.toHaveBeenCalled();
    await type('#folder-create-passcode', 'letmein1');
    await submit();
    expect(mockedCreateFolder).toHaveBeenCalledWith(
      { title: '限定', visibility: 'protected', passcode: 'letmein1' },
      'http://api.test',
    );
  });

  it('親のほうが厳しい公開範囲のときは、緩くならない旨を出す。', async () => {
    mockedFetchOwnedFolders.mockResolvedValue([
      folder('u', null, { title: '社内', visibility: 'unlisted' }),
    ]);
    await render({ initialParentId: 'u' });
    expect(container.textContent).toContain(
      '親「社内」の公開範囲が限定公開のため、これより緩くはなりません。',
    );
  });

  it('入力を直し始めると、その項目の誤りの表示を消し、ほかの項目の誤りは残す。', async () => {
    await render();
    await type('#folder-create-slug', 'api');
    await submit();
    expect(container.textContent).toContain('フォルダ名は必須です。');
    expect(container.textContent).toContain('予約されているため');
    await type('#folder-create-title-input', '勉強会');
    expect(container.textContent).not.toContain('フォルダ名は必須です。');
    expect(container.textContent).toContain('予約されているため');
    await act(async () => button('ランダム生成').click());
    expect(container.textContent).not.toContain('予約されているため');
  });

  it('URL の手入力でも、その誤りを消す。送信後の誤りも、入力を直すと消す。', async () => {
    await render();
    await type('#folder-create-slug', 'api');
    await type('#folder-create-title-input', '勉強会');
    await submit();
    expect(container.textContent).toContain('予約されているため');
    await type('#folder-create-slug', 'api-2');
    expect(container.textContent).not.toContain('予約されているため');

    mockedCreateFolder.mockRejectedValue(
      new ApiError('この URL はすでに使われています。', 409),
    );
    await submit();
    expect(container.textContent).toContain('すでに使われています。');
    await type('#folder-create-slug', 'api-3');
    expect(container.textContent).not.toContain('すでに使われています。');
  });

  it('パスコードの誤りも、入力を直し始めると消す。', async () => {
    await render();
    await act(async () =>
      field<HTMLInputElement>('input[value="protected"]').click(),
    );
    await type('#folder-create-title-input', '限定');
    await type('#folder-create-passcode', 'abc');
    await submit();
    expect(container.textContent).toContain('パスコードは 8〜32 文字');
    await type('#folder-create-passcode', 'abcd1234');
    expect(container.textContent).not.toContain('パスコードは 8〜32 文字');
  });

  it('ランダム生成で、形式に合う URL が入る。', async () => {
    await render();
    await act(async () => button('ランダム生成').click());
    const value = field<HTMLInputElement>('#folder-create-slug').value;
    expect(FOLDER_SLUG_PATTERN.test(value)).toBe(true);
  });

  it('作成に失敗すると、理由を出し、入力を残して、もう一度送れる。', async () => {
    mockedCreateFolder.mockRejectedValue(
      new ApiError('この URL はすでに使われています。', 409),
    );
    await render();
    await type('#folder-create-title-input', '勉強会');
    await submit();
    expect(container.textContent).toContain(
      'この URL はすでに使われています。',
    );
    expect(props.onCreated).not.toHaveBeenCalled();
    expect(field<HTMLInputElement>('#folder-create-title-input').value).toBe(
      '勉強会',
    );
    expect(button('作成').disabled).toBe(false);
  });

  it('一覧の取得に失敗すると、理由と再読み込みを出し、再読み込みで取り直す。', async () => {
    mockedFetchOwnedFolders.mockRejectedValueOnce(
      new ApiError('フォルダ一覧の取得に失敗しました。', 500),
    );
    await render({ initialParentId: 'a' });
    expect(container.textContent).toContain(
      'フォルダ一覧の取得に失敗しました。',
    );
    expect(button('作成').disabled).toBe(true);
    await act(async () => button('再試行').click());
    expect(mockedFetchOwnedFolders).toHaveBeenCalledTimes(2);
    expect(button('作成').disabled).toBe(false);
  });

  it('一覧を読み込んでいる間と失敗した後も、選んでいる親を、選択欄の表示と内部の値で一致させる。', async () => {
    mockedFetchOwnedFolders.mockReturnValue(new Promise(() => {}));
    await render({ initialParentId: 'a' });
    const select = field<HTMLSelectElement>('#folder-create-parent');
    expect(select.disabled).toBe(true);
    expect(select.selectedOptions[0]?.textContent).toBe('(読み込んでいます)');
    act(() => root.unmount());
    root = createRoot(container);
    mockedFetchOwnedFolders.mockRejectedValue(new ApiError('失敗。', 500));
    await render({ initialParentId: 'a' });
    const failed = field<HTMLSelectElement>('#folder-create-parent');
    expect(failed.disabled).toBe(false);
    expect(failed.selectedOptions[0]?.textContent).toBe(
      '(読み込めませんでした)',
    );
    await act(async () => {
      failed.value = '';
      failed.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(button('作成').disabled).toBe(false);
  });

  it('送信中は、もう一度送信しても作成を重ねて呼ばず、背景のクリックでも閉じない。', async () => {
    mockedCreateFolder.mockReturnValue(new Promise(() => {}));
    await render();
    await type('#folder-create-title-input', '勉強会');
    await submit();
    await submit();
    expect(mockedCreateFolder).toHaveBeenCalledTimes(1);
    await act(async () => {
      const backdrop = field('[role="dialog"]');
      backdrop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      backdrop.click();
    });
    expect(props.onClose).not.toHaveBeenCalled();
    expect(
      container.querySelector<HTMLButtonElement>('button[aria-label="閉じる"]')!
        .disabled,
    ).toBe(true);
  });

  it('一覧を取得できなくても、最上位になら作れる。', async () => {
    mockedFetchOwnedFolders.mockRejectedValue(new ApiError('失敗。', 500));
    mockedCreateFolder.mockResolvedValue(CREATED);
    await render();
    expect(button('作成').disabled).toBe(false);
    await type('#folder-create-title-input', '勉強会');
    await submit();
    expect(mockedCreateFolder).toHaveBeenCalledWith(
      { title: '勉強会', visibility: 'public' },
      'http://api.test',
    );
  });

  it('初めの親が一覧に無いときは、最上位に戻して知らせ、親の ID を送らない。', async () => {
    mockedCreateFolder.mockResolvedValue(CREATED);
    await render({ initialParentId: 'gone' });
    expect(field<HTMLSelectElement>('#folder-create-parent').value).toBe('');
    expect(container.textContent).toContain(
      '指定された親のフォルダが見つからないため、最上位を選んでいます。',
    );
    await type('#folder-create-title-input', '勉強会');
    await submit();
    expect(mockedCreateFolder).toHaveBeenCalledWith(
      { title: '勉強会', visibility: 'public' },
      'http://api.test',
    );
  });

  it('Escape キーとキャンセルで閉じる。', async () => {
    await render();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(props.onClose).toHaveBeenCalledTimes(1);
    await act(async () => button('キャンセル').click());
    expect(props.onClose).toHaveBeenCalledTimes(2);
  });

  it('日本語の変換中の Escape キーでは閉じない。', async () => {
    await render();
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', isComposing: true }),
      );
    });
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it('送信中は、Escape キーでも閉じない。', async () => {
    mockedCreateFolder.mockReturnValue(new Promise(() => {}));
    await render();
    await type('#folder-create-title-input', '勉強会');
    await submit();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(props.onClose).not.toHaveBeenCalled();
  });
});
