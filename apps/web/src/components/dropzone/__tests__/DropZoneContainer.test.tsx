// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { AuthUser } from '@patto-md/shared';
import {
  ApiError,
  fetchCurrentUser,
  fetchFolder,
} from '../../../lib/api/client';
import { DropZoneContainer } from '../DropZoneContainer';

vi.mock('../../turnstile', () => ({
  TurnstileWidget: () => null,
}));

// ログインの状態は API に問い合わせず、テストごとに決める。既定は未ログイン。
vi.mock('../../../lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/api/client')>()),
  fetchCurrentUser: vi.fn(async () => null),
  fetchSiteConfig: vi.fn(async () => ({
    allowAnonymousUpload: true,
    editProtectedFolders: null,
  })),
  fetchFolder: vi.fn(),
}));

// 自分のフォルダの取得は、実際の API に接続させず、空の一覧を返す。
vi.mock('../../../lib/api/folderAdmin', () => ({
  fetchOwnedFolders: vi.fn(async () => []),
}));

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** フォルダの中の相対パスを持つファイルを作る。 */
function createFile(relativePath: string, content: string, type: string) {
  const file = new File([content], relativePath.split('/').pop()!, { type });
  Object.defineProperty(file, 'webkitRelativePath', { value: relativePath });
  return file;
}

