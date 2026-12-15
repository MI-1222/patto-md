// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { FolderListItem, FolderResponse } from '@patto-md/shared';
import { ApiError, fetchFolder } from '../../../lib/api/client';
import { fetchOwnedFolders, updateFolder } from '../../../lib/api/folderAdmin';
import {
  FolderSettingsPanel,
  type FolderSettingsPanelProps,
} from '../FolderSettingsPanel';

vi.mock('../../../lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/api/client')>()),
  fetchFolder: vi.fn(),
}));
vi.mock('../../../lib/api/folderAdmin', () => ({
  fetchOwnedFolders: vi.fn(),
  updateFolder: vi.fn(),
}));

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const mockedFetchFolder = vi.mocked(fetchFolder);
const mockedFetchOwnedFolders = vi.mocked(fetchOwnedFolders);
const mockedUpdateFolder = vi.mocked(updateFolder);

/** テスト用のフォルダの応答。 */
function folderResponse(
  overrides: Partial<FolderResponse> = {},
): FolderResponse {
  return {
    id: 'f1',
    slug: 'notes',
    title: '勉強会',
    description: '週に一度の記録。',
    parentId: 'p',
    depth: 1,
    visibility: 'public',
    effectiveVisibility: 'public',
    isProtected: false,
    acceptSubmissions: false,
    tagLimit: null,
    ownerUserId: 'u1',
    ownerProvider: 'github',
    aliases: [],
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  } as FolderResponse;
}

/** 自分のフォルダの一覧 (親だけを使う)。 */
const OWNED = [
  {
    id: 'p',
    title: '親フォルダ',
    effectiveVisibility: 'unlisted',
    visibility: 'unlisted',
    parentId: null,
  },
] as unknown as FolderListItem[];

