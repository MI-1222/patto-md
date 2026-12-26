// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { PasscodeUnlockCard } from '../PasscodeUnlockCard';
import { saveDocumentTokens } from '../../../lib/storage';
import {
  reloadAfterUnlock,
  UNLOCK_NOT_KEPT_MESSAGE,
} from '../../../lib/viewer/unlockAttempt';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** テスト用のドキュメントID。 */
const DOCUMENT_ID = 'AbCdEf123456';
/** テスト用の編集トークン。 */
const EDIT_TOKEN = `pt_edt_${'a'.repeat(43)}`;
/** テスト用の共同編集トークン。 */
const MODIFY_TOKEN = `pt_mod_${'c'.repeat(43)}`;

describe('PasscodeUnlockCard 解錠画面', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    window.localStorage.clear();
    window.location.hash = '';
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await act(async () => {
      root.unmount();
    });
    container.remove();
    window.localStorage.clear();
    window.location.hash = '';
  });

  /** 解錠画面を描画する。 */
  async function renderCard(): Promise<void> {
    await act(async () => {
      root.render(
        <PasscodeUnlockCard documentId={DOCUMENT_ID} title="保護された文書" />,
      );
    });
  }

  it.each([
    ['編集トークンのみ', { editToken: EDIT_TOKEN }],
    ['共同編集トークンのみ', { modifyToken: MODIFY_TOKEN }],
    [
      '編集トークンと共同編集トークン',
      { editToken: EDIT_TOKEN, modifyToken: MODIFY_TOKEN },
    ],
  ])(
    '端末に%sが保存されていても、特権トークンの操作を表示しない。',
    async (_label, tokens) => {
      saveDocumentTokens(DOCUMENT_ID, tokens);

      await renderCard();

      expect(container.textContent).not.toContain('特権トークン');
      expect(container.textContent).not.toContain('トークンが存在します');
      const buttonLabels = Array.from(container.querySelectorAll('button')).map(
        (button) => button.textContent ?? '',
      );
      expect(buttonLabels.some((label) => label.includes('直接閲覧'))).toBe(
        false,
      );
    },
  );

  it('トークンの有無によらず、パスコードの入力欄と解除ボタンを表示する。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });

    await renderCard();

    expect(container.querySelector('#passcode-input')).not.toBeNull();
    expect(container.textContent).toContain('解除して閲覧する');
    expect(container.textContent).toContain('保護された文書');
  });

  it('区切りの無い長い題名を、カードの幅で折り返す。', async () => {
    await renderCard();

    expect(container.querySelector('h1')?.classList).toContain('wrap-anywhere');
  });

  it('題名を見出し (`h1`) にし、切り替えボタンにも Tab キーで移れるようにする。', async () => {
    await renderCard();

    expect(container.querySelector('h1')?.textContent).toBe('保護された文書');
    expect(
      container
        .querySelector('button[aria-label="パスコードを表示"]')
        ?.hasAttribute('tabindex'),
    ).toBe(false);
  });

  it('照合に失敗した理由を、読み上げの対象にする。', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network')));
    await renderCard();
    const input = container.querySelector<HTMLInputElement>('#passcode-input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )?.set?.call(input, 'secret');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    // 照合中に入力欄が無効になり、フォーカスが失われた状態にする。
    input.blur();

    await act(async () => {
      container
        .querySelector('form')!
        .dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        );
    });

    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'パスコード照合APIへの接続に失敗しました',
    );
    // 入力を残し、すぐに打ち直せるようにする。
    expect(input.value).toBe('secret');
    expect(document.activeElement).toBe(input);
  });

  it('照合に成功して読み直しても保護されたままなら、理由を 1 回だけ出す。', async () => {
    vi.spyOn(window.location, 'reload').mockImplementation(() => {});
    reloadAfterUnlock();

    await renderCard();

    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      UNLOCK_NOT_KEPT_MESSAGE,
    );

    await act(async () => root.unmount());
    root = createRoot(container);
    await renderCard();

    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('送信ボタンの押下時の縮小は、押せる状態のときに限る。', async () => {
    await renderCard();

    // Chromium は無効のボタンにも :active を当てるため、
    // 押下の縮小には enabled の修飾を重ねる必要がある。
    const submitButton = container.querySelector<HTMLButtonElement>(
      'button[type="submit"]',
    );
    expect(submitButton).not.toBeNull();
    expect(submitButton?.disabled).toBe(true);
    // 共通の主要ボタンを使い、縮小は色と合わせて滑らかに変える。
    expect([...submitButton!.classList]).toEqual(
      expect.arrayContaining([
        'bg-primary',
        'transition-[color,background-color,scale]!',
      ]),
    );
    const pressScaleClasses = Array.from(submitButton?.classList ?? []).filter(
      (className) => {
        const variants = className.split(':');
        const utility = variants.pop() ?? '';
        return utility.startsWith('scale-') && variants.includes('active');
      },
    );
    expect(pressScaleClasses.length).toBeGreaterThan(0);
    for (const className of pressScaleClasses) {
      expect(className.split(':')).toContain('enabled');
    }
  });
});