describe('DropZoneContainer 同名のファイルの候補の選択', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    vi.spyOn(URL, 'createObjectURL').mockImplementation(
      (blob) => `blob:${(blob as File).name}`,
    );
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  /** 最初のドロップゾーンのファイル選択で、指定のファイルを選ぶ。 */
  const selectFiles = async (files: File[]) => {
    const input = container.querySelector<HTMLInputElement>(
      'input[aria-label="Markdownまたは添付ファイルを選択"]',
    );
    expect(input).not.toBeNull();
    Object.defineProperty(input!, 'files', {
      configurable: true,
      value: files,
    });
    await act(async () => {
      input!.dispatchEvent(new Event('change', { bubbles: true }));
    });
  };

  /** 指定の文字列のボタンを押す。 */
  const clickButton = async (
    predicate: (button: HTMLButtonElement) => boolean,
  ) => {
    const button = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button'),
    ).find(predicate);
    expect(button).toBeDefined();
    await act(async () => {
      button!.click();
    });
  };

  /** 照合が終わり、指定の状態になるまで待つ。 */
  const waitForText = (text: string, expected = true) =>
    vi.waitFor(() => {
      expect(container.textContent?.includes(text)).toBe(expected);
    });

  /** 添付の一覧で、指定の相対パスの行を返す。 */
  const findAssetRow = (relativePath: string) =>
    Array.from(container.querySelectorAll('p')).find(
      (element) => element.textContent === relativePath,
    )?.parentElement?.parentElement ?? null;

  /** 同名の画像が 2 つあるフォルダを選ぶ。 */
  const selectAmbiguousFolder = (markdownName: string) =>
    selectFiles([
      createFile(
        `notes/${markdownName}`,
        '![図](image.png)\n',
        'text/markdown',
      ),
      createFile('notes/a/image.png', 'a', 'image/png'),
      createFile('notes/b/image.png', 'b', 'image/png'),
    ]);

  /** 「受け付けた内容」の見出しにフォーカスがあることを確かめる。 */
  const expectHeadingFocused = () =>
    expect(document.activeElement?.textContent).toBe('受け付けた内容');

  /** 指定の名前のボタンに、フォーカスを置いてから押す。 */
  const focusAndClick = async (name: string) => {
    const button = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button'),
    ).find(
      (candidate) =>
        (candidate.getAttribute('aria-label') ?? candidate.textContent) ===
        name,
    )!;
    button.focus();
    await act(async () => button.click());
  };

  it('ファイルの選択、添付を外す操作、選び直しの後に、次に見せる要素へフォーカスを移す。', async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    await selectFiles([
      createFile('notes/doc.md', '# 文書\n', 'text/markdown'),
      createFile('notes/a.png', 'a', 'image/png'),
      createFile('notes/b.png', 'b', 'image/png'),
    ]);
    expectHeadingFocused();

    await focusAndClick('notes/a.png を外す');
    expect(document.activeElement?.getAttribute('aria-label')).toBe(
      'notes/b.png を外す',
    );
    await focusAndClick('notes/b.png を外す');
    expectHeadingFocused();

    await focusAndClick('選び直す');
    expect(document.activeElement).toBe(
      container.querySelector(
        'input[aria-label="Markdownまたは添付ファイルを選択"]',
      )!.parentElement,
    );
  });

  it('候補を選ぶと解決してモーダルを閉じ、一覧に選んだことを示し、選び直すと未解決に戻る。', async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    await selectAmbiguousFolder('doc.md');
    await waitForText('未解決の画像が 1 件あります。');

    await clickButton((button) => button.textContent === '不足画像を追加する');
    expect(container.querySelector('[role="dialog"]')).not.toBeNull();

    await clickButton(
      (button) =>
        button.getAttribute('aria-label') ===
        'notes/image.png の画像に notes/b/image.png を使う',
    );
    await waitForText('未解決の画像が 1 件あります。', false);

    expect(container.querySelector('[role="dialog"]')).toBeNull();
    // 開いたボタンも消えるため、見出しへ移す。
    expectHeadingFocused();
    expect(
      findAssetRow('notes/b/image.png')?.querySelector('[data-match]')
        ?.textContent,
    ).toBe('候補から選択 (本文の参照: notes/image.png)');
    expect(
      findAssetRow('notes/a/image.png')?.querySelector('[data-match]'),
    ).toBeNull();

    await clickButton((button) => button.textContent === '候補を選び直す');
    await waitForText('未解決の画像が 1 件あります。');
  });

  it('「選び直す」で全体を選び直した場合も、前の文書で選んだ候補を使わない。', async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    await selectAmbiguousFolder('doc.md');
    await waitForText('未解決の画像が 1 件あります。');
    await clickButton((button) => button.textContent === '不足画像を追加する');
    await clickButton(
      (button) =>
        button.getAttribute('aria-label') ===
        'notes/image.png の画像に notes/b/image.png を使う',
    );
    await waitForText('未解決の画像が 1 件あります。', false);

    await clickButton((button) => button.textContent === '選び直す');
    expect(container.textContent).not.toContain('notes/doc.md');
    await selectAmbiguousFolder('doc2.md');

    await waitForText('notes/doc2.md');
    await waitForText('未解決の画像が 1 件あります。');
  });

  it('未解決が残る間は、候補を選んでもモーダルを開いたままにする。', async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    await selectFiles([
      createFile(
        'notes/doc.md',
        '![図](image.png)\n\n![無い](none.png)\n',
        'text/markdown',
      ),
      createFile('notes/a/image.png', 'a', 'image/png'),
      createFile('notes/b/image.png', 'b', 'image/png'),
    ]);
    await waitForText('未解決の画像が 2 件あります。');

    await clickButton((button) => button.textContent === '不足画像を追加する');
    await clickButton(
      (button) =>
        button.getAttribute('aria-label') ===
        'notes/image.png の画像に notes/b/image.png を使う',
    );
    await waitForText('未解決の画像が 1 件あります。');

    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).toContain('notes/none.png');
    expect(dialog!.querySelector('button[data-candidate]')).toBeNull();
  });

  it('モーダルで足したファイルで未解決が無くなると、モーダルを閉じる。', async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    await selectFiles([
      createFile('notes/doc.md', '![図](img/a.png)\n', 'text/markdown'),
    ]);
    await waitForText('未解決の画像が 1 件あります。');
    await clickButton((button) => button.textContent === '不足画像を追加する');

    const modalInput = container.querySelector<HTMLInputElement>(
      '[role="dialog"] input[type="file"]',
    );
    expect(modalInput).not.toBeNull();
    Object.defineProperty(modalInput!, 'files', {
      configurable: true,
      value: [new File(['a'], 'a.png', { type: 'image/png' })],
    });
    await act(async () => {
      modalInput!.dispatchEvent(new Event('change', { bubbles: true }));
    });

    await waitForText('未解決の画像が 1 件あります。', false);
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });

  it('同名のファイルが複数ある画像が未解決なら、候補を選べることをバナーで知らせる。', async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    await selectAmbiguousFolder('doc.md');
    await waitForText('未解決の画像が 1 件あります。');

    expect(container.textContent).toContain(
      '同じ名前の画像が複数あります。使う画像を選んでください。',
    );
  });

  it('隠しファイルは読み込まず、本文から参照されない非対応のファイルは除外して公開を止めない。', async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    await selectFiles([
      createFile('notes/doc.md', '![図](img/a.png)\n', 'text/markdown'),
      createFile('notes/img/a.png', 'a', 'image/png'),
      createFile('notes/.DS_Store', 'ds', ''),
      createFile('notes/memo.pdf', 'pdf', 'application/pdf'),
    ]);
    await waitForText('notes/memo.pdf');

    expect(container.textContent).not.toContain('.DS_Store');
    expect(container.textContent).not.toContain(
      '一部のファイルに問題があります。',
    );
    expect(findAssetRow('notes/memo.pdf')?.textContent).toContain(
      '本文未参照・除外',
    );
    // ボット検証は差し替えているため、ファイルの準備が済むと検証の待ちの表示になる。
    expect(container.textContent).toContain('ボット検証を行っています...');
  });

  it('「外す」で添付を一覧から外し、参照されていた画像は未解決に戻る。', async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    await selectFiles([
      createFile('notes/doc.md', '![図](img/a.png)\n', 'text/markdown'),
      createFile('notes/img/a.png', 'a', 'image/png'),
      createFile('notes/memo.pdf', 'pdf', 'application/pdf'),
    ]);
    await waitForText('notes/memo.pdf');

    await clickButton(
      (button) => button.getAttribute('aria-label') === 'notes/memo.pdf を外す',
    );
    await waitForText('notes/memo.pdf', false);

    await clickButton(
      (button) =>
        button.getAttribute('aria-label') === 'notes/img/a.png を外す',
    );
    await waitForText('未解決の画像が 1 件あります。');
  });

  it('本文から参照される非対応のファイルは、公開を止めて理由を示す。', async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    await selectFiles([
      createFile('notes/doc.md', '![図](img/a.heic)\n', 'text/markdown'),
      createFile('notes/img/a.heic', 'heic', 'image/heic'),
    ]);
    await waitForText('一部のファイルに問題があります。');

    expect(container.textContent).toContain(
      '本文から参照されているファイルに、対応していない形式のものがあります。',
    );
    expect(container.textContent).toContain(
      'ファイルエラーを解消してください。',
    );
  });

  it('ドットで始まるフォルダの画像は読み込み、追加のドロップでも隠しファイルは読み込まない。', async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    await selectFiles([
      createFile(
        'notes/doc.md',
        '![図](.attachments/a.png)\n\n![図](img/b.png)\n',
        'text/markdown',
      ),
      createFile('notes/.attachments/a.png', 'a', 'image/png'),
    ]);
    await waitForText('未解決の画像が 1 件あります。');
    expect(findAssetRow('notes/.attachments/a.png')?.textContent).toContain(
      '解決済み',
    );

    // 準備が済んだ画面のファイル選択は、追加のドロップゾーンのもの。
    await selectFiles([
      createFile('notes/.DS_Store', 'ds', ''),
      createFile('notes/img/b.png', 'b', 'image/png'),
    ]);
    await waitForText('未解決の画像が 1 件あります。', false);
    expect(container.textContent).not.toContain('.DS_Store');
  });

  it('隠しファイルだけを選んだ場合は、ドラッグ中の表示を戻す。', async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    const input = container.querySelector<HTMLInputElement>(
      'input[aria-label="Markdownまたは添付ファイルを選択"]',
    );
    await act(async () => {
      input!.parentElement!.dispatchEvent(
        new Event('dragenter', { bubbles: true }),
      );
    });
    expect(input!.parentElement!.className).toContain('border-blue-500');

    await selectFiles([createFile('notes/.DS_Store', 'ds', '')]);

    const dropZone = container.querySelector<HTMLInputElement>(
      'input[aria-label="Markdownまたは添付ファイルを選択"]',
    )!.parentElement!;
    expect(dropZone.className).not.toContain('border-blue-500');
  });

  it('フォルダはドロップで中の画像も読み込むと案内し、選択でも受け付けるとは書かない。', async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });

    expect(container.textContent).toContain(
      'フォルダは、ドロップすると中の画像も読み込みます',
    );
    expect(container.textContent).not.toContain(
      'フォルダ内の画像も同時に受け付けます',
    );
  });

  it('画像が足りない場合の案内は、同意のチェックボックスのラベルをそのまま示す。', async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    await selectFiles([
      createFile('notes/doc.md', '![図](img/b.png)\n', 'text/markdown'),
    ]);
    await waitForText('未解決の画像が 1 件');

    const label = container.querySelector(
      'label[for="allow-incomplete"]',
    )?.textContent;
    expect(label).toBeTruthy();
    await waitForText(`「${label}」にチェックを入れてください。`);
    expect(container.textContent).not.toContain('そのまま公開にチェック');
  });

  it('ファイルのエラーがある間は、表示していないチェックボックスを案内しない。', async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    await selectFiles([
      createFile(
        'notes/doc.md',
        '![図](img/a.heic)\n![図](img/missing.png)\n',
        'text/markdown',
      ),
      createFile('notes/img/a.heic', 'heic', 'image/heic'),
    ]);

    await waitForText('未解決の画像が 1 件');
    await waitForText('ファイルエラーを解消してください。');
    expect(container.querySelector('#allow-incomplete')).toBeNull();
    expect(container.textContent).not.toContain('にチェックを入れてください。');
  });

  /** 表示中のドロップゾーン。準備が済んだ画面では、追加のドロップゾーンを指す。 */
  const dropZone = () =>
    container.querySelector<HTMLInputElement>(
      'input[aria-label="Markdownまたは添付ファイルを選択"]',
    )!.parentElement!;

  /** 表示中のドロップゾーンに、ドラッグのイベントを送る。 */
  const dispatchDrag = async (type: string, files: File[] = []) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', {
      value: { items: [], files },
    });
    await act(async () => {
      dropZone().dispatchEvent(event);
    });
  };

  it('追加のドロップゾーンへドラッグして画像を落とすと、一覧と公開の設定を保ったまま添付に加える。', async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    await selectFiles([
      createFile('notes/doc.md', '![図](img/b.png)\n', 'text/markdown'),
    ]);
    await waitForText('未解決の画像が 1 件あります。');
    const visibility = () =>
      container.querySelector<HTMLSelectElement>('#visibility-select');
    await act(async () => {
      visibility()!.value = 'unlisted';
      visibility()!.dispatchEvent(new Event('change', { bubbles: true }));
    });

    await dispatchDrag('dragenter');

    expect(container.textContent).toContain('notes/doc.md');
    expect(dropZone().className).toContain('border-blue-500');

    await dispatchDrag('drop', [
      new File(['b'], 'b.png', { type: 'image/png' }),
    ]);
    await waitForText('未解決の画像が 1 件あります。', false);

    expect(container.textContent).toContain('notes/doc.md');
    expect(visibility()?.value).toBe('unlisted');
    expect(dropZone().className).not.toContain('border-blue-500');

    // ドロップの後も、次のドラッグで強調する。
    await dispatchDrag('dragenter');
    expect(dropZone().className).toContain('border-blue-500');
  });

  it('追加のドロップゾーンからドラッグが外れたり、読み込むファイルが無かったりしても、一覧を表示し続ける。', async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    await selectFiles([
      createFile('notes/doc.md', '# 文書\n', 'text/markdown'),
    ]);
    await waitForText('タイトル: "文書"');

    await dispatchDrag('dragenter');
    await dispatchDrag('dragleave');

    expect(container.textContent).toContain('notes/doc.md');
    expect(dropZone().className).not.toContain('border-blue-500');

    await dispatchDrag('dragenter');
    // テキストやリンク、空のフォルダのドロップは、ファイルが 0 件になる。
    await dispatchDrag('drop');

    expect(container.textContent).toContain('notes/doc.md');
    expect(dropZone().className).not.toContain('border-blue-500');
  });

  it('選んだ候補を外すと、その選択を消し、同じファイルを足し直しても選び直すまで曖昧のままにする。', async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    await selectAmbiguousFolder('doc.md');
    await waitForText('未解決の画像が 1 件あります。');
    await clickButton((button) => button.textContent === '不足画像を追加する');
    await clickButton(
      (button) =>
        button.getAttribute('aria-label') ===
        'notes/image.png の画像に notes/b/image.png を使う',
    );
    await waitForText('未解決の画像が 1 件あります。', false);

    await clickButton(
      (button) =>
        button.getAttribute('aria-label') === 'notes/b/image.png を外す',
    );
    await waitForText('ファイル名で一致');

    await selectFiles([createFile('notes/b/image.png', 'b', 'image/png')]);
    await waitForText('未解決の画像が 1 件あります。');
  });

  it('外して未解決が増えたら、リンク切れのまま公開する同意を外す。', async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    await selectFiles([
      createFile(
        'notes/doc.md',
        '![a](img/a.png)\n\n![b](img/b.png)\n',
        'text/markdown',
      ),
      createFile('notes/img/a.png', 'a', 'image/png'),
    ]);
    await waitForText('未解決の画像が 1 件あります。');

    const checkbox = () =>
      container.querySelector<HTMLInputElement>('#allow-incomplete');
    await act(async () => {
      checkbox()!.click();
    });
    expect(checkbox()!.checked).toBe(true);

    await clickButton(
      (button) =>
        button.getAttribute('aria-label') === 'notes/img/a.png を外す',
    );
    await waitForText('未解決の画像が 2 件あります。');
    expect(checkbox()!.checked).toBe(false);
  });

  it('同意の後に未解決が減ってから、同意していない画像が未解決になった場合も、同意を外す。', async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    await selectFiles([
      createFile(
        'notes/doc.md',
        '![a](img/a.png)\n\n![b](img/b.png)\n\n![c](img/c.png)\n',
        'text/markdown',
      ),
      createFile('notes/img/a.png', 'a', 'image/png'),
    ]);
    await waitForText('未解決の画像が 2 件あります。');

    const checkbox = () =>
      container.querySelector<HTMLInputElement>('#allow-incomplete');
    await act(async () => {
      checkbox()!.click();
    });

    await selectFiles([createFile('notes/img/b.png', 'b', 'image/png')]);
    await waitForText('未解決の画像が 1 件あります。');
    expect(checkbox()!.checked).toBe(true);

    await clickButton(
      (button) =>
        button.getAttribute('aria-label') === 'notes/img/a.png を外す',
    );
    await waitForText('未解決の画像が 2 件あります。');
    expect(checkbox()!.checked).toBe(false);
  });

  it('フォルダではなく直接選んだ、名前がドットで始まるファイルは読み込む。', async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    await selectFiles([createFile('.draft.md', '# 下書き\n', 'text/markdown')]);

    await waitForText('.draft.md');
  });

  it('未解決が 0 件になったら同意を外し、後で未解決に戻っても同意していない状態で示す。', async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    await selectFiles([
      createFile('notes/doc.md', '![a](img/a.png)\n', 'text/markdown'),
    ]);
    await waitForText('未解決の画像が 1 件あります。');

    const checkbox = () =>
      container.querySelector<HTMLInputElement>('#allow-incomplete');
    await act(async () => {
      checkbox()!.click();
    });

    await selectFiles([createFile('notes/img/a.png', 'a', 'image/png')]);
    await waitForText('未解決の画像が 1 件あります。', false);

    await clickButton(
      (button) =>
        button.getAttribute('aria-label') === 'notes/img/a.png を外す',
    );
    await waitForText('未解決の画像が 1 件あります。');
    expect(checkbox()!.checked).toBe(false);
  });

  /** 本文にする Markdown の選択欄。 */
  const markdownSelect = () =>
    container.querySelector<HTMLSelectElement>('#markdown-file-select');

  it('Markdown が複数あると、浅い階層のものを本文にし、選び直すと本文と照合を切り替える。', async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    await selectFiles([
      createFile('notes/sub/deep.md', '# 深い\n', 'text/markdown'),
      createFile('notes/b.md', '# B\n\n![b](img/b.png)\n', 'text/markdown'),
      createFile('notes/a.md', '# A\n', 'text/markdown'),
      createFile('notes/img/b.png', 'b', 'image/png'),
    ]);
    await waitForText('タイトル: "A"');

    expect(markdownSelect()?.value).toBe('notes/a.md');
    expect(
      Array.from(markdownSelect()?.options ?? []).map((option) => option.value),
    ).toEqual(['notes/a.md', 'notes/b.md', 'notes/sub/deep.md']);
    // 本文の候補の Markdown は、添付として扱わない。
    expect(findAssetRow('notes/b.md')).toBeNull();
    expect(findAssetRow('notes/img/b.png')?.textContent).toContain(
      '本文未参照・除外',
    );

    await act(async () => {
      markdownSelect()!.value = 'notes/b.md';
      markdownSelect()!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await waitForText('タイトル: "B"');

    expect(markdownSelect()?.value).toBe('notes/b.md');
    expect(findAssetRow('notes/img/b.png')?.textContent).toContain('解決済み');
    expect(findAssetRow('notes/a.md')).toBeNull();
  });

  it('追加で足した Markdown は本文を変えずに候補に加え、本文が 1 つだけなら選択欄を出さない。', async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    await selectFiles([createFile('notes/a.md', '# A\n', 'text/markdown')]);
    await waitForText('タイトル: "A"');
    expect(markdownSelect()).toBeNull();

    await selectFiles([createFile('other.md', '# 他\n', 'text/markdown')]);

    await vi.waitFor(() => {
      expect(
        Array.from(markdownSelect()?.options ?? []).map(
          (option) => option.value,
        ),
      ).toEqual(['notes/a.md', 'other.md']);
    });
    expect(markdownSelect()?.value).toBe('notes/a.md');
    expect(container.textContent).toContain('タイトル: "A"');
  });

  it('本文を選び直すと、リンク切れのまま公開する同意と、候補の選択を外す。', async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    await selectFiles([
      createFile('notes/a.md', '# A\n\n![図](image.png)\n', 'text/markdown'),
      createFile('notes/b.md', '# B\n\n![図](image.png)\n', 'text/markdown'),
      createFile('notes/x/image.png', 'x', 'image/png'),
      createFile('notes/y/image.png', 'y', 'image/png'),
    ]);
    await waitForText('未解決の画像が 1 件あります。');

    const checkbox = () =>
      container.querySelector<HTMLInputElement>('#allow-incomplete');
    await act(async () => {
      checkbox()!.click();
    });
    expect(checkbox()!.checked).toBe(true);

    await act(async () => {
      markdownSelect()!.value = 'notes/b.md';
      markdownSelect()!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await waitForText('タイトル: "B"');

    expect(checkbox()!.checked).toBe(false);

    // B で候補を選んでから A に戻すと、B で選んだ候補は使わない。
    await clickButton((button) => button.textContent === '不足画像を追加する');
    await clickButton(
      (button) =>
        button.getAttribute('aria-label') ===
        'notes/image.png の画像に notes/y/image.png を使う',
    );
    await waitForText('未解決の画像が 1 件あります。', false);
    await act(async () => {
      markdownSelect()!.value = 'notes/a.md';
      markdownSelect()!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await waitForText('タイトル: "A"');
    await waitForText('未解決の画像が 1 件あります。');
  });

  it('本文と同じ相対パスの Markdown を追加で足すと、本文を足したファイルに置き換える。', async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    await selectFiles([createFile('notes/a.md', '# 古い\n', 'text/markdown')]);
    await waitForText('タイトル: "古い"');

    await selectFiles([
      createFile('notes/a.md', '# 新しい\n', 'text/markdown'),
    ]);

    await waitForText('タイトル: "新しい"');
    expect(markdownSelect()).toBeNull();
  });

  it('.txt は本文にせず、本文から参照されなければ除外して公開を止めない。', async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    await selectFiles([
      createFile('notes/memo.txt', 'メモ', 'text/plain'),
      createFile('notes/doc.md', '# 文書\n', 'text/markdown'),
    ]);
    await waitForText('タイトル: "文書"');

    expect(markdownSelect()).toBeNull();
    expect(findAssetRow('notes/memo.txt')?.textContent).toContain(
      '本文未参照・除外',
    );
    expect(container.textContent).not.toContain(
      '一部のファイルに問題があります。',
    );
  });

  it('.txt だけを選んだ場合は、Markdown が無いことを示す。', async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    await selectFiles([createFile('memo.txt', '# メモ\n', 'text/plain')]);

    await waitForText('Markdownファイル (.md) が含まれていません。');
  });

  it('画像の記法にならない書き方と公開済みの画像の参照は、公開を止めずに知らせる。', async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    await selectFiles([
      createFile(
        'notes/doc.md',
        [
          '# 文書',
          '',
          '<img src="a.png">',
          '',
          '![[b.png]]',
          '',
          '![空白](my image.png)',
          '',
          '![公開済み](/api/assets/doc/h.png)',
          '',
        ].join('\n'),
        'text/markdown',
      ),
    ]);
    await waitForText('タイトル: "文書"');

    const notations = container.querySelector('[data-non-image-notations]');
    expect(
      Array.from(notations?.querySelectorAll('li') ?? []).map(
        (item) => item.textContent,
      ),
    ).toEqual([
      '3 行目: <img src="a.png"> (HTMLの画像は表示されません)',
      '5 行目: ![[b.png]] (Obsidianの埋め込みは画像になりません)',
      '7 行目: ![空白](my image.png) (画像の記法になっていません)',
    ]);
    expect(
      container.querySelector('[data-hosted-asset-urls]')?.textContent,
    ).toContain('/api/assets/doc/h.png');
    expect(container.textContent).not.toContain('未解決の画像が');
    expect(container.textContent).toContain('ボット検証を行っています...');

    // プレビューでは、公開済みの画像を未解決とせずに表示する。
    await clickButton((button) => button.textContent === 'プレビュー');
    expect(
      container.querySelector('img[src="/api/assets/doc/h.png"]'),
    ).not.toBeNull();
    expect(container.textContent).not.toContain('未解決画像:');
  });
});