describe('フォルダの設定の画面(`FolderSettingsPanel`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let props: FolderSettingsPanelProps;

  /** 画面を描画し、読み込みまで待つ。 */
  async function render(overrides: Partial<FolderSettingsPanelProps> = {}) {
    props = { ...props, ...overrides };
    await act(async () => {
      root.render(<FolderSettingsPanel {...props} />);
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

  /** 入力欄へ値を入れる。 */
  async function type(selector: string, value: string) {
    const input = find<HTMLInputElement | HTMLTextAreaElement>(selector);
    const prototype =
      input instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
    await act(async () => {
      setter?.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  /** 保存のフォームを送信する。 */
  async function submit() {
    await act(async () => {
      find('form').dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }),
      );
    });
  }

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    props = { slug: 'notes', apiBaseUrl: 'http://api.test', onSaved: vi.fn() };
    mockedFetchFolder.mockReset();
    mockedFetchOwnedFolders.mockReset();
    mockedUpdateFolder.mockReset();
    mockedFetchFolder.mockResolvedValue({
      data: folderResponse(),
    } as never);
    mockedFetchOwnedFolders.mockResolvedValue(OWNED);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('今の値を入力欄に出し、変更が無い間は保存と元に戻すを押せない。', async () => {
    await render();
    expect(find<HTMLInputElement>('#folder-settings-title').value).toBe(
      '勉強会',
    );
    expect(
      find<HTMLTextAreaElement>('#folder-settings-description').value,
    ).toBe('週に一度の記録。');
    expect(find<HTMLInputElement>('input[value="public"]').checked).toBe(true);
    expect(container.textContent).toContain('変更はありません。');
    expect(button('変更を保存').disabled).toBe(true);
    expect(button('元に戻す').disabled).toBe(true);
    expect(mockedFetchFolder).toHaveBeenCalledWith({
      slug: 'notes',
      baseUrl: 'http://api.test',
    });
  });

  it('変えた項目だけを保存し、成功を知らせて、更新後のフォルダを渡す。', async () => {
    const updated = folderResponse({ title: '読書会' });
    mockedUpdateFolder.mockResolvedValue(updated);
    await render();
    await type('#folder-settings-title', '読書会');
    expect(container.textContent).toContain('保存していない変更があります。');
    await submit();
    expect(mockedUpdateFolder).toHaveBeenCalledWith(
      'notes',
      { title: '読書会' },
      'http://api.test',
    );
    expect(container.textContent).toContain('保存しました。');
    expect(props.onSaved).toHaveBeenCalledWith(updated);
    expect(button('変更を保存').disabled).toBe(true);
  });

  it('名前が空のまま保存すると、誤りを出し、保存を呼ばない。入力を直すと誤りを消す。', async () => {
    await render();
    await type('#folder-settings-title', '  ');
    await submit();
    expect(container.textContent).toContain('フォルダ名は必須です。');
    expect(mockedUpdateFolder).not.toHaveBeenCalled();
    await type('#folder-settings-title', '勉強会 2');
    expect(container.textContent).not.toContain('フォルダ名は必須です。');
  });

  it('保護へ変えると、パスコード欄を出し、パスコードが短いと誤りにする。', async () => {
    mockedUpdateFolder.mockResolvedValue(
      folderResponse({ visibility: 'protected' }),
    );
    await render();
    expect(container.querySelector('#folder-settings-passcode')).toBeNull();
    await act(async () =>
      find<HTMLInputElement>('input[value="protected"]').click(),
    );
    await type('#folder-settings-passcode', 'abc');
    await submit();
    expect(container.textContent).toContain('パスコードは 4〜32 文字');
    expect(mockedUpdateFolder).not.toHaveBeenCalled();
    await type('#folder-settings-passcode', 'letmein1');
    await submit();
    expect(mockedUpdateFolder).toHaveBeenCalledWith(
      'notes',
      { visibility: 'protected', passcode: 'letmein1' },
      'http://api.test',
    );
  });

  it('親の公開範囲が厳しいときは、実効の公開範囲と、緩くならない旨を出す。', async () => {
    await render();
    expect(container.textContent).toContain('実効の公開範囲: 限定公開');
    expect(container.textContent).toContain(
      '親「親フォルダ」の公開範囲が限定公開のため、これより緩くはなりません。',
    );
  });

  it('最上位のフォルダでは、親の注記を出さない。', async () => {
    mockedFetchFolder.mockResolvedValue({
      data: folderResponse({ parentId: null }),
    } as never);
    await render();
    expect(container.textContent).toContain('実効の公開範囲: 全体公開');
    expect(container.textContent).not.toContain('これより緩くはなりません');
  });

  it('投稿の受け付けとタグの上限を変えて保存する。タグの上限は空で既定に戻す。', async () => {
    mockedFetchFolder.mockResolvedValue({
      data: folderResponse({ tagLimit: 30 }),
    } as never);
    mockedUpdateFolder.mockResolvedValue(folderResponse());
    await render();
    expect(find<HTMLInputElement>('#folder-settings-tag-limit').value).toBe(
      '30',
    );
    await act(async () =>
      find<HTMLInputElement>('input[type="checkbox"]').click(),
    );
    await type('#folder-settings-tag-limit', '');
    await submit();
    expect(mockedUpdateFolder).toHaveBeenCalledWith(
      'notes',
      { acceptSubmissions: true, tagLimit: null },
      'http://api.test',
    );
  });

  it('タグの上限が数字でないときは、誤りを出す。', async () => {
    await render();
    await type('#folder-settings-tag-limit', 'abc');
    await submit();
    expect(container.textContent).toContain(
      'タグの上限は、数字で入力してください。',
    );
    expect(mockedUpdateFolder).not.toHaveBeenCalled();
  });

  it('元に戻すで、入力を今の値へ戻し、誤りの表示を消す。', async () => {
    await render();
    await type('#folder-settings-title', '');
    await submit();
    expect(container.textContent).toContain('フォルダ名は必須です。');
    await act(async () => button('元に戻す').click());
    expect(find<HTMLInputElement>('#folder-settings-title').value).toBe(
      '勉強会',
    );
    expect(container.textContent).not.toContain('フォルダ名は必須です。');
    expect(container.textContent).toContain('変更はありません。');
  });

  it('保存に失敗したときは、理由を出し、入力を残して、もう一度保存できる。', async () => {
    mockedUpdateFolder.mockRejectedValue(
      new ApiError('この URL はすでに使われています。', 409),
    );
    await render();
    await type('#folder-settings-title', '読書会');
    await submit();
    expect(container.textContent).toContain(
      'この URL はすでに使われています。',
    );
    expect(props.onSaved).not.toHaveBeenCalled();
    expect(find<HTMLInputElement>('#folder-settings-title').value).toBe(
      '読書会',
    );
    expect(button('変更を保存').disabled).toBe(false);
  });

  it('読み込みに失敗したときは、理由と再読み込みを出し、取り直せる。', async () => {
    mockedFetchFolder.mockRejectedValueOnce(
      new ApiError('設定の読み込みに失敗しました。', 500),
    );
    await render();
    expect(container.textContent).toContain('設定の読み込みに失敗しました。');
    await act(async () => button('もう一度読み込む').click());
    expect(find<HTMLInputElement>('#folder-settings-title').value).toBe(
      '勉強会',
    );
  });

  it('別のフォルダへ切り替わると、前の入力を消して、そのフォルダを読み込む。', async () => {
    await render();
    await type('#folder-settings-title', '編集中');
    mockedFetchFolder.mockResolvedValue({
      data: folderResponse({ id: 'f2', slug: 'other', title: '別のフォルダ' }),
    } as never);
    await render({ slug: 'other' });
    expect(find<HTMLInputElement>('#folder-settings-title').value).toBe(
      '別のフォルダ',
    );
    expect(container.textContent).toContain('変更はありません。');
    expect(mockedFetchFolder).toHaveBeenLastCalledWith({
      slug: 'other',
      baseUrl: 'http://api.test',
    });
  });

  it('保存中は、二重に保存しない。', async () => {
    mockedUpdateFolder.mockReturnValue(new Promise(() => {}));
    await render();
    await type('#folder-settings-title', '読書会');
    await submit();
    await submit();
    expect(mockedUpdateFolder).toHaveBeenCalledTimes(1);
    expect(find<HTMLInputElement>('#folder-settings-title').disabled).toBe(
      true,
    );
  });
});
