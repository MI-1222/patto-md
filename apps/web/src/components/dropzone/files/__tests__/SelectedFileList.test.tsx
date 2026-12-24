// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { SelectedFileList } from '../SelectedFileList';
import { findFontSizeClass } from '../../../../test-utils/fontSize';
import type { ParsedFiles, VirtualFile } from '../../../../lib/publish/types';
import { parseMarkdown, reconcileAssets } from '../../../../lib/markdown';

vi.mock('../../../turnstile', () => ({
  TurnstileWidget: () => null,
}));

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('公開の操作部 (`SelectedFileList`)', () => {
  let container: HTMLDivElement;
  let root: Root;

  /** Markdown ファイルが無い状態。公開前の通知を表示させる。 */
  const emptyFiles: ParsedFiles = {
    markdownFile: null,
    assetFiles: new Map(),
    otherMarkdownFiles: [],
    totalSize: 0,
  };

  beforeEach(() => {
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

  /** 公開の操作部を描画する。 */
  const renderList = async (canSelectNeverExpiration?: boolean) => {
    await act(async () => {
      root.render(
        <SelectedFileList
          parsedFiles={emptyFiles}
          reconciliation={null}
          previewUrlMap={new Map()}
          ast={null}
          title={null}
          isResolving={false}
          isReadyToPublish={false}
          onOpenMissingModal={() => {}}
          onReset={() => {}}
          canSelectNeverExpiration={canSelectNeverExpiration}
        />,
      );
    });
  };

  /** 有効期限の選択肢の値の一覧を返す。 */
  const expirationValues = () =>
    Array.from(
      container.querySelectorAll<HTMLOptionElement>(
        '#expiration-select option',
      ),
    ).map((option) => option.value);

  it('無期限を選べない場合は、有効期限の選択肢に無期限を出さず、ログインで選べることを示す。', async () => {
    await renderList(false);

    expect(expirationValues()).toEqual(['1day', '7days', '30days']);
    const hint = container.querySelector('#expiration-login-hint');
    expect(hint?.textContent).toBe('無期限はログインすると選べます');
    expect(
      container
        .querySelector('#expiration-select')
        ?.getAttribute('aria-describedby'),
    ).toBe('expiration-login-hint');
  });

  it('ログインを確かめる前は、無期限も案内も出さない。', async () => {
    await renderList();

    expect(expirationValues()).toEqual(['1day', '7days', '30days']);
    expect(container.querySelector('#expiration-login-hint')).toBeNull();
  });

  it('無期限を選べる場合は、有効期限の選択肢に無期限を出す。', async () => {
    await renderList(true);

    expect(expirationValues()).toEqual(['1day', '7days', '30days', 'never']);
    expect(container.textContent).not.toContain(
      '無期限はログインすると選べます',
    );
  });

  it('無期限を選んだ後に選べなくなった場合は、既定の 7 日に戻す。', async () => {
    await renderList(true);
    const select =
      container.querySelector<HTMLSelectElement>('#expiration-select');
    await act(async () => {
      const nativeSetter = Object.getOwnPropertyDescriptor(
        window.HTMLSelectElement.prototype,
        'value',
      )?.set;
      nativeSetter?.call(select, 'never');
      select!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(select!.value).toBe('never');

    await renderList(false);

    expect(
      container.querySelector<HTMLSelectElement>('#expiration-select')!.value,
    ).toBe('7days');
  });

  it('パスコード保護を選んでも、通知の文言と操作群を同じ行に並べず、通知を操作群より前に置く。', async () => {
    await renderList();

    const visibilitySelect =
      container.querySelector<HTMLSelectElement>('#visibility-select');
    expect(visibilitySelect).not.toBeNull();

    // パスコードの入力欄で操作群の幅が広がる状態にする。
    await act(async () => {
      const nativeSetter = Object.getOwnPropertyDescriptor(
        window.HTMLSelectElement.prototype,
        'value',
      )?.set;
      nativeSetter?.call(visibilitySelect, 'protected');
      visibilitySelect!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const passcodeInput = container.querySelector(
      'input[placeholder="パスコード (8〜32文字)"]',
    );
    expect(passcodeInput).not.toBeNull();

    const notice = Array.from(container.querySelectorAll('p')).find(
      (element) =>
        element.textContent === 'Markdownファイルをドロップしてください。',
    );
    expect(notice).toBeDefined();

    // 通知と操作群を含む最も内側の要素を、公開の操作部の外枠とみなす。
    let actionArea: Element | null = notice!.parentElement;
    while (actionArea && !actionArea.contains(passcodeInput)) {
      actionArea = actionArea.parentElement;
    }
    expect(actionArea).not.toBeNull();

    const layoutClasses = Array.from(actionArea!.classList);
    expect(layoutClasses).toContain('flex-col');
    expect(
      layoutClasses.filter((name) => /(^|:)flex-row(-reverse)?$/.test(name)),
    ).toEqual([]);
    expect(
      notice!.compareDocumentPosition(visibilitySelect!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('パスコードの欄と表示の切り替えは、名前があり、キーボードで操作できる。', async () => {
    await renderList();
    const select =
      container.querySelector<HTMLSelectElement>('#visibility-select')!;
    await act(async () => {
      select.value = 'protected';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });

    const input = container.querySelector<HTMLInputElement>(
      'input[aria-label="パスコード"]',
    )!;
    const toggle = container.querySelector<HTMLButtonElement>(
      'button[aria-label="パスコードを表示"]',
    )!;
    expect(input.type).toBe('password');
    expect(toggle.getAttribute('tabindex')).toBeNull();

    await act(async () => toggle.click());

    expect(input.type).toBe('text');
    expect(toggle.getAttribute('aria-label')).toBe('パスコードを隠す');
  });

  it('公開できない理由と進捗は、変化を読み上げ、割合は読み上げない。', async () => {
    await renderList();
    const live = container.querySelector('[aria-live="polite"]')!;
    expect(live.textContent).toContain(
      'Markdownファイルをドロップしてください。',
    );

    await act(async () => {
      root.render(
        <SelectedFileList
          parsedFiles={emptyFiles}
          reconciliation={null}
          previewUrlMap={new Map()}
          ast={null}
          title={null}
          isResolving={false}
          isReadyToPublish={false}
          onOpenMissingModal={() => {}}
          onReset={() => {}}
          isPublishing
          progressMessage="送信中..."
          progressPercent={40}
        />,
      );
    });

    expect(live.textContent).toContain('送信中...');
    expect(live.querySelector('[aria-hidden="true"]')?.textContent).toBe('40%');
  });

  it('ファイルの問題は、すぐに読み上げる形で出す。', async () => {
    await act(async () => {
      root.render(
        <SelectedFileList
          parsedFiles={emptyFiles}
          reconciliation={null}
          previewUrlMap={new Map()}
          ast={null}
          title={null}
          isResolving={false}
          isReadyToPublish={false}
          hasEmptyContent
          onOpenMissingModal={() => {}}
          onReset={() => {}}
        />,
      );
    });

    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'Markdownファイルが空です。',
    );
  });

  it('公開の失敗は、すぐに読み上げる形で出す。', async () => {
    await act(async () => {
      root.render(
        <SelectedFileList
          parsedFiles={emptyFiles}
          reconciliation={null}
          previewUrlMap={new Map()}
          ast={null}
          title={null}
          isResolving={false}
          isReadyToPublish={false}
          onOpenMissingModal={() => {}}
          onReset={() => {}}
          publishErrorMessage="保存に失敗しました。"
        />,
      );
    });

    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      '保存に失敗しました。',
    );
  });
});

describe('公開前のプレビューと添付の一覧 (照合の結果での表示)', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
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

  /** 指定の相対パスの仮想ファイルを作る。 */
  const createVirtualFile = (
    relativePath: string,
    content: string,
    type: string,
  ): VirtualFile => ({
    file: new File([content], relativePath.split('/').pop()!, { type }),
    relativePath,
    isSizeExceeded: false,
    isTypeUnsupported: false,
  });

  /**
   * Markdown と画像を照合し、`useMarkdownReconcile` と同じ形のプレビュー用 URL の表を添えて一覧を描画する。
   * プレビュー用 URL は `blob:` に画像の相対パスを付けた値とする。
   */
  const renderReconciled = async (
    markdownPath: string,
    markdown: string,
    assetPaths: string[],
  ) => {
    const markdownFile = createVirtualFile(
      markdownPath,
      markdown,
      'text/markdown',
    );
    const assetFiles = new Map(
      assetPaths.map((path) => [
        path,
        createVirtualFile(path, 'png', 'image/png'),
      ]),
    );
    const parsed = await parseMarkdown(markdown, { basePath: markdownPath });
    const reconciliation = reconcileAssets(parsed.imageRefs, assetFiles);
    const previewUrlMap = new Map(
      Array.from(reconciliation.resolved.entries()).map(([key, asset]) => [
        key,
        `blob:${asset.relativePath}`,
      ]),
    );

    await act(async () => {
      root.render(
        <SelectedFileList
          parsedFiles={{
            markdownFile,
            assetFiles,
            otherMarkdownFiles: [],
            totalSize: 0,
          }}
          reconciliation={reconciliation}
          previewUrlMap={previewUrlMap}
          ast={parsed.ast}
          title={parsed.title}
          isResolving={false}
          isReadyToPublish={reconciliation.isComplete}
          onOpenMissingModal={() => {}}
          onReset={() => {}}
        />,
      );
    });
    return reconciliation;
  };

  /** タブを切り替える。 */
  const clickTab = async (label: string) => {
    const tab = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === label,
    );
    expect(tab).toBeDefined();
    await act(async () => {
      tab!.click();
    });
  };

  /** 添付の一覧で、指定の相対パスの行を返す。 */
  const findAssetRow = (relativePath: string) =>
    Array.from(container.querySelectorAll('p')).find(
      (element) => element.textContent === relativePath,
    )?.parentElement?.parentElement ?? null;

  it.each([
    {
      name: 'フォルダのドロップ',
      markdownPath: 'notes/readme.md',
      markdown: '![図](img/a.png)\n',
      assetPath: 'notes/img/a.png',
    },
    {
      name: '親フォルダへの参照 (`../`)',
      markdownPath: 'docs/sub/readme.md',
      markdown: '![図](../img/a.png)\n',
      assetPath: 'docs/img/a.png',
    },
    {
      name: 'パーセントエンコード (`%20`)',
      markdownPath: 'readme.md',
      markdown: '![図](my%20img.png)\n',
      assetPath: 'my img.png',
    },
    {
      name: 'NFD のファイル名',
      markdownPath: 'readme.md',
      markdown: `![図](${'が.png'.normalize('NFC')})\n`,
      assetPath: 'が.png'.normalize('NFD'),
    },
    {
      name: '末尾一致',
      markdownPath: 'readme.md',
      markdown: '![図](img/a.png)\n',
      assetPath: 'project/img/a.png',
    },
    {
      name: 'ベース名の一致',
      markdownPath: 'readme.md',
      markdown: '![図](assets/a.png)\n',
      assetPath: 'a.png',
    },
    {
      name: '参照形式の画像',
      markdownPath: 'notes/readme.md',
      markdown: '![図][r]\n\n[r]: img/a.png\n',
      assetPath: 'notes/img/a.png',
    },
  ])(
    '$nameで解決した画像を、一覧とプレビューに表示する。',
    async ({ markdownPath, markdown, assetPath }) => {
      const reconciliation = await renderReconciled(markdownPath, markdown, [
        assetPath,
      ]);
      expect(reconciliation.isComplete).toBe(true);

      const row = findAssetRow(assetPath);
      expect(row).not.toBeNull();
      expect(row!.textContent).toContain('解決済み');
      expect(row!.querySelector('img')?.getAttribute('src')).toBe(
        `blob:${assetPath}`,
      );

      await clickTab('プレビュー');
      expect(container.textContent).not.toContain('未解決画像');
      const images = Array.from(container.querySelectorAll('article img'));
      expect(images.map((image) => image.getAttribute('src'))).toEqual([
        `blob:${assetPath}`,
      ]);
    },
  );

  it('ファイル名だけで一致した画像には、本文の参照とともにファイル名で一致したことを表示する。', async () => {
    await renderReconciled('notes/readme.md', '![図](img/a.png)\n', [
      'other/a.png',
    ]);

    const label = findAssetRow('other/a.png')?.querySelector(
      '[data-match="basename"]',
    );
    expect(label?.textContent).toBe(
      'ファイル名で一致 (本文の参照: notes/img/a.png)',
    );
    expect(label?.getAttribute('title')).toBe('本文の参照: notes/img/a.png');
  });

  it('パスで一致した画像には、ファイル名で一致したことを表示しない。', async () => {
    await renderReconciled('notes/readme.md', '![図](img/a.png)\n', [
      'notes/img/a.png',
    ]);

    expect(
      findAssetRow('notes/img/a.png')?.querySelector('[data-match]'),
    ).toBeNull();
  });

  it('表示の切り替えはタブで、選択中のタブの名前が内容の領域に付く。', async () => {
    await renderReconciled('notes/readme.md', '# 見出し\n', []);
    const selectedTab = () =>
      container.querySelector('[role="tab"][aria-selected="true"]')!;
    const panel = () => container.querySelector('[role="tabpanel"]')!;
    expect(selectedTab().textContent).toBe('ファイル構成');
    expect(panel().getAttribute('aria-labelledby')).toBe(selectedTab().id);
    expect(selectedTab().getAttribute('aria-controls')).toBe(panel().id);
    expect(panel().textContent).toContain('Markdownドキュメント');

    await clickTab('プレビュー');
    expect(panel().textContent).toContain('見出し');

    expect(selectedTab().textContent).toBe('プレビュー');
    expect(panel().getAttribute('aria-labelledby')).toBe(selectedTab().id);
    expect(selectedTab().getAttribute('aria-controls')).toBe(panel().id);
  });

  it('見つからない画像は、プレビューで照合のパスとともに未解決と表示する。', async () => {
    await renderReconciled('notes/readme.md', '![図](img/none.png)\n', []);

    await clickTab('プレビュー');
    expect(container.textContent).toContain('未解決画像: notes/img/none.png');
    expect(container.querySelectorAll('article img')).toHaveLength(0);
  });

  it('プレビューの引用は、斜体にしない。', async () => {
    await renderReconciled('readme.md', '> 引用の文\n', []);

    await clickTab('プレビュー');
    const quote = container.querySelector('article blockquote');
    expect(quote?.textContent).toContain('引用の文');
    expect(quote?.classList.contains('italic')).toBe(false);
  });

  it('外部の画像は、未解決とせずにそのまま表示する。', async () => {
    await renderReconciled(
      'readme.md',
      '![図](https://example.com/a.png)\n\n![図][r]\n\n![図](data:image/png;base64,AA==)\n\n[r]: https://example.com/b.png\n',
      [],
    );

    await clickTab('プレビュー');
    expect(container.textContent).not.toContain('未解決画像');
    const images = Array.from(container.querySelectorAll('article img'));
    expect(images.map((image) => image.getAttribute('src'))).toEqual([
      'https://example.com/a.png',
      'https://example.com/b.png',
      'data:image/png;base64,AA==',
    ]);
  });

  it('同じファイルを、パスの違う参照と参照形式の複数の画像から使う場合も、すべて表示する。', async () => {
    await renderReconciled(
      'notes/readme.md',
      '![a](img/a.png)\n\n![b](./img/a.png?v=1)\n\n![c][r]\n\n![d][r]\n\n[r]: img/a.png\n',
      ['notes/img/a.png'],
    );

    await clickTab('プレビュー');
    expect(container.textContent).not.toContain('未解決画像');
    const images = Array.from(container.querySelectorAll('article img'));
    expect(images.map((image) => image.getAttribute('src'))).toEqual(
      Array(4).fill('blob:notes/img/a.png'),
    );
  });

  it('ページ内のアンカーと空の URL の画像は、表示せずに未解決と示す。', async () => {
    await renderReconciled('readme.md', '![a](#frag)\n\n![b](< >)\n', []);

    await clickTab('プレビュー');
    expect(container.querySelectorAll('article img')).toHaveLength(0);
    expect(container.textContent).toContain('未解決画像: #frag');
  });

  it('照合の後に採用した画像を外し、照合をやり直す前は、ファイルの問題として示さず、同意の欄も残す。', async () => {
    const reconciliation = await renderReconciled(
      'notes/readme.md',
      '![図](img/a.png)\n\n![無い](img/none.png)\n',
      ['notes/img/a.png'],
    );

    // 添付を外した直後の、照合の結果だけが古い状態を描画する。
    await act(async () => {
      root.render(
        <SelectedFileList
          parsedFiles={{
            markdownFile: {
              file: new File(['md'], 'readme.md', { type: 'text/markdown' }),
              relativePath: 'notes/readme.md',
              isSizeExceeded: false,
              isTypeUnsupported: false,
            },
            assetFiles: new Map(),
            otherMarkdownFiles: [],
            totalSize: 0,
          }}
          reconciliation={reconciliation}
          previewUrlMap={new Map()}
          ast={null}
          title={null}
          isResolving={false}
          isReadyToPublish={false}
          onOpenMissingModal={() => {}}
          onReset={() => {}}
        />,
      );
    });

    expect(container.textContent).not.toContain(
      '一部のファイルに問題があります。',
    );
    expect(container.textContent).not.toContain(
      'ファイルエラーを解消してください。',
    );
    expect(container.querySelector('#allow-incomplete')).not.toBeNull();
  });

  it('本文から参照されない問題のあるファイルは、除外することを知らせ、バッジを目立たせない。', async () => {
    const markdown = '![無い](img/none.png)\n';
    const markdownFile = createVirtualFile(
      'notes/readme.md',
      markdown,
      'text/markdown',
    );
    const assetFiles = new Map([
      [
        'notes/memo.pdf',
        {
          ...createVirtualFile('notes/memo.pdf', 'pdf', 'application/pdf'),
          isTypeUnsupported: true,
          isSizeExceeded: true,
        },
      ],
    ]);
    const parsed = await parseMarkdown(markdown, {
      basePath: 'notes/readme.md',
    });

    await act(async () => {
      root.render(
        <SelectedFileList
          parsedFiles={{
            markdownFile,
            assetFiles,
            otherMarkdownFiles: [],
            totalSize: 0,
          }}
          reconciliation={reconcileAssets(parsed.imageRefs, assetFiles)}
          previewUrlMap={new Map()}
          ast={parsed.ast}
          title={parsed.title}
          isResolving={false}
          isReadyToPublish={false}
          onOpenMissingModal={() => {}}
          onReset={() => {}}
        />,
      );
    });

    expect(container.textContent).toContain(
      '非対応の形式またはサイズ超過のファイルが 1 件ありますが、本文から参照されていないため公開から除外します。',
    );
    expect(container.textContent).toContain(
      'ドキュメント内で参照されている画像が見つかりません。',
    );
    const badge = Array.from(container.querySelectorAll('span')).find(
      (span) => span.textContent === '非対応形式',
    );
    expect(badge?.className).toContain('bg-neutral-800');
    // 公開できない理由の表示は、12px 以上にする。
    const badges = Array.from(container.querySelectorAll('span')).filter(
      (span) => /^(非対応形式|サイズ超過)$/.test(span.textContent ?? ''),
    );
    expect(badges).toHaveLength(2);
    for (const element of badges) {
      expect(findFontSizeClass(element)).toBe('text-xs');
    }
  });

  it('照合が古い間も、照合のやり直しで解消しない本文のサイズ超過は、ファイルの問題として示す。', async () => {
    const reconciliation = await renderReconciled(
      'notes/readme.md',
      '![図](img/a.png)\n',
      ['notes/img/a.png'],
    );

    await act(async () => {
      root.render(
        <SelectedFileList
          parsedFiles={{
            markdownFile: {
              file: new File(['md'], 'readme.md', { type: 'text/markdown' }),
              relativePath: 'notes/readme.md',
              isSizeExceeded: true,
              isTypeUnsupported: false,
            },
            assetFiles: new Map(),
            otherMarkdownFiles: [],
            totalSize: 0,
          }}
          reconciliation={reconciliation}
          previewUrlMap={new Map()}
          ast={null}
          title={null}
          isResolving={false}
          isReadyToPublish={false}
          onOpenMissingModal={() => {}}
          onReset={() => {}}
        />,
      );
    });

    const exceeded = Array.from(container.querySelectorAll('span')).find(
      (span) => span.textContent === 'サイズ超過',
    );
    expect(exceeded && findFontSizeClass(exceeded)).toBe('text-xs');
    expect(container.textContent).toContain(
      'Markdownファイルのサイズが上限(10MB)を超過しています。',
    );
  });
});
