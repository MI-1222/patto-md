// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { DropZoneContainer } from '../DropZoneContainer';

vi.mock('../../turnstile', () => ({
  TurnstileWidget: () => null,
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

  it('ドラッグで最初のドロップゾーンに切り替わって全体を置き換えた場合も、前の文書で選んだ候補を使わない。', async () => {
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

    // 追加用のドロップゾーンにドラッグが入ると、全体を置き換える最初のドロップゾーンに切り替わる。
    const appendInput = container.querySelector<HTMLInputElement>(
      'input[aria-label="Markdownまたは添付ファイルを選択"]',
    );
    await act(async () => {
      appendInput!.parentElement!.dispatchEvent(
        new Event('dragenter', { bubbles: true }),
      );
    });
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
    expect(container.textContent).toContain(
      'ボット検証(認証)を行っています...',
    );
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
});
