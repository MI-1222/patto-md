// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { PublishDestinationFields } from '../PublishDestinationFields';
import type { PublishDestinationState } from '../usePublishDestination';
import { parseTagInput } from '../../../lib/publish/destination';

/** タグの候補の取得に渡された、範囲と接続先。 */
const useTagCandidatesMock = vi.fn();
vi.mock('../../tags/useTagCandidates', () => ({
  useTagCandidates: (scope: unknown, apiBaseUrl: unknown) => {
    useTagCandidatesMock(scope, apiBaseUrl);
    return { tags: ['設計', '運用'], request: vi.fn() };
  },
}));

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** 既定の状態を作る。 */
function createState(
  overrides: Partial<PublishDestinationState> = {},
): PublishDestinationState {
  return {
    ownedFolders: [],
    ownedStatus: 'idle',
    extraFolder: null,
    selectedFolderId: '',
    selectedFolder: null,
    selectFolder: vi.fn(),
    addCreatedFolder: vi.fn(),
    referenceInput: '',
    setReferenceInput: vi.fn(),
    addReference: vi.fn(async () => {}),
    isResolvingReference: false,
    referenceError: null,
    tagsText: '',
    setTagsText: vi.fn(),
    tagResult: { tags: [], error: null },
    folderId: undefined,
    isFolderProtected: false,
    tags: [],
    isPending: false,
    isValid: true,
    ...overrides,
  };
}

