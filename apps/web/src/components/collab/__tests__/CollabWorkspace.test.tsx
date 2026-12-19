// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { COLLAB_MESSAGE_META, COLLAB_MESSAGE_STATUS } from '@patto-md/shared';
import * as encoding from 'lib0/encoding';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FakeRoom,
  peekMessageType,
} from '../../../lib/collab/__tests__/fakeRoom';
import { uploadCollabImages } from '../../../lib/collab/imageUpload';
import { CollabWorkspace } from '../CollabWorkspace';

vi.mock('../../../lib/collab/imageUpload', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../lib/collab/imageUpload')>();
  return { ...actual, uploadCollabImages: vi.fn() };
});

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const BASE = 'http://localhost:8787';

describe('同時編集の画面本体(`CollabWorkspace`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let room: FakeRoom;
  const originalFetch = globalThis.fetch;
  const originalWebSocket = globalThis.WebSocket;
  const onLeave = vi.fn();
  const onRestart = vi.fn();

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    room = new FakeRoom('最初の本文');
    globalThis.fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ ticket: 't', expiresAt: 'x', role: 'edit' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    ) as unknown as typeof fetch;
    globalThis.WebSocket = class {
      constructor(url: string) {
        return room.createSocket(url) as unknown as WebSocket;
      }
    } as unknown as typeof WebSocket;
    onLeave.mockReset();
    onRestart.mockReset();
    vi.mocked(uploadCollabImages).mockReset();
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalWebSocket;
    vi.restoreAllMocks();
  });

  /** 非同期の処理 (接続、遅延読み込み) が落ち着くまで待つ。 */
  async function settle() {
    for (let i = 0; i < 20; i++) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
      });
    }
  }

  async function mount(initialTitle = '週次ふりかえり', documentId = 'abc') {
    await act(async () => {
      root.render(
        <CollabWorkspace
          documentId={documentId}
          initialTitle={initialTitle}
          apiBaseUrl={BASE}
          getToken={() => 'edit_token_value'}
          displayName="山田"
          expiresAt={null}
          createdAt="2026-12-01T00:00:00.000Z"
          turnstileSiteKey=""
          onLeave={onLeave}
          onRestart={onRestart}
        />,
      );
    });
    await settle();
  }

  it('接続して同期が済むと、本文と、自分の参加と、同期済みのチップを表示する。', async () => {
    await mount();

    expect(container.querySelector('.cm-content')?.textContent).toBe(
      '最初の本文',
    );
    expect(container.textContent).toContain('同期済み · 1 人が参加中');
    expect(container.textContent).toContain('保存済み');
    expect(container.textContent).toContain('山田');
    expect(
      (container.querySelector('#collab-title') as HTMLInputElement).value,
    ).toBe('週次ふりかえり');
  });

  it('本文の文字数を表示し、編集ができる。', async () => {
    await mount();

    expect(container.textContent).toContain('5 文字');
    expect(
      container.querySelector('.cm-content')?.getAttribute('contenteditable'),
    ).toBe('true');
  });

  it('編集すると、未保存のチップに変わり、「版を残す」が使える。', async () => {
    await mount();
    const saveButton = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === '版を残す',
    ) as HTMLButtonElement;
    expect(saveButton.disabled).toBe(true);

    await act(async () => {
      container
        .querySelector<HTMLElement>('.cm-editor')
        ?.dispatchEvent(new Event('focus'));
    });
    const { EditorView } = await import('@codemirror/view');
    const view = EditorView.findFromDOM(
      container.querySelector('.cm-editor') as HTMLElement,
    )!;
    await act(async () => {
      view.dispatch({ changes: { from: 0, insert: '追記' } });
    });

    expect(container.textContent).toContain('未保存の編集があります');
    expect(saveButton.disabled).toBe(false);
  });

  it('タブで、編集、プレビュー、参加者を切り替えられ、矢印キーで移動する。', async () => {
    await mount();
    const tabs = [...container.querySelectorAll('[role="tab"]')];
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      '編集',
      'プレビュー',
      '参加者',
    ]);
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    expect(tabs[1].getAttribute('tabindex')).toBe('-1');

    await act(async () => {
      tabs[0].dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
      );
    });
    expect(tabs[1].getAttribute('aria-selected')).toBe('true');
    expect(
      container
        .querySelector('#collab-panel-preview')
        ?.classList.contains('hidden'),
    ).toBe(false);

    await act(async () => {
      tabs[1].dispatchEvent(
        new KeyboardEvent('keydown', { key: 'End', bubbles: true }),
      );
    });
    expect(tabs[2].getAttribute('aria-selected')).toBe('true');
    expect(container.querySelector('#collab-panel-edit')?.className).toContain(
      'hidden',
    );
  });

  it('「同時編集を終える」は、確認を挟み、キャンセルすると接続を保つ。', async () => {
    await mount();
    const leave = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === '同時編集を終える',
    ) as HTMLButtonElement;

    await act(async () => {
      leave.click();
    });
    expect(container.querySelector('[role="dialog"]')).not.toBeNull();
    const cancel = [
      ...container.querySelectorAll('[role="dialog"] button'),
    ].find(
      (button) => button.textContent === 'キャンセル',
    ) as HTMLButtonElement;
    await act(async () => {
      cancel.click();
    });

    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(onLeave).not.toHaveBeenCalled();
    expect(container.textContent).toContain('同期済み');
  });

  it('確認で「終える」を選ぶと、接続を終了して、入口へ戻る通知を出す。', async () => {
    await mount();
    const leave = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === '同時編集を終える',
    ) as HTMLButtonElement;
    await act(async () => {
      leave.click();
    });
    const confirm = [
      ...container.querySelectorAll('[role="dialog"] button'),
    ].find((button) => button.textContent === '終える') as HTMLButtonElement;

    await act(async () => {
      confirm.click();
    });

    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });

  it('スマートフォンの幅では、閲覧のみとし、本文と題名を編集できない。', async () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = (() => ({
      matches: true,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    try {
      await mount();

      expect(container.textContent).toContain(
        'スマートフォンでは、閲覧のみです。',
      );
      expect(
        container.querySelector('.cm-content')?.getAttribute('contenteditable'),
      ).toBe('false');
      expect(
        (container.querySelector('#collab-title') as HTMLInputElement).readOnly,
      ).toBe(true);
      expect(container.querySelector('.cm-content')?.textContent).toBe(
        '最初の本文',
      );
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it('入力が止まるのを待っている題名は、終える操作で、待たずに送る。', async () => {
    await mount();
    const input = container.querySelector('#collab-title') as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!;
      setter.call(input, '新しい題名');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const leave = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === '同時編集を終える',
    ) as HTMLButtonElement;
    await act(async () => {
      leave.click();
    });
    const confirm = [
      ...container.querySelectorAll('[role="dialog"] button'),
    ].find((button) => button.textContent === '終える') as HTMLButtonElement;

    await act(async () => {
      confirm.click();
    });

    const sent = room.created.flatMap((socket) => socket.sent);
    const meta = sent.find(
      (message) => peekMessageType(message) === COLLAB_MESSAGE_META,
    );
    expect(meta).toBeDefined();
    expect(new TextDecoder().decode(meta!.slice(1))).toContain('新しい題名');
  });

  it('確認のダイアログでは、Tab でダイアログの外へ出ず、閉じると元のボタンへフォーカスが戻る。', async () => {
    await mount();
    const leave = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === '同時編集を終える',
    ) as HTMLButtonElement;
    leave.focus();
    await act(async () => {
      leave.click();
    });
    const buttons = [
      ...container.querySelectorAll('[role="dialog"] button'),
    ] as HTMLButtonElement[];
    expect(document.activeElement).toBe(buttons[0]);

    buttons[1].focus();
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Tab',
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(document.activeElement).toBe(buttons[0]);

    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    });
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(leave);
  });

  it('「招待」で、保存済みのトークンから作った招待のリンクを示し、コピーできる。トークンが無ければ、作れないことを伝える。', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    const modifyToken = `pt_mod_${'z'.repeat(43)}`;
    window.localStorage.setItem(
      'patto_md_document_tokens',
      JSON.stringify({
        AbCdEfGhIjKl: { modifyToken, savedAt: new Date().toISOString() },
      }),
    );
    try {
      await mount('週次ふりかえり', 'AbCdEfGhIjKl');
      const invite = [...container.querySelectorAll('button')].find(
        (button) => button.textContent === '招待',
      ) as HTMLButtonElement;
      await act(async () => {
        invite.click();
      });

      const expected = `${window.location.origin}/p/AbCdEfGhIjKl/collab#modify_token=${modifyToken}`;
      expect(
        (container.querySelector('#collab-invite-url') as HTMLInputElement)
          .value,
      ).toBe(expected);
      expect(container.querySelector('[role="dialog"]')?.textContent).toContain(
        '取り消せません',
      );
      const copy = [
        ...container.querySelectorAll('[role="dialog"] button'),
      ].find(
        (button) => button.textContent === 'リンクをコピー',
      ) as HTMLButtonElement;
      await act(async () => {
        copy.click();
      });
      expect(writeText).toHaveBeenCalledWith(expected);
      expect(container.textContent).toContain('招待のリンクをコピーしました。');

      await act(async () => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      });
      expect(container.querySelector('[role="dialog"]')).toBeNull();
    } finally {
      window.localStorage.clear();
    }
  });

  it('保存済みの本文更新用のトークンが無ければ、招待のリンクを作れないことを伝える。', async () => {
    await mount();
    const invite = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === '招待',
    ) as HTMLButtonElement;

    await act(async () => {
      invite.click();
    });

    expect(container.querySelector('#collab-invite-url')).toBeNull();
    expect(container.querySelector('[role="dialog"]')?.textContent).toContain(
      '招待のリンクに使うトークンが保存されていません',
    );
  });

  /** 本文の欄へ、ファイルの貼り付けを起こす。 */
  async function pasteFiles(files: File[], text = ''): Promise<Event> {
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', {
      value: { files, getData: () => text },
    });
    await act(async () => {
      container.querySelector('.cm-content')!.dispatchEvent(event);
    });
    return event;
  }

  it('画像を貼り付けると、アップロード中を示し、成功した画像だけを参照として本文へ挿入する。', async () => {
    let finish: () => void = () => {};
    vi.mocked(uploadCollabImages).mockImplementation(
      (options) =>
        new Promise((resolve) => {
          finish = () => {
            options.onUploaded({
              fileName: 'shot.png',
              r2Key: 'exp-7d/uploads/x/shot.png',
            });
            resolve([]);
          };
        }),
    );
    await mount();

    const event = await pasteFiles([
      new File(['x'], 'shot.png', { type: 'image/png' }),
    ]);

    expect(event.defaultPrevented).toBe(true);
    expect(container.textContent).toContain('画像をアップロード中です (1 件)');
    expect(container.querySelector('.cm-content')?.textContent).toBe(
      '最初の本文',
    );

    await act(async () => {
      finish();
    });
    await settle();

    expect(container.textContent).not.toContain('画像をアップロード中です');
    expect(container.querySelector('.cm-content')?.textContent).toContain(
      '![shot.png](/api/assets/exp-7d/uploads/x/shot.png)',
    );
  });

  it('画像の登録に失敗した場合は、本文を変えず、失敗の理由を示す。閉じると消える。', async () => {
    vi.mocked(uploadCollabImages).mockResolvedValue([
      { fileName: 'shot.png', message: '添付ファイルは20件までです。' },
    ]);
    await mount();

    await pasteFiles([new File(['x'], 'shot.png', { type: 'image/png' })]);
    await settle();

    expect(container.querySelector('.cm-content')?.textContent).toBe(
      '最初の本文',
    );
    const alert = [...container.querySelectorAll('[role="alert"]')].find(
      (element) => element.textContent?.includes('画像を挿入できませんでした'),
    );
    expect(alert?.textContent).toContain(
      'shot.png: 添付ファイルは20件までです。',
    );

    await act(async () => {
      (
        [...alert!.querySelectorAll('button')].find(
          (button) => button.textContent === '閉じる',
        ) as HTMLButtonElement
      ).click();
    });
    expect(container.textContent).not.toContain('画像を挿入できませんでした');
  });

  it('画像と文字が同時に載った貼り付けは、画像をアップロードせず、文字として貼り付ける。', async () => {
    await mount();

    await pasteFiles(
      [new File(['x'], 'cell.png', { type: 'image/png' })],
      '表のセル',
    );

    expect(uploadCollabImages).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain('画像をアップロード中です');
  });

  it('画像でない貼り付けは、取り込まずにエディタへ任せる。', async () => {
    await mount();

    await pasteFiles([new File(['x'], 'memo.txt', { type: 'text/plain' })]);

    expect(uploadCollabImages).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain('画像をアップロード中です');
  });

  it('編集できる人数の上限のために読み取り専用で参加した場合は、編集を無効にし、理由と再接続の操作を示す。', async () => {
    await mount();
    const editor = () => container.querySelector('.cm-content');
    expect(editor()?.getAttribute('contenteditable')).toBe('true');
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, COLLAB_MESSAGE_STATUS);
    encoding.writeVarString(
      encoder,
      JSON.stringify({ type: 'readonly', reason: 'full' }),
    );

    await act(async () => {
      room.created[0].deliver(encoding.toUint8Array(encoder));
    });
    await settle();

    expect(editor()?.getAttribute('contenteditable')).toBe('false');
    expect(container.textContent).toContain('閲覧のみで参加しています');
    const restart = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === '再接続する',
    ) as HTMLButtonElement;
    await act(async () => {
      restart.click();
    });
    expect(onRestart).toHaveBeenCalledTimes(1);
  });

  it('プレビューを隠すと、プレビューを作らず、表示すると作る。', async () => {
    await mount();
    expect(container.querySelector('.prose')).not.toBeNull();
    const toggle = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === 'プレビューを隠す',
    ) as HTMLButtonElement;

    await act(async () => {
      toggle.click();
    });
    expect(container.querySelector('.prose')).toBeNull();
    expect(toggle.textContent).toBe('プレビューを表示');

    await act(async () => {
      toggle.click();
    });
    expect(container.querySelector('.prose')).not.toBeNull();
  });

  it('題名が伏せられた文書では、入力されるまで、題名の警告を出さない。', async () => {
    await mount('');

    const input = container.querySelector('#collab-title') as HTMLInputElement;
    expect(input.value).toBe('');
    expect(input.placeholder).toContain('変えるときだけ');
    expect(container.querySelector('#collab-title-hint')).toBeNull();
  });

  it('タブが出ない幅では、内容をタブの内容として扱わない。', async () => {
    await mount();

    expect(container.querySelectorAll('[role="tabpanel"]').length).toBe(0);
  });

  it('権限を確認できず終了した場合は、帯と再接続の操作を出し、編集を止める。', async () => {
    globalThis.fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ error: { message: '権限がありません。' } }),
          {
            status: 403,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
    ) as unknown as typeof fetch;

    await mount();

    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      '権限を確認できない',
    );
    const restart = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === '再接続する',
    ) as HTMLButtonElement;
    await act(async () => {
      restart.click();
    });
    expect(onRestart).toHaveBeenCalledTimes(1);
    expect(container.querySelector('a[href="/p/abc/edit"]')).not.toBeNull();
  });
});