describe('DropZoneContainer 無期限の選択肢', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    vi.spyOn(URL, 'createObjectURL').mockImplementation(
      (blob) => `blob:${(blob as File).name}`,
    );
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    // 実装を、モックの定義の既定 (未ログイン) へ戻す。
    vi.mocked(fetchCurrentUser).mockReset();
    vi.restoreAllMocks();
  });

  /** Markdown を選び、有効期限の選択肢の値の一覧を返す。 */
  const expirationValuesAfterSelect = async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    const input = container.querySelector<HTMLInputElement>(
      'input[aria-label="Markdownまたは添付ファイルを選択"]',
    );
    Object.defineProperty(input!, 'files', {
      configurable: true,
      value: [createFile('doc.md', '# 文書\n', 'text/markdown')],
    });
    await act(async () => {
      input!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await vi.waitFor(() => {
      expect(container.querySelector('#expiration-select')).not.toBeNull();
    });
    return Array.from(
      container.querySelectorAll<HTMLOptionElement>(
        '#expiration-select option',
      ),
    ).map((option) => option.value);
  };

  it('ログイン中の利用者を確かめられた場合は、無期限を選べる。', async () => {
    const user: AuthUser = {
      provider: 'github',
      providerUserId: 'owner',
      username: 'owner',
      avatarUrl: null,
    };
    vi.mocked(fetchCurrentUser).mockResolvedValue(user);

    expect(await expirationValuesAfterSelect()).toContain('never');
  });

  it('ログイン状態の取得に失敗した場合は、未ログインとして扱い、無期限を選ばせない。', async () => {
    vi.mocked(fetchCurrentUser).mockRejectedValue(
      new ApiError('ログイン状態の取得に失敗しました。', 503),
    );

    expect(await expirationValuesAfterSelect()).not.toContain('never');
    expect(container.textContent).toContain('無期限はログインすると選べます');
  });

  it('未ログインの場合は、無期限を選べず、ログインで選べることを示す。', async () => {
    expect(await expirationValuesAfterSelect()).not.toContain('never');
    expect(fetchCurrentUser).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('無期限はログインすると選べます');
  });
});