describe('投稿先の入力欄 (`PublishDestinationFields`)', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    useTagCandidatesMock.mockClear();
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

  /** 入力欄を描画する。 */
  async function render(
    destination: PublishDestinationState,
    options: {
      isSignedIn?: boolean | null;
      disabled?: boolean;
      legend?: string;
      noneLabel?: string;
      leadingOptions?: readonly { value: string; label: string }[];
      onCreateFolder?: () => void;
      apiBaseUrl?: string;
    } = {},
  ) {
    await act(async () => {
      root.render(
        <PublishDestinationFields
          destination={destination}
          isSignedIn={options.isSignedIn ?? false}
          disabled={options.disabled}
          legend={options.legend}
          noneLabel={options.noneLabel}
          leadingOptions={options.leadingOptions}
          onCreateFolder={options.onCreateFolder}
          apiBaseUrl={options.apiBaseUrl}
        />,
      );
    });
  }

  it('フォルダの選択肢に、「フォルダに入れない」と、自分のフォルダ、指定したフォルダを並べる。', async () => {
    await render(
      createState({
        ownedFolders: [
          {
            id: 'a',
            slug: 'a',
            title: '親',
            label: '親',
            isOwned: true,
            acceptSubmissions: false,
            isProtected: false,
          },
          {
            id: 'b',
            slug: 'b',
            title: '子',
            label: '親 / 子',
            isOwned: true,
            acceptSubmissions: false,
            isProtected: false,
          },
        ],
        extraFolder: {
          id: 'x',
          slug: 'x',
          title: '共有',
          label: '共有',
          isOwned: false,
          acceptSubmissions: true,
          isProtected: false,
        },
      }),
      { isSignedIn: true },
    );

    const select = container.querySelector<HTMLSelectElement>(
      '#destination-folder-select',
    );
    const options = Array.from(select!.options).map((option) => [
      option.value,
      option.textContent,
    ]);
    expect(options).toEqual([
      ['', 'フォルダに入れない'],
      ['a', '親'],
      ['b', '親 / 子'],
      ['x', '共有'],
    ]);
    const groups = Array.from(select!.querySelectorAll('optgroup')).map(
      (group) => group.label,
    );
    expect(groups).toEqual(['自分のフォルダ', '指定したフォルダ']);
  });

  it('選んだフォルダが投稿を受け付けているとき、整理・統合される場合がある旨を案内する。', async () => {
    const selectedFolder = {
      id: 'x',
      slug: 'x',
      title: '共有',
      label: '共有',
      isOwned: false,
      acceptSubmissions: true,
      isProtected: false,
    };
    await render(
      createState({
        selectedFolderId: 'x',
        selectedFolder,
        extraFolder: selectedFolder,
      }),
    );

    expect(container.textContent).toContain('投稿を受け付けています');
    expect(container.textContent).toContain('整理・統合される場合があります');
  });

  it('選んだフォルダが投稿を受け付けていないとき、案内を出さない。', async () => {
    await render(
      createState({
        selectedFolderId: 'a',
        selectedFolder: {
          id: 'a',
          slug: 'a',
          title: '自分用',
          label: '自分用',
          isOwned: true,
          acceptSubmissions: false,
          isProtected: false,
        },
      }),
    );

    expect(container.textContent).not.toContain('整理・統合');
  });

  it('未ログインでは、ログインで自分のフォルダを選べることを示す。', async () => {
    await render(createState(), { isSignedIn: false });

    expect(container.textContent).toContain(
      'ログインすると、自分のフォルダを選べます',
    );
  });

  it('フォルダの指定の誤りを示し、保護のフォルダにはフォルダのページへのリンクを付ける。', async () => {
    await render(
      createState({
        referenceError: {
          message: 'パスコードで保護されています。',
          unlockSlug: 'secret',
        },
      }),
    );

    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain('パスコードで保護されています。');
    expect(alert?.querySelector('a')?.getAttribute('href')).toBe('/f/secret');
  });

  it('タグの誤りを示し、検査を通ったタグを一覧で見せる。', async () => {
    const tagResult = parseTagInput('設計 -古い');
    await render(
      createState({ tagsText: '設計 -古い', tagResult, isValid: false }),
    );

    const input = container.querySelector<HTMLInputElement>(
      '#destination-tags-input',
    );
    expect(input?.getAttribute('aria-invalid')).toBe('true');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      '「-古い」',
    );
    expect(
      Array.from(
        container.querySelectorAll('ul[aria-label="付けるタグ"] li'),
      ).map((item) => item.textContent),
    ).toEqual(['設計']);
  });

  it('公開の処理中は、入力を止める。', async () => {
    await render(createState(), { disabled: true });

    expect(container.querySelector('fieldset')?.disabled).toBe(true);
  });

  it('入力欄の Enter で、フォルダの指定を確定する。', async () => {
    const addReference = vi.fn(async () => {});
    await render(createState({ referenceInput: 'team-notes', addReference }));

    const input = container.querySelector<HTMLInputElement>(
      '#destination-reference-input',
    );
    await act(async () => {
      input!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      );
    });

    expect(addReference).toHaveBeenCalledTimes(1);
  });

  it('見出し、「入れない」の文言、先頭の選択肢を差し替えられる。', async () => {
    await render(createState(), {
      legend: '文書の整理',
      noneLabel: 'フォルダから外す',
      leadingOptions: [{ value: '__keep__', label: '今のまま' }],
    });

    expect(container.querySelector('legend')?.textContent).toBe('文書の整理');
    const select = container.querySelector<HTMLSelectElement>(
      '#destination-folder-select',
    );
    expect(
      Array.from(select!.options).map((option) => [
        option.value,
        option.textContent,
      ]),
    ).toEqual([
      ['__keep__', '今のまま'],
      ['', 'フォルダから外す'],
    ]);
  });

  it('既定では、見出しは「投稿先 (任意)」で、先頭の選択肢は無い。', async () => {
    await render(createState());

    expect(container.querySelector('legend')?.textContent).toBe(
      '投稿先 (任意)',
    );
    const select = container.querySelector<HTMLSelectElement>(
      '#destination-folder-select',
    );
    expect(Array.from(select!.options).map((option) => option.value)).toEqual([
      '',
    ]);
  });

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

  it('タグの入力欄に打った文字列を、状態へ伝える。', async () => {
    const destination = createState();
    await render(destination);

    await typeInto(
      container.querySelector<HTMLInputElement>('#destination-tags-input')!,
      '設計 運用',
    );

    expect(destination.setTagsText).toHaveBeenCalledWith('設計 運用');
  });

  it('「ほかのフォルダ」の入力欄に打った文字列を、状態へ伝える。', async () => {
    const destination = createState();
    await render(destination);

    await typeInto(
      container.querySelector<HTMLInputElement>(
        '#destination-reference-input',
      )!,
      'team-notes',
    );

    expect(destination.setReferenceInput).toHaveBeenCalledWith('team-notes');
  });

  it('「加える」を押すと、フォルダの確認を始める。', async () => {
    const destination = createState({ referenceInput: 'team-notes' });
    await render(destination);

    const button = Array.from(container.querySelectorAll('button')).find(
      (candidate) => candidate.textContent === '加える',
    );
    await act(async () => {
      button!.click();
    });

    expect(destination.addReference).toHaveBeenCalledTimes(1);
  });

  it('フォルダの選択を変えると、選んだ値を状態へ伝える。', async () => {
    const destination = createState({
      ownedFolders: [
        {
          id: 'f1',
          slug: 'first',
          title: 'い',
          label: 'い',
          isOwned: true,
          acceptSubmissions: false,
          isProtected: false,
        },
      ],
    });
    await render(destination, { isSignedIn: true });

    const select = container.querySelector<HTMLSelectElement>(
      '#destination-folder-select',
    )!;
    await act(async () => {
      select.value = 'f1';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });

    expect(destination.selectFolder).toHaveBeenCalledWith('f1');
  });

  it('日本語入力の変換を確定する Enter では、フォルダの確認を始めない。', async () => {
    const destination = createState({ referenceInput: 'team-notes' });
    await render(destination);
    const input = container.querySelector<HTMLInputElement>(
      '#destination-reference-input',
    )!;

    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          bubbles: true,
          isComposing: true,
        }),
      );
    });
    expect(destination.addReference).not.toHaveBeenCalled();

    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      );
    });
    expect(destination.addReference).toHaveBeenCalledTimes(1);
  });

  describe('新しいフォルダ', () => {
    /** 「新しいフォルダ」のボタンを返す。 */
    const createButton = () =>
      Array.from(container.querySelectorAll('button')).find(
        (button) => button.textContent === '＋ 新しいフォルダ',
      );

    it('ログイン中で onCreateFolder を渡したときだけ出し、押すと呼ぶ。', async () => {
      const onCreateFolder = vi.fn();
      await render(createState(), { isSignedIn: true, onCreateFolder });

      await act(async () => {
        createButton()?.click();
      });

      expect(onCreateFolder).toHaveBeenCalledTimes(1);
    });

    it('未ログインと、onCreateFolder を渡さない場合は出さない。', async () => {
      await render(createState(), {
        isSignedIn: false,
        onCreateFolder: vi.fn(),
      });
      expect(createButton()).toBeUndefined();

      await render(createState(), { isSignedIn: true });
      expect(createButton()).toBeUndefined();
    });

    it('自分のフォルダの読み込みに失敗していても出す。', async () => {
      await render(createState({ ownedStatus: 'error' }), {
        isSignedIn: true,
        onCreateFolder: vi.fn(),
      });

      expect(createButton()).toBeDefined();
    });
  });
  describe('タグの候補の範囲', () => {
    const folder = {
      id: 'f1',
      slug: 'team-notes',
      title: 'チームのメモ',
      label: 'チームのメモ',
      isOwned: true,
      acceptSubmissions: false,
      isProtected: false,
    };

    /** 最後に渡された範囲。 */
    function lastScope() {
      return useTagCandidatesMock.mock.calls.at(-1)?.[0];
    }

    it('フォルダを選んでいるときは、そのフォルダ (子孫を含む) のタグにする。', async () => {
      await render(
        createState({
          ownedFolders: [folder],
          selectedFolderId: 'f1',
          selectedFolder: folder,
        }),
        { isSignedIn: true },
      );

      expect(lastScope()).toEqual({ folder: 'team-notes', descendants: true });
    });

    it('フォルダを選んでおらず、ログイン中のときは、自分の文書のタグにする。', async () => {
      await render(createState(), { isSignedIn: true });

      expect(lastScope()).toEqual({ mine: true });
    });

    it('未ログインのときと、ログインの確認前は、公開の一覧のタグにする。', async () => {
      await render(createState(), { isSignedIn: false });
      expect(lastScope()).toEqual({ mine: false });

      await render(createState(), { isSignedIn: null });
      expect(lastScope()).toEqual({ mine: false });
    });

    it('接続先の API を、候補の取得へ引き継ぐ。', async () => {
      await render(createState(), { apiBaseUrl: 'https://api.example.test' });

      expect(useTagCandidatesMock.mock.calls.at(-1)?.[1]).toBe(
        'https://api.example.test',
      );
    });

    it('取得した候補を、タグの入力欄の提案に使う。', async () => {
      await render(createState({ tagsText: '設' }));
      const input = container.querySelector<HTMLInputElement>(
        '#destination-tags-input',
      )!;
      await act(async () => {
        input.focus();
        input.setSelectionRange(1, 1);
        input.dispatchEvent(new Event('focusin', { bubbles: true }));
      });

      expect(
        Array.from(container.querySelectorAll('[role="option"]')).map(
          (option) => option.textContent,
        ),
      ).toEqual(['設計']);
    });
  });
});
