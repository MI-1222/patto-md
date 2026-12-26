// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { FolderListItem, FolderResponse } from '@patto-md/shared';
import { ApiError, fetchFolder } from '../../../../lib/api/client';
import {
  addFolderAlias,
  deleteFolder,
  fetchOwnedFolders,
  removeFolderAlias,
  updateFolder,
} from '../../../../lib/api/folderAdmin';
import {
  FolderSettingsPanel,
  type FolderSettingsPanelProps,
} from '../FolderSettingsPanel';

vi.mock('../../../../lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../lib/api/client')>()),
  fetchFolder: vi.fn(),
}));
vi.mock('../../../../lib/api/folderAdmin', () => ({
  addFolderAlias: vi.fn(),
  deleteFolder: vi.fn(),
  fetchOwnedFolders: vi.fn(),
  removeFolderAlias: vi.fn(),
  removeFolderTag: vi.fn(),
  updateFolder: vi.fn(),
}));
// タグの管理の件数は、実際の API に接続させず、タグを 1 件 (rust) だけ含む一覧を返す。
vi.mock('../../../../lib/api', () => ({
  fetchTagCounts: vi.fn(async () => ({
    data: { items: [{ tag: 'rust', count: 3 }], basis: 'all' },
    cacheControl: null,
  })),
}));

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const mockedFetchFolder = vi.mocked(fetchFolder);
const mockedFetchOwnedFolders = vi.mocked(fetchOwnedFolders);
const mockedUpdateFolder = vi.mocked(updateFolder);
const mockedAddAlias = vi.mocked(addFolderAlias);
const mockedRemoveAlias = vi.mocked(removeFolderAlias);
const mockedDeleteFolder = vi.mocked(deleteFolder);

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
    slug: 'parent-slug',
    title: '親フォルダ',
    effectiveVisibility: 'unlisted',
    visibility: 'public',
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
      // 呼び出し側と同じく、フォルダが変わると作り直す。
      root.render(<FolderSettingsPanel key={props.slug} {...props} />);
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
    props = {
      slug: 'notes',
      apiBaseUrl: 'http://api.test',
      onSaved: vi.fn(),
      onDeleted: vi.fn(),
    };
    mockedFetchFolder.mockReset();
    mockedFetchOwnedFolders.mockReset();
    mockedUpdateFolder.mockReset();
    mockedAddAlias.mockReset();
    mockedRemoveAlias.mockReset();
    mockedDeleteFolder.mockReset();
    mockedFetchFolder.mockResolvedValue({
      data: folderResponse(),
    } as never);
    mockedFetchOwnedFolders.mockResolvedValue(OWNED);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('タグの節に、タグの管理 (使用中の種類と、タグの削除) を出す。', async () => {
    await render();

    const section = container.querySelector(
      '#folder-settings-tags',
    )!.parentElement!;
    expect(section.textContent).toContain('タグの管理');
    expect(section.querySelector('[role="progressbar"]')).not.toBeNull();
    expect(
      section.querySelector('button[aria-label="タグ「rust」を削除"]'),
    ).not.toBeNull();
  });

  describe('場所の節', () => {
    const locationSection = () =>
      container.querySelector('#folder-settings-location')!.parentElement!;

    it('親のフォルダの名前、リンク、実効の公開範囲を示す。', async () => {
      await render();

      const link = locationSection().querySelector('a')!;
      expect(link.textContent).toBe('親フォルダ');
      expect(link.getAttribute('href')).toBe('/f/parent-slug');
      expect(locationSection().textContent).toContain(
        '実効の公開範囲: 限定公開',
      );
    });

    it('最上位のフォルダは、親が無い旨を示す。', async () => {
      mockedFetchFolder.mockResolvedValue({
        data: folderResponse({ parentId: null }),
      } as never);
      await render();

      expect(locationSection().textContent).toContain('最上位のフォルダです。');
      expect(locationSection().querySelector('a')).toBeNull();
    });

    it('親が自分のフォルダでないときは、親の名前を出さず、親の下にある旨を示す。', async () => {
      mockedFetchOwnedFolders.mockResolvedValue([]);
      await render();

      expect(locationSection().textContent).toContain(
        '親のフォルダの下にあります。',
      );
      expect(locationSection().querySelector('a')).toBeNull();
    });

    it('「別のフォルダへ移す」を押すと、移動の入口を呼ぶ。変更中でも、設定のフォームは送信しない。', async () => {
      const onMove = vi.fn();
      await render({ onMove });
      await type('#folder-settings-title', '読書会');
      const button = [...locationSection().querySelectorAll('button')].find(
        (element) => element.textContent === '別のフォルダへ移す',
      )!;

      await act(async () => button.click());

      expect(onMove).toHaveBeenCalledTimes(1);
      expect(mockedUpdateFolder).not.toHaveBeenCalled();
    });

    it('移動の入口があるときは、URL が変わらない旨と、未保存の変更が破棄される旨を示す。', async () => {
      await render({ onMove: vi.fn() });

      expect(locationSection().textContent).toContain(
        '移してもURLは変わりません。',
      );
      expect(locationSection().textContent).toContain(
        '保存していない変更は、移した後に破棄されます。',
      );
    });

    it('移動の入口が渡されないときは、ボタンも注記も出さない。', async () => {
      await render();

      expect(locationSection().querySelector('button')).toBeNull();
      expect(locationSection().textContent).not.toContain('移しても');
    });
  });

  describe('保存していない変更の通知', () => {
    it('入力を変えると変更ありを、元へ戻すと変更なしを知らせる。', async () => {
      const onDirtyChange = vi.fn();
      await render({ onDirtyChange });
      expect(onDirtyChange).not.toHaveBeenCalled();

      await type('#folder-settings-title', '読書会');
      expect(onDirtyChange).toHaveBeenLastCalledWith(true);

      await type('#folder-settings-title', '勉強会');
      expect(onDirtyChange).toHaveBeenLastCalledWith(false);

      // 保存できない入力も、保存していない変更として扱う。
      await type('#folder-settings-title', '');
      expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    });

    it('「元に戻す」と保存の成功でも、変更なしを知らせる。', async () => {
      mockedUpdateFolder.mockResolvedValue(folderResponse({ title: '読書会' }));
      const onDirtyChange = vi.fn();
      /** 保存の完了を親へ伝える時点の、最後の通知。 */
      let dirtyAtSaved: unknown;
      const onSaved = vi.fn(() => {
        dirtyAtSaved = onDirtyChange.mock.lastCall?.[0];
      });
      await render({ onDirtyChange, onSaved });

      await type('#folder-settings-title', '読書会');
      await act(async () => button('元に戻す').click());
      expect(onDirtyChange).toHaveBeenLastCalledWith(false);

      await type('#folder-settings-title', '読書会');
      await submit();
      expect(onSaved).toHaveBeenCalledTimes(1);
      expect(dirtyAtSaved).toBe(false);
    });

    it('取り外されるときは、変更なしとして知らせる。', async () => {
      const onDirtyChange = vi.fn();
      await render({ onDirtyChange });
      await type('#folder-settings-title', '読書会');

      await act(async () => root.render(<div />));

      expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    });
  });

  it('設定したタグの上限を、タグの管理のメーターに渡す。', async () => {
    mockedFetchFolder.mockResolvedValue({
      data: folderResponse({ tagLimit: 5 }),
    } as never);
    await render();

    const meter = container.querySelector('[role="progressbar"]')!;
    expect(meter.getAttribute('aria-valuemax')).toBe('5');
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
    // 保存の後は、続けて編集できる。
    expect(
      container.querySelector<HTMLInputElement>('#folder-settings-title')!
        .disabled,
    ).toBe(false);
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
    expect(container.textContent).toContain('パスコードは 8〜32 文字');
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
      new ApiError('このURLはすでに使われています。', 409),
    );
    await render();
    await type('#folder-settings-title', '読書会');
    await submit();
    expect(container.textContent).toContain('このURLはすでに使われています。');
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
    await act(async () => button('再試行').click());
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

  it('URL を変えて保存すると、slug を送る。ランダム生成で形式に合う URL が入る。', async () => {
    mockedUpdateFolder.mockResolvedValue(folderResponse({ slug: 'renamed' }));
    await render();
    expect(find<HTMLInputElement>('#folder-settings-slug').value).toBe('notes');
    await type('#folder-settings-slug', 'Renamed');
    await submit();
    expect(mockedUpdateFolder).toHaveBeenCalledWith(
      'notes',
      { slug: 'renamed' },
      'http://api.test',
    );
    await act(async () => button('ランダム生成').click());
    expect(
      /^[a-z0-9]+$/.test(find<HTMLInputElement>('#folder-settings-slug').value),
    ).toBe(true);
    expect(container.textContent).toContain('保存していない変更があります。');
  });

  it('URL が予約語のときは、誤りを出して保存を呼ばない。', async () => {
    await render();
    await type('#folder-settings-slug', 'api');
    await submit();
    expect(container.textContent).toContain('予約されているため');
    expect(mockedUpdateFolder).not.toHaveBeenCalled();
  });

  it('別名の一覧と件数を出し、別名を追加すると、一覧を更新して入力を空にする。', async () => {
    mockedFetchFolder.mockResolvedValue({
      data: folderResponse({ aliases: ['old-notes'] }),
    } as never);
    mockedAddAlias.mockResolvedValue(
      folderResponse({ aliases: ['old-notes', 'memo'] }),
    );
    await render();
    expect(container.textContent).toContain('別名 (1 / 5)');
    expect(container.textContent).toContain('/f/old-notes');
    await type('#folder-settings-alias', ' Memo ');
    await act(async () => button('追加').click());
    expect(mockedAddAlias).toHaveBeenCalledWith(
      'notes',
      'memo',
      'http://api.test',
    );
    expect(container.textContent).toContain('別名 (2 / 5)');
    expect(find<HTMLInputElement>('#folder-settings-alias').value).toBe('');
    expect(container.textContent).toContain('変更はありません。');
  });

  it('保存で別名が増えたら一覧に出し、入力の途中の別名は保つ。', async () => {
    mockedUpdateFolder.mockResolvedValue(
      folderResponse({ slug: 'renamed', aliases: ['notes'] }),
    );
    await render();
    expect(container.textContent).toContain('別名 (0 / 5)');
    await type('#folder-settings-alias', 'memo');
    await type('#folder-settings-slug', 'renamed');
    await submit();

    expect(container.textContent).toContain('別名 (1 / 5)');
    expect(container.textContent).toContain('/f/notes');
    expect(find<HTMLInputElement>('#folder-settings-alias').value).toBe('memo');
  });

  it('不正な別名は、通信せずに誤りを出し、入力を直すと誤りを消す。失敗は理由を出す。', async () => {
    await render();
    await type('#folder-settings-alias', 'Bad_Alias');
    await act(async () => button('追加').click());
    expect(container.textContent).toContain('小文字の英数字とハイフンだけ');
    expect(mockedAddAlias).not.toHaveBeenCalled();
    mockedAddAlias.mockRejectedValue(
      new ApiError('別名は 5 件までです。', 400),
    );
    await type('#folder-settings-alias', 'memo');
    expect(container.textContent).not.toContain('小文字の英数字とハイフンだけ');
    await act(async () => button('追加').click());
    expect(container.textContent).toContain('別名は 5 件までです。');
    expect(find<HTMLInputElement>('#folder-settings-alias').value).toBe('memo');
  });

  it('別名が上限に達していると、追加を押せず、案内を出す。', async () => {
    mockedFetchFolder.mockResolvedValue({
      data: folderResponse({ aliases: ['a-1', 'a-2', 'a-3', 'a-4', 'a-5'] }),
    } as never);
    await render();
    await type('#folder-settings-alias', 'memo');
    expect(button('追加').disabled).toBe(true);
    expect(container.textContent).toContain('別名は 5 件までです。');
    await act(async () => {
      find('#folder-settings-alias').dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      );
    });
    expect(mockedAddAlias).not.toHaveBeenCalled();
  });

  it('Enter で別名を追加する。空の入力と、日本語の変換中の Enter では追加しない。', async () => {
    mockedAddAlias.mockResolvedValue(folderResponse({ aliases: ['memo'] }));
    await render();
    const press = async (init: KeyboardEventInit) =>
      act(async () => {
        find('#folder-settings-alias').dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'Enter',
            bubbles: true,
            ...init,
          }),
        );
      });
    await press({});
    expect(mockedAddAlias).not.toHaveBeenCalled();
    await type('#folder-settings-alias', 'memo');
    await press({ isComposing: true });
    expect(mockedAddAlias).not.toHaveBeenCalled();
    await press({});
    expect(mockedAddAlias).toHaveBeenCalledTimes(1);
    expect(mockedUpdateFolder).not.toHaveBeenCalled();
  });

  it('別名の操作中は、追加も削除も重ねて実行しない。', async () => {
    mockedFetchFolder.mockResolvedValue({
      data: folderResponse({ aliases: ['old-notes'] }),
    } as never);
    mockedAddAlias.mockReturnValue(new Promise(() => {}));
    await render();
    await type('#folder-settings-alias', 'memo');
    await act(async () => button('追加').click());
    await act(async () => button('追加').click());
    expect(mockedAddAlias).toHaveBeenCalledTimes(1);
    await act(async () => button('削除').click());
    expect(mockedRemoveAlias).not.toHaveBeenCalled();
  });

  it('別名を削除すると、一覧を更新する。失敗したときは理由を出して一覧を保つ。', async () => {
    mockedFetchFolder.mockResolvedValue({
      data: folderResponse({ aliases: ['old-notes', 'memo'] }),
    } as never);
    mockedRemoveAlias
      .mockRejectedValueOnce(new ApiError('削除に失敗。', 500))
      .mockResolvedValueOnce(folderResponse({ aliases: ['memo'] }));
    await render();
    await act(async () => button('削除').click());
    expect(container.textContent).toContain('削除に失敗。');
    expect(container.textContent).toContain('別名 (2 / 5)');
    await act(async () => button('削除').click());
    expect(mockedRemoveAlias).toHaveBeenLastCalledWith(
      'notes',
      'old-notes',
      'http://api.test',
    );
    expect(container.textContent).toContain('別名 (1 / 5)');
    expect(container.textContent).not.toContain('/f/old-notes');
  });

  it('削除は、確認を挟み、実行すると親の slug を渡す。', async () => {
    mockedDeleteFolder.mockResolvedValue({ success: true, id: 'f1' });
    await render();
    await act(async () => button('このフォルダを削除').click());
    expect(mockedDeleteFolder).not.toHaveBeenCalled();
    expect(container.textContent).toContain('「勉強会」を削除します。');
    await act(async () => button('削除しない').click());
    expect(container.textContent).not.toContain('を削除します。');
    await act(async () => button('このフォルダを削除').click());
    await act(async () => button('削除する').click());
    expect(mockedDeleteFolder).toHaveBeenCalledWith('notes', 'http://api.test');
    expect(props.onDeleted).toHaveBeenCalledWith('parent-slug');
  });

  it('削除の確認には、編集中の名前ではなく、保存済みの名前を出す。', async () => {
    await render();
    await type('#folder-settings-title', '編集中の名前');
    await act(async () => button('このフォルダを削除').click());
    expect(container.textContent).toContain('「勉強会」を削除します。');
    expect(container.textContent).not.toContain('「編集中の名前」を削除');
  });

  it('保存中は削除を実行できず、削除中は保存と元に戻すを押せない。', async () => {
    mockedUpdateFolder.mockReturnValue(new Promise(() => {}));
    mockedDeleteFolder.mockReturnValue(new Promise(() => {}));
    await render();
    await act(async () => button('このフォルダを削除').click());
    await type('#folder-settings-title', '読書会');
    await submit();
    expect(button('削除する').disabled).toBe(true);

    act(() => root.unmount());
    root = createRoot(container);
    await render();
    await type('#folder-settings-title', '読書会');
    await act(async () => button('このフォルダを削除').click());
    await act(async () => button('削除する').click());
    expect(button('変更を保存').disabled).toBe(true);
    expect(button('元に戻す').disabled).toBe(true);
    await submit();
    expect(mockedUpdateFolder).toHaveBeenCalledTimes(1);
  });

  it('最上位のフォルダを削除すると、親の slug は null で渡す。', async () => {
    mockedFetchFolder.mockResolvedValue({
      data: folderResponse({ parentId: null }),
    } as never);
    mockedDeleteFolder.mockResolvedValue({ success: true, id: 'f1' });
    await render();
    await act(async () => button('このフォルダを削除').click());
    await act(async () => button('削除する').click());
    expect(props.onDeleted).toHaveBeenCalledWith(null);
  });

  it('削除に失敗したときは、理由を出し、確認を残して、もう一度実行できる。', async () => {
    mockedDeleteFolder.mockRejectedValue(
      new ApiError('子フォルダが残っているため、削除できません。', 409),
    );
    await render();
    await act(async () => button('このフォルダを削除').click());
    await act(async () => button('削除する').click());
    expect(container.textContent).toContain(
      '子フォルダが残っているため、削除できません。',
    );
    expect(props.onDeleted).not.toHaveBeenCalled();
    expect(button('削除する').disabled).toBe(false);

    mockedDeleteFolder.mockResolvedValue({ success: true, id: 'f1' });
    await act(async () => button('削除する').click());
    expect(mockedDeleteFolder).toHaveBeenCalledTimes(2);
    expect(props.onDeleted).toHaveBeenCalledWith('parent-slug');
  });

  it('削除しないを選ぶと、削除の誤りの表示を消す。保存中は、削除の確認を開けない。', async () => {
    mockedDeleteFolder.mockRejectedValue(
      new ApiError('文書が残っているため拒否しました。', 409),
    );
    await render();
    await act(async () => button('このフォルダを削除').click());
    await act(async () => button('削除する').click());
    expect(container.textContent).toContain(
      '文書が残っているため拒否しました。',
    );
    await act(async () => button('削除しない').click());
    expect(container.textContent).not.toContain(
      '文書が残っているため拒否しました。',
    );

    mockedUpdateFolder.mockReturnValue(new Promise(() => {}));
    await type('#folder-settings-title', '読書会');
    await submit();
    expect(button('このフォルダを削除').disabled).toBe(true);
  });

  it('削除の実行中は、重ねて削除しない。', async () => {
    mockedDeleteFolder.mockReturnValue(new Promise(() => {}));
    await render();
    await act(async () => button('このフォルダを削除').click());
    await act(async () => button('削除する').click());
    await act(async () => button('削除しています。').click());
    expect(mockedDeleteFolder).toHaveBeenCalledTimes(1);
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

  describe('操作の後のフォーカス', () => {
    it('項目に誤りがあれば、並び順で最初の誤りの欄へ移す。', async () => {
      await render();
      await type('#folder-settings-tag-limit', 'abc');
      await type('#folder-settings-title', '');
      button('変更を保存').focus();
      await submit();
      expect(document.activeElement).toBe(find('#folder-settings-title'));

      await type('#folder-settings-title', '読書会');
      button('変更を保存').focus();
      await submit();
      expect(document.activeElement).toBe(find('#folder-settings-tag-limit'));
      expect(mockedUpdateFolder).not.toHaveBeenCalled();
    });

    it('保存に失敗したら、「変更を保存」へ戻す。', async () => {
      mockedUpdateFolder.mockRejectedValue(new ApiError('失敗。', 500));
      await render();
      await type('#folder-settings-title', '読書会');
      button('変更を保存').focus();
      await submit();
      expect(document.activeElement).toBe(button('変更を保存'));
    });

    it('別名を追加した後と削除した後は、別名の欄へ移す。', async () => {
      mockedAddAlias.mockResolvedValue(folderResponse({ aliases: ['memo'] }));
      mockedRemoveAlias.mockResolvedValue(folderResponse());
      await render();
      await type('#folder-settings-alias', 'memo');
      button('追加').focus();
      await act(async () => button('追加').click());
      expect(document.activeElement).toBe(find('#folder-settings-alias'));

      const remove = find('button[aria-label="別名 memo を削除"]');
      remove.focus();
      await act(async () => remove.click());
      expect(document.activeElement).toBe(find('#folder-settings-alias'));
    });

    it('フォルダの削除に失敗したら「削除する」へ、やめたら「このフォルダを削除」へ移す。', async () => {
      mockedDeleteFolder.mockRejectedValue(new ApiError('失敗。', 500));
      await render();
      await act(async () => button('このフォルダを削除').click());
      button('削除する').focus();
      await act(async () => button('削除する').click());
      expect(document.activeElement).toBe(button('削除する'));

      button('削除しない').focus();
      await act(async () => button('削除しない').click());
      expect(document.activeElement).toBe(button('このフォルダを削除'));
    });
  });

  it('中身が残っていて削除を断られたら、期限切れの文書が残る場合があることと、マイ文書へのリンクを出す。', async () => {
    const link = () => container.querySelector('a[href^="/documents"]');
    mockedDeleteFolder
      .mockRejectedValueOnce(new ApiError('文書が残っています。', 409))
      .mockRejectedValueOnce(new ApiError('失敗。', 500));
    await render();
    await act(async () => button('このフォルダを削除').click());
    expect(link()).toBeNull();

    await act(async () => button('削除する').click());
    expect(link()?.getAttribute('href')).toBe('/documents?mine=1&folder=notes');
    expect(container.textContent).toContain(
      '一覧に出ないまま残っている場合があります',
    );

    // 中身とは関係のない失敗では出さない。
    await act(async () => button('削除する').click());
    expect(link()).toBeNull();
  });
});