describe('DropZoneContainer フォルダのページから引き継いだ投稿先', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    vi.mocked(fetchFolder).mockReset();
    vi.mocked(fetchCurrentUser).mockResolvedValue(null);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    window.history.replaceState({}, '', '/');
  });

  it('URL の folder が投稿を受け付けるフォルダのとき、ファイルを選ぶ前に投稿先を示す。', async () => {
    window.history.replaceState({}, '', '/?folder=team-notes');
    vi.mocked(fetchFolder).mockResolvedValue({
      data: {
        id: 'team-id',
        slug: 'team-notes',
        title: 'チームのメモ',
        acceptSubmissions: true,
      },
      cacheControl: null,
    } as Awaited<ReturnType<typeof fetchFolder>>);

    await act(async () => {
      root.render(<DropZoneContainer />);
    });

    expect(container.textContent).toContain('投稿先のフォルダ: チームのメモ');
  });

  it('URL の folder が投稿を受け付けていないとき、理由を示す。', async () => {
    window.history.replaceState({}, '', '/?folder=closed');
    vi.mocked(fetchFolder).mockResolvedValue({
      data: {
        id: 'closed-id',
        slug: 'closed',
        title: '閉じたフォルダ',
        acceptSubmissions: false,
      },
      cacheControl: null,
    } as Awaited<ReturnType<typeof fetchFolder>>);

    await act(async () => {
      root.render(<DropZoneContainer />);
    });

    expect(container.textContent).not.toContain('投稿先のフォルダ:');
    expect(container.textContent).toContain('投稿を受け付けていません');
  });

  it('folder の指定が無いとき、投稿先の案内を出さない。', async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });

    expect(container.textContent).not.toContain('投稿先のフォルダ:');
    expect(fetchFolder).not.toHaveBeenCalled();
  });
});

