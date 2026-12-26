// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  COLLAB_CLOSE_DOCUMENT_GONE,
  COLLAB_MESSAGE_META,
  COLLAB_MESSAGE_SAVE,
  COLLAB_MESSAGE_STATUS,
} from '@patto-md/shared';
import * as encoding from 'lib0/encoding';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as Y from 'yjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeRoom, peekMessageType } from '../../../test-utils/fakeRoom';
import { createCollabUser } from '../../../lib/collab/identity';
import { uploadCollabImages } from '../../../lib/collab/imageUpload';
import { encodeAwarenessMessage } from '../../../lib/collab/messages';
import { CollabWorkspace } from '../CollabWorkspace';
// 本文の入力欄は `React.lazy` で読み込まれる。読み込みの時間は実行環境で大きく変わるため、
// テストの前に済ませて、`settle` の固定の待ちに含めない。
import '../CollabEditor';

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
  const originalWebSocket = globalThis.WebSocket;
  const onLeave = vi.fn();
  const onRestart = vi.fn();

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    room = new FakeRoom('最初の本文');
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ ticket: 't', expiresAt: 'x', role: 'edit' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
      ),
    );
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

  /**
   * 画面本体を描画して、参加が落ち着くまで待つ。
   *
   * 参加の直後は本文へフォーカスが移る。happy-dom は、ブラウザと違って `selectionchange` を同期的に発火し、
   * フォーカスのあるエディタの更新が入れ子になって失敗するため、`keepFocus` を指定しなければフォーカスを外す。
   */
  async function mount(
    initialTitle = '週次ふりかえり',
    documentId = 'abc',
    revisionsEnabled: boolean | null = null,
    turnstileSiteKey = '',
    keepFocus = false,
  ) {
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
          turnstileSiteKey={turnstileSiteKey}
          revisionsEnabled={revisionsEnabled}
          onLeave={onLeave}
          onRestart={onRestart}
        />,
      );
    });
    await settle();
    if (!keepFocus && document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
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

  it('「保存」の説明と、文書の欄の案内は、履歴の保存の有無に合わせる。', async () => {
    await mount('週次ふりかえり', 'abc', true);
    expect(findButton('保存').title).toBe(
      'いまの内容を保存し、履歴に版を加える',
    );
    expect(container.textContent).toContain('履歴の保存が有効です');
    expect(container.textContent).not.toContain('版を残す');

    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    await mount('週次ふりかえり', 'abc', false);
    expect(findButton('保存').title).toBe('いまの内容を、文書へ保存する');
    expect(container.textContent).toContain('履歴の保存が無効です');
  });

  it('編集すると、未保存のチップに変わり、「保存」が使える。', async () => {
    await mount();
    const saveButton = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === '保存',
    ) as HTMLButtonElement;
    expect(saveButton.getAttribute('aria-disabled')).toBe('true');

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
    expect(saveButton.getAttribute('aria-disabled')).toBe('false');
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
    expect(document.activeElement).toBe(tabs[1]);
    expect(tabs[1].id).toBe('collab-tab-preview');
    expect(tabs[1].getAttribute('aria-controls')).toBe('collab-panel-preview');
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

  it('狭い幅の配置では、横に長い表やコードで、列が画面の幅を超えて広がらない。', async () => {
    await mount();

    const layout = container.querySelector(
      '#collab-panel-preview',
    )?.parentElement;
    expect(layout?.classList).toContain('grid-cols-1');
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

  /** 本文の先頭へ追記し、未保存の状態にする。 */
  async function editBody(text = '追記') {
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
      view.dispatch({ changes: { from: 0, insert: text } });
    });
  }

  /** 部屋から、保存の通知を届ける。 */
  async function deliverSaved(pending: boolean) {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, COLLAB_MESSAGE_STATUS);
    encoding.writeVarString(
      encoder,
      JSON.stringify({
        type: 'saved',
        updatedAt: '2026-12-19T00:00:00.000Z',
        pending,
      }),
    );
    await act(async () => {
      room.created[0].deliver(encoding.toUint8Array(encoder));
    });
  }

  /** 部屋から、保存の失敗の通知を届ける。 */
  async function deliverSaveError() {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, COLLAB_MESSAGE_STATUS);
    encoding.writeVarString(
      encoder,
      JSON.stringify({
        type: 'error',
        reason: 'failed',
        message: '保存に失敗しました。',
      }),
    );
    await act(async () => {
      room.created[0].deliver(encoding.toUint8Array(encoder));
    });
  }

  /** 別の参加者が加わったことを、部屋から届ける。 */
  async function joinOtherPeer(name: string) {
    const other = new awarenessProtocol.Awareness(new Y.Doc());
    other.setLocalStateField(
      'user',
      createCollabUser(name, other.doc.clientID),
    );
    const message = encodeAwarenessMessage(
      awarenessProtocol.encodeAwarenessUpdate(other, [other.doc.clientID]),
    );
    await act(async () => {
      room.created[0].deliver(message);
    });
    await settle();
    return other;
  }

  /** 別の参加者が離れたことを、部屋から届ける。 */
  async function leaveOtherPeer(other: awarenessProtocol.Awareness) {
    other.setLocalState(null);
    const message = encodeAwarenessMessage(
      awarenessProtocol.encodeAwarenessUpdate(other, [other.doc.clientID]),
    );
    await act(async () => {
      room.created[0].deliver(message);
    });
    await settle();
  }

  function findButton(label: string, scope = 'button'): HTMLButtonElement {
    return [...container.querySelectorAll(scope)].find(
      (button) => button.textContent === label,
    ) as HTMLButtonElement;
  }

  it('確認で「終える」を選ぶと、接続を終了して、離れる通知を出す。', async () => {
    await mount();
    await act(async () => {
      findButton('同時編集を終える').click();
    });
    const confirm = findButton('終える', '[role="dialog"] button');

    await act(async () => {
      confirm.click();
    });

    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });

  it('自分だけの場合は「終える」と表し、ほかの参加者への注記を出さない。', async () => {
    await mount();
    await act(async () => {
      findButton('同時編集を終える').click();
    });

    const dialog = container.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('同時編集を終えますか');
    expect(dialog.textContent).not.toContain('中断されません');
    expect(findButton('退出する')).toBeUndefined();
    expect(findButton('退出する', '[role="dialog"] button')).toBeUndefined();
  });

  it('ほかの参加者がいる場合は「退出」と表し、退出しても相手の同時編集が続くことを伝える。', async () => {
    await mount();
    await joinOtherPeer('佐藤');
    expect(findButton('同時編集を終える')).toBeUndefined();
    await act(async () => {
      findButton('退出する').click();
    });

    const dialog = container.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('退出しますか');
    expect(dialog.textContent).toContain(
      'あなたが退出しても、ほかの参加者の同時編集は中断されません。',
    );
    await act(async () => {
      findButton('退出する', '[role="dialog"] button').click();
    });
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('確認を開いている間に、ほかの参加者が離れても、確認の文言は入れ替わらない。', async () => {
    await mount();
    const other = await joinOtherPeer('佐藤');
    await act(async () => {
      findButton('退出する').click();
    });

    await leaveOtherPeer(other);

    const dialog = container.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('退出しますか');
    expect(dialog.textContent).toContain('中断されません');
  });

  it('保存を待っている間は、本文を編集できない。', async () => {
    await mount();
    await editBody();
    await act(async () => {
      findButton('同時編集を終える').click();
    });

    await act(async () => {
      findButton('保存して終える', '[role="dialog"] button').click();
    });

    expect(
      container.querySelector('.cm-content')?.getAttribute('contenteditable'),
    ).toBe('false');
  });

  it('未保存の編集がある場合は、保存を要求し、保存の通知が届いてから離れる。', async () => {
    await mount();
    await editBody();
    await act(async () => {
      findButton('同時編集を終える').click();
    });
    expect(container.querySelector('[role="dialog"]')?.textContent).toContain(
      '未保存の編集は、いま保存します。',
    );

    await act(async () => {
      findButton('保存して終える', '[role="dialog"] button').click();
    });

    const sentTypes = room.created
      .flatMap((socket) => socket.sent)
      .map(peekMessageType);
    expect(sentTypes).toContain(COLLAB_MESSAGE_SAVE);
    expect(onLeave).not.toHaveBeenCalled();
    expect(container.querySelector('[role="dialog"]')?.textContent).toContain(
      '保存しています',
    );

    await deliverSaved(false);

    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });

  it('保存の待ちの間に保存が失敗した場合は、離れずに失敗を示し、もう一度押せる。', async () => {
    await mount();
    await editBody();
    await act(async () => {
      findButton('同時編集を終える').click();
    });
    await act(async () => {
      findButton('保存して終える', '[role="dialog"] button').click();
    });

    await deliverSaveError();
    await settle();

    expect(onLeave).not.toHaveBeenCalled();
    const dialog = container.querySelector('[role="dialog"]')!;
    expect(dialog.querySelector('[role="alert"]')?.textContent).toContain(
      '保存を完了できませんでした',
    );
    expect(
      findButton('保存して終える', '[role="dialog"] button'),
    ).toBeDefined();

    await act(async () => {
      findButton('保存して終える', '[role="dialog"] button').click();
    });
    expect(onLeave).not.toHaveBeenCalled();
    await deliverSaved(false);
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('保存の失敗を示した確認を閉じて開き直すと、失敗の表示は消えている。', async () => {
    await mount();
    await editBody();
    await act(async () => {
      findButton('同時編集を終える').click();
    });
    await act(async () => {
      findButton('保存して終える', '[role="dialog"] button').click();
    });
    await deliverSaveError();
    await settle();
    expect(
      container.querySelector('[role="dialog"] [role="alert"]'),
    ).not.toBeNull();

    await act(async () => {
      findButton('キャンセル', '[role="dialog"] button').click();
    });
    await act(async () => {
      findButton('同時編集を終える').click();
    });

    expect(
      container.querySelector('[role="dialog"] [role="alert"]'),
    ).toBeNull();
  });

  it('保存の待ちの間に接続が切れた場合は、離れずに失敗を示す。', async () => {
    await mount();
    await editBody();
    await act(async () => {
      findButton('同時編集を終える').click();
    });
    await act(async () => {
      findButton('保存して終える', '[role="dialog"] button').click();
    });

    await act(async () => {
      room.created[0].closeFromServer(1006);
    });
    await settle();

    expect(onLeave).not.toHaveBeenCalled();
    expect(
      container.querySelector('[role="dialog"] [role="alert"]')?.textContent,
    ).toContain('保存を完了できませんでした');
  });

  it('保存の通知が届かなくても、待ち時間が尽きたら離れる。', async () => {
    await mount();
    await editBody();
    await act(async () => {
      findButton('同時編集を終える').click();
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await act(async () => {
        findButton('保存して終える', '[role="dialog"] button').click();
      });
      expect(onLeave).not.toHaveBeenCalled();

      // 保存を待つ間は、Esc キーでは取りやめにならない。
      await act(async () => {
        document.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
        );
      });
      expect(container.querySelector('[role="dialog"]')).not.toBeNull();

      await act(async () => {
        vi.advanceTimersByTime(5_000);
      });

      expect(onLeave).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  /** 画面の条件を、条件の文字列ごとに差し替える。戻す関数を返す。 */
  function stubMatchMedia(matcher: (query: string) => boolean): () => void {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: matcher(query),
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    return () => {
      window.matchMedia = originalMatchMedia;
    };
  }

  it('スマートフォン (狭い幅で、主な入力が指) では、閲覧のみとし、本文と題名を編集できない。', async () => {
    const restore = stubMatchMedia(() => true);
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
      restore();
    }
  });

  it('パソコンで幅を狭めても、編集でき、配置だけがタブになる。', async () => {
    // 幅の条件だけが一致し、主な入力は指ではない。
    const restore = stubMatchMedia(
      (query) => query.includes('max-width') && !query.includes('pointer'),
    );
    try {
      await mount();

      expect(container.textContent).not.toContain('閲覧のみです');
      expect(
        container.querySelector('.cm-content')?.getAttribute('contenteditable'),
      ).toBe('true');
      expect(
        (container.querySelector('#collab-title') as HTMLInputElement).readOnly,
      ).toBe(false);
      expect(
        container.querySelector('#collab-panel-edit')?.getAttribute('role'),
      ).toBe('tabpanel');
      // 狭い配置では、見えていないプレビューを作らない。
      expect(container.querySelector('.prose')).toBeNull();
    } finally {
      restore();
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

  it('題名は、入力が止まってから 500ms 後に送り、空の題名は送らない。', async () => {
    await mount();
    const input = container.querySelector('#collab-title') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!;
    /** 題名の入力欄の値を変える。 */
    const type = (value: string) =>
      act(async () => {
        setter.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    /** 部屋へ送った題名の通知を返す。 */
    const metaMessages = () =>
      room.created
        .flatMap((socket) => socket.sent)
        .filter((message) => peekMessageType(message) === COLLAB_MESSAGE_META);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await type('   ');
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
      expect(metaMessages()).toHaveLength(0);

      await type('次の題名');
      await act(async () => {
        vi.advanceTimersByTime(499);
      });
      expect(metaMessages()).toHaveLength(0);

      await act(async () => {
        vi.advanceTimersByTime(1);
      });
      expect(metaMessages()).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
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
    expect(
      container
        .querySelector('[role="dialog"]')
        ?.getAttribute('aria-describedby'),
    ).toBe('collab-leave-body');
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
      invite.focus();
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
      expect(document.activeElement?.textContent).toBe('閉じる');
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
        document.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
        );
      });
      expect(container.querySelector('[role="dialog"]')).toBeNull();
      expect(document.activeElement).toBe(invite);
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
    const scrollSpy = vi.spyOn(HTMLElement.prototype, 'scrollIntoView');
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
    // 欄が下に回る幅でも見えるように、失敗の表示まで移す。
    expect(scrollSpy.mock.contexts).toContain(alert);
    // 表示が残ったまま次の失敗が起きても、もう一度移す。
    scrollSpy.mockClear();
    vi.mocked(uploadCollabImages).mockRejectedValueOnce(
      new Error('通信に失敗しました。'),
    );
    await pasteFiles([new File(['y'], 'next.png', { type: 'image/png' })]);
    await settle();
    expect(scrollSpy.mock.contexts).toContain(
      [...container.querySelectorAll('[role="alert"]')].find((element) =>
        element.textContent?.includes('画像を挿入できませんでした'),
      ),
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

  it('ボット検証に失敗している間の貼り付けは、検証の失敗を理由として示すことに成功。', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('turnstile', {
      render: (_: HTMLElement, options: TurnstileRenderOptions) => {
        options['error-callback']?.();
        return 'widget-id';
      },
      reset: vi.fn(),
      remove: vi.fn(),
    });
    await mount('週次ふりかえり', 'abc', null, 'site-key');

    await pasteFiles([new File(['x'], 'shot.png', { type: 'image/png' })]);

    expect(container.textContent).toContain(
      'ボット検証に失敗しました。検証の欄を確認してから、もう一度貼り付けてください。',
    );
    expect(uploadCollabImages).not.toHaveBeenCalled();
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

  it('768px からは入力欄とプレビューの 2 列にして参加者の欄を下に回し、1024px から 3 列にする。', async () => {
    await mount();

    const aside = container.querySelector('#collab-panel-people')!;
    const grid = aside.parentElement!;
    expect([...grid.classList]).toEqual(
      expect.arrayContaining([
        'md:grid-cols-2',
        'lg:grid-cols-[15rem_minmax(0,1fr)_minmax(0,0.8fr)]',
      ]),
    );
    expect([...aside.classList]).toEqual(
      expect.arrayContaining([
        'md:col-span-full',
        // 768px からは常に出し、1024px 以上は縦に並べる。
        'md:grid',
        'lg:col-span-1',
        'lg:block',
      ]),
    );
    // プレビューは入力欄と同じ高さにする。
    const preview = container.querySelector<HTMLElement>(
      '[role="region"][aria-label="プレビューの本文"]',
    )!;
    expect([...preview.classList]).toEqual(
      expect.arrayContaining(['md:h-130', 'md:overflow-y-auto']),
    );
    expect(preview.tabIndex).toBe(0);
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
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ error: { message: '権限がありません。' } }),
            {
              status: 403,
              headers: { 'Content-Type': 'application/json' },
            },
          ),
      ),
    );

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

  /** 画面の幅の条件 (`min-width` と `max-width`) を、指定の幅で判定させる。指での操作とはみなさない。 */
  function stubViewportWidth(width: number): () => void {
    return stubMatchMedia((query) => {
      const min = /min-width: (\d+)px/.exec(query);
      const max = /max-width: (\d+)px/.exec(query);
      return (
        !query.includes('pointer') &&
        (!min || width >= Number(min[1])) &&
        (!max || width <= Number(max[1])) &&
        Boolean(min || max)
      );
    });
  }

  it('参加した直後は本文へ、参加できなければ理由の帯へフォーカスを移す。', async () => {
    await mount('週次ふりかえり', 'abc', null, '', true);
    expect(document.activeElement).toBe(container.querySelector('.cm-content'));

    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 403 })),
    );
    await mount('週次ふりかえり', 'abc', null, '', true);

    expect(document.activeElement?.textContent).toContain('権限を確認できない');
  });

  it('始められなかった場合は、空の入力欄とプレビューを出さない。', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 403 })),
    );

    await mount();

    expect(container.querySelector('#collab-panel-edit')).toBeNull();
    expect(container.querySelector('#collab-panel-preview')).toBeNull();
    expect(container.textContent).not.toContain('0 文字');
    expect(container.textContent).not.toContain('それまでの編集は');
  });

  it('再接続中の退出の確認では、未保存の編集を保存できず、失われうることを示す。', async () => {
    await mount();
    await editBody();
    await act(async () => {
      room.created[0].closeFromServer(1006);
    });
    expect(container.textContent).toContain('再接続中');

    await act(async () => {
      findButton('同時編集を終える').click();
    });

    const dialog = container.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).not.toContain('未保存の編集はありません');
    expect(dialog.textContent).toContain('いまは保存できません');
    expect(
      findButton('保存せずに終える', '[role="dialog"] button'),
    ).toBeDefined();
  });

  it('編集中の「文書のページへ戻る」は、退出と同じ確認を出し、未保存の編集を保存してから離れる。', async () => {
    await mount();
    await editBody();
    const link = [...container.querySelectorAll('a')].find((element) =>
      element.textContent?.includes('文書のページへ戻る'),
    )!;
    const clickLink = async (init: MouseEventInit = {}) => {
      const event = new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        ...init,
      });
      await act(async () => {
        link.dispatchEvent(event);
      });
      return event;
    };

    // 新しいタブで開く操作は、そのまま通す。
    expect((await clickLink({ metaKey: true })).defaultPrevented).toBe(false);
    expect(container.querySelector('[role="dialog"]')).toBeNull();

    expect((await clickLink()).defaultPrevented).toBe(true);
    await act(async () => {
      findButton('保存して終える', '[role="dialog"] button').click();
    });
    expect(onLeave).not.toHaveBeenCalled();
    await deliverSaved(false);
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('「保存」を押して保存が済んだ後も、「保存」にフォーカスが残る。', async () => {
    await mount();
    await editBody();
    const save = findButton('保存');
    save.focus();
    await act(async () => {
      save.click();
    });

    await deliverSaved(false);

    expect(save.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(save);
  });

  it('タブで切り替える幅では、画像の挿入の失敗で参加者のタブを開き、閉じると本文へ戻る。', async () => {
    const restore = stubViewportWidth(700);
    vi.mocked(uploadCollabImages).mockResolvedValue([
      { fileName: 'shot.png', message: '添付ファイルは20件までです。' },
    ]);
    try {
      await mount();
      const isHidden = (id: string) =>
        container.querySelector(`#${id}`)!.classList.contains('hidden');
      expect(isHidden('collab-panel-people')).toBe(true);

      await pasteFiles([new File(['x'], 'shot.png', { type: 'image/png' })]);
      await settle();

      expect(isHidden('collab-panel-people')).toBe(false);
      expect(isHidden('collab-panel-edit')).toBe(true);
      expect(document.activeElement).toBe(findButton('閉じる'));

      await act(async () => {
        findButton('閉じる').click();
      });

      expect(isHidden('collab-panel-edit')).toBe(false);
      expect(document.activeElement).toBe(
        container.querySelector('.cm-content'),
      );
    } finally {
      restore();
    }
  });

  it.each([
    [1280, ['people', 'edit', 'preview']],
    [900, ['edit', 'preview', 'people']],
    [700, ['edit', 'preview', 'people']],
  ])(
    '幅 %ipx では、欄の並びと Tab の順を、見た目の順にそろえる。',
    async (width, order) => {
      const restore = stubViewportWidth(width);
      try {
        await mount();

        expect(
          [...container.querySelectorAll('[id^="collab-panel-"]')].map(
            (panel) => panel.id.replace('collab-panel-', ''),
          ),
        ).toEqual(order);
      } finally {
        restore();
      }
    },
  );

  it('切断した後は、ボット検証の欄を出さない。', async () => {
    const remove = vi.fn();
    vi.stubGlobal('turnstile', {
      render: () => 'widget-id',
      reset: vi.fn(),
      remove,
    });
    await mount('週次ふりかえり', 'abc', null, 'site-key');
    expect(remove).not.toHaveBeenCalled();

    await act(async () => {
      room.created[0].closeFromServer(COLLAB_CLOSE_DOCUMENT_GONE);
    });
    await settle();

    expect(container.textContent).toContain('手元の本文をコピー');
    expect(container.querySelector('.cm-content')).not.toBeNull();
    expect(remove).toHaveBeenCalled();
  });
});