describe('DropZoneContainer 投稿先の欄の開閉と、ファイルの追加の受付欄', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    vi.mocked(fetchFolder).mockReset();
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:url');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    window.history.replaceState({}, '', '/');
    vi.restoreAllMocks();
  });

  const selectMarkdown = async () => {
    await act(async () => {
      root.render(<DropZoneContainer />);
    });
    const input = container.querySelector<HTMLInputElement>(
      'input[aria-label="Markdownまたは添付ファイルを選択"]',
    )!;
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [createFile('doc.md', '# 本文', 'text/markdown')],
    });
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  };

  const destinationDetails = () =>
    Array.from(container.querySelectorAll('details')).find(
      (element) =>
        element.querySelector('summary')?.textContent === '投稿先とタグ (任意)',
    )!;

  it('投稿先の指定がないときは閉じ、ファイルを追加する受付欄を控えめに出す。', async () => {
    await selectMarkdown();

    expect(destinationDetails().open).toBe(false);
    expect(container.textContent).toContain('ここにドロップもできます');
    const appendArea = Array.from(
      container.querySelectorAll('[role="button"]'),
    ).find((element) => element.textContent?.includes('ファイルを追加'))!;
    // マウスで操作する端末では、ドロップしやすい高さを残す。
    expect(appendArea.classList).toContain('pointer-fine:min-h-36');
  });

  it('タグを入力してから選び直した場合は、次にファイルを選んだ後も開いておく。', async () => {
    await selectMarkdown();
    const tags = Array.from(
      destinationDetails().querySelectorAll('input'),
    ).find((element) =>
      element.placeholder.startsWith('空白かカンマで区切る'),
    )!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!.call(tags, '設計');
      tags.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const reset = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.includes('選び直す'),
    )!;
    await act(async () => reset.click());

    await selectMarkdown();

    expect(destinationDetails().open).toBe(true);
  });

  it('URL の folder を投稿先にできた場合は、ファイルを選んだ後に開いておく。', async () => {
    window.history.replaceState({}, '', '/?folder=team-notes');
    vi.mocked(fetchFolder).mockResolvedValue({
      data: {
        id: 'team-id',
        slug: 'team-notes',
        title: 'チームのメモ',
        acceptSubmissions: true,
      },
      cacheControl: null,
    } as Awaited<ReturnType<typeof fetchFolder>>);

    await selectMarkdown();

    expect(destinationDetails().open).toBe(true);
  });

  it('URL の folder の確認中に閉じても、確認に失敗したら開き直す。', async () => {
    window.history.replaceState({}, '', '/?folder=missing');
    let rejectFetch!: (error: Error) => void;
    vi.mocked(fetchFolder).mockReturnValue(
      new Promise((_, reject) => {
        rejectFetch = reject;
      }),
    );
    await selectMarkdown();
    expect(destinationDetails().open).toBe(true);

    await act(async () => {
      destinationDetails().open = false;
      destinationDetails().dispatchEvent(new Event('toggle'));
    });
    await act(async () => {
      rejectFetch(new ApiError('not found', 404));
    });

    expect(destinationDetails().open).toBe(true);
    expect(destinationDetails().textContent).toContain(
      'フォルダが見つかりません。',
    );
  });
});
