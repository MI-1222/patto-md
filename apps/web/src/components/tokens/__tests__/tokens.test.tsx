// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { TokenList } from '../TokenList';
import { findFontSizeClass } from '../../../test-utils/fontSize';
import { TokenCreateModal } from '../TokenCreateModal';
import { TokenRevealModal } from '../TokenRevealModal';
import { CLI_INSTALL_COMMAND, ClientSetupGuide } from '../ClientSetupGuide';
import { UserTokensContainer } from '../UserTokensContainer';
import type {
  AuthUser,
  CreatePatResponse,
  UserApiTokenItem,
} from '@patto-md/shared';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('パーソナルアクセストークン(PAT)管理UIコンポーネントの動作検証', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    vi.restoreAllMocks();
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.useRealTimers();
  });

  describe('TokenList コンポーネント', () => {
    const mockTokens: UserApiTokenItem[] = [
      {
        id: 'token-1',
        name: 'CLI Publishing Token',
        tokenMasked: 'pmd_pat_...1234',
        scopes: ['documents:read', 'documents:write'],
        expiresAt: new Date(Date.now() + 86400000 * 30).toISOString(),
        lastUsedAt: new Date(Date.now() - 1000 * 60 * 10).toISOString(),
        createdAt: new Date().toISOString(),
      },
      {
        id: 'token-2',
        name: 'Expired Agent Token',
        tokenMasked: 'pmd_pat_...abcd',
        scopes: ['documents:read'],
        expiresAt: new Date(Date.now() - 86400000).toISOString(),
        lastUsedAt: null,
        createdAt: new Date().toISOString(),
      },
    ];

    it('トークンが0件の場合は空状態の案内だけを出し、発行のボタンは持たない。', async () => {
      await act(async () => {
        root.render(
          <TokenList tokens={[]} onDeleteToken={vi.fn()} isDeletingId={null} />,
        );
      });

      expect(container.textContent).toContain(
        'パーソナルアクセストークンは未発行です。',
      );
      expect(container.querySelector('button')).toBeNull();
    });

    it('発行済みトークンの一覧情報(名前、マスク、スコープ、期限)が正しく描画される。', async () => {
      const onDeleteToken = vi.fn();

      await act(async () => {
        root.render(
          <TokenList
            tokens={mockTokens}
            onDeleteToken={onDeleteToken}
            isDeletingId={null}
          />,
        );
      });

      expect(container.textContent).toContain('CLI Publishing Token');
      expect(container.textContent).toContain('pmd_pat_...1234');
      expect(container.textContent).toContain('read');
      expect(container.textContent).toContain('write');
      expect(container.textContent).toContain('Expired Agent Token');
      expect(container.textContent).toContain('期限切れ');
      expect(container.textContent).toContain('未使用');
    });

    it('有効期限が24時間未満の場合は時間・分単位で残り時間を表示する。', async () => {
      const expiringTokens: UserApiTokenItem[] = [
        {
          id: 'token-hours',
          name: 'Hours Token',
          tokenMasked: 'pmd_pat_...2222',
          scopes: ['documents:read'],
          expiresAt: new Date(
            Date.now() + 1000 * 60 * 60 * 3 + 1000 * 60 * 30,
          ).toISOString(),
          lastUsedAt: null,
          createdAt: new Date().toISOString(),
        },
        {
          id: 'token-minutes',
          name: 'Minutes Token',
          tokenMasked: 'pmd_pat_...3333',
          scopes: ['documents:read'],
          expiresAt: new Date(Date.now() + 1000 * 60 * 25).toISOString(),
          lastUsedAt: null,
          createdAt: new Date().toISOString(),
        },
      ];

      await act(async () => {
        root.render(
          <TokenList
            tokens={expiringTokens}
            onDeleteToken={vi.fn()}
            isDeletingId={null}
          />,
        );
      });

      expect(container.textContent).toContain('残り3時間');
      expect(container.textContent).toContain('残り25分');
    });

    it('有効期限の表示の文字は、表とカードのどちらでも 12px 以上にする。', async () => {
      await act(async () => {
        root.render(
          <TokenList
            tokens={mockTokens}
            onDeleteToken={vi.fn()}
            isDeletingId={null}
          />,
        );
      });

      const labels = Array.from(container.querySelectorAll('span, td')).filter(
        (element) =>
          element.childElementCount === 0 &&
          element.textContent?.trim() === '期限切れ',
      );
      expect(labels).toHaveLength(2);
      for (const element of labels) {
        expect(findFontSizeClass(element)).toBe('text-xs');
      }
    });

    it('失効の確認の文と操作の文字は、表とカードのどちらでも 12px 以上にする。', async () => {
      await act(async () => {
        root.render(
          <TokenList
            tokens={mockTokens}
            onDeleteToken={vi.fn()}
            isDeletingId={null}
          />,
        );
      });
      await act(async () => {
        container
          .querySelector<HTMLButtonElement>('button[title="トークンを失効"]')
          ?.click();
      });

      // 確認の表示の開閉は、表とカードで共有している。
      const targets = Array.from(
        container.querySelectorAll('p, button'),
      ).filter((element) =>
        /失効させますか|^(キャンセル|失効する)$/.test(
          element.textContent?.trim() ?? '',
        ),
      );
      // 表とカードのそれぞれに、確認の文と 2 つの操作がある。
      expect(targets).toHaveLength(6);
      for (const element of targets) {
        // `text-xs` は 12px、`text-sm` は 14px。
        expect(['text-xs', 'text-sm']).toContain(findFontSizeClass(element));
      }
    });

    /** 一覧を描画し、指定した行の失効の確認を開く。 */
    const openRevokeConfirm = async (
      onDeleteToken: (tokenId: string) => Promise<void>,
      index = 0,
    ) => {
      const headingRef = React.createRef<HTMLHeadingElement>();
      const render = (tokens: UserApiTokenItem[]) =>
        act(async () => {
          root.render(
            <>
              <h2 ref={headingRef} tabIndex={-1}>
                見出し
              </h2>
              <TokenList
                tokens={tokens}
                onDeleteToken={onDeleteToken}
                isDeletingId={null}
                headingRef={headingRef}
              />
            </>,
          );
        });
      await render(mockTokens);
      const button = revokeButton(mockTokens[index]!.id);
      await act(async () => {
        button.focus();
        button.click();
      });
      return { render, heading: headingRef.current };
    };

    /** 表の側の、指定したトークンの「失効」のボタン。 */
    const revokeButton = (tokenId: string) =>
      container.querySelector<HTMLButtonElement>(
        `table [data-revoke-token="${tokenId}"]`,
      )!;

    /** 表の側の、文言が一致するボタン。 */
    const tableButton = (label: string) =>
      Array.from(
        container.querySelectorAll<HTMLButtonElement>('table button'),
      ).find((element) => element.textContent === label)!;

    it('失効の確認は、表とカードのどちらでも名前、影響、戻せないことを書く。', async () => {
      await openRevokeConfirm(vi.fn());

      const messages = Array.from(container.querySelectorAll('p')).filter(
        (element) => element.textContent?.includes('失効させますか'),
      );
      expect(messages).toHaveLength(2);
      for (const message of messages) {
        expect(message.textContent).toContain('「CLI Publishing Token」');
        expect(message.textContent).toContain('接続は止まり');
        expect(message.textContent).toContain('元に戻せません');
      }
    });

    it('失効の確認は「キャンセル」にフォーカスを置き、閉じると対象の行へ戻す。', async () => {
      await openRevokeConfirm(vi.fn());
      // 表とカードの両方にあるため、文言で確かめる。
      expect(document.activeElement?.textContent).toBe('キャンセル');

      await act(async () => {
        tableButton('キャンセル').focus();
        tableButton('キャンセル').click();
      });

      expect(container.textContent).not.toContain('失効させますか');
      expect(document.activeElement).toBe(revokeButton('token-1'));
    });

    it('表が隠れていてフォーカスを受けない場合は、カードのボタンへ戻すことに成功。', async () => {
      await openRevokeConfirm(vi.fn());
      // happy-dom は CSS で隠した要素にもフォーカスを当てるため、表のボタンが受けない状態を代役で作る。
      vi.spyOn(revokeButton('token-1'), 'focus').mockImplementation(() => {});

      await act(async () => {
        tableButton('キャンセル').focus();
        tableButton('キャンセル').click();
      });

      const focused = document.activeElement as HTMLElement;
      expect(focused.dataset.revokeToken).toBe('token-1');
      expect(focused.closest('table')).toBeNull();
    });

    it.each([
      { name: '次の行のボタン', index: 0 },
      { name: '見出し (次の行が無い場合)', index: 1 },
    ])('失効に成功すると、$nameへフォーカスを移す。', async ({ index }) => {
      const rest = mockTokens.filter((_, position) => position !== index);
      let removeRow: () => Promise<void> = async () => {};
      const { render, heading } = await openRevokeConfirm(
        () => removeRow(),
        index,
      );
      removeRow = async () => {
        void render(rest);
      };

      await act(async () => {
        tableButton('失効する').focus();
        tableButton('失効する').click();
      });

      expect(document.activeElement).toBe(
        index === 0 ? revokeButton('token-2') : heading,
      );
    });

    it('失効に失敗すると、対象の行に理由を出し、その行のボタンへフォーカスを戻す。', async () => {
      await openRevokeConfirm(
        vi.fn().mockRejectedValue(new Error('失効できませんでした。')),
      );

      await act(async () => {
        tableButton('失効する').focus();
        tableButton('失効する').click();
      });

      const row = revokeButton('token-1').closest('tr')!;
      const alert = row.nextElementSibling?.querySelector('[role="alert"]');
      expect(alert?.textContent).toBe('失効できませんでした。');
      expect(container.textContent).not.toContain('失効させますか');
      expect(document.activeElement).toBe(revokeButton('token-1'));
    });

    it('失効ボタンをクリックすると行内にインライン確認UIが展開され、失効できる。', async () => {
      const onDeleteToken = vi.fn().mockResolvedValue(undefined);

      await act(async () => {
        root.render(
          <TokenList
            tokens={mockTokens}
            onDeleteToken={onDeleteToken}
            isDeletingId={null}
          />,
        );
      });

      // 失効ボタンをクリック。
      const revokeButtons = container.querySelectorAll<HTMLButtonElement>(
        'button[title="トークンを失効"]',
      );
      expect(revokeButtons.length).toBeGreaterThan(0);

      await act(async () => {
        revokeButtons[0].click();
      });

      // インライン確認メッセージが表示されることを確認。
      expect(container.textContent).toContain('失効させますか');
      expect(container.textContent).toContain('キャンセル');
      expect(container.textContent).toContain('失効する');

      // 確定ボタンをクリック。
      const confirmButton = Array.from(
        container.querySelectorAll('button'),
      ).find((b) => b.textContent?.includes('失効する'));
      expect(confirmButton).toBeDefined();

      await act(async () => {
        confirmButton?.click();
      });

      expect(onDeleteToken).toHaveBeenCalledWith('token-1');
    });
  });

  describe('TokenCreateModal コンポーネント', () => {
    it('開いたとき、外側の要素が不透明度のフェードで現れる。', async () => {
      await act(async () => {
        root.render(
          <TokenCreateModal
            isOpen={true}
            onClose={vi.fn()}
            onCreateToken={vi.fn()}
          />,
        );
      });

      const overlay = container.querySelector('[role="dialog"]');
      expect(overlay?.classList.contains('animate-fade-in')).toBe(true);
    });

    it('開くと名前の入力欄へフォーカスを移し、Esc キーで閉じる。発行中は閉じない。', async () => {
      const onClose = vi.fn();
      const onCreateToken = vi.fn().mockReturnValue(new Promise(() => {}));
      await act(async () => {
        root.render(
          <TokenCreateModal
            isOpen={true}
            onClose={onClose}
            onCreateToken={onCreateToken}
          />,
        );
      });
      const input = container.querySelector<HTMLInputElement>('#token-name')!;
      expect(document.activeElement).toBe(input);
      const pressEscape = () =>
        act(async () => {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        });

      await pressEscape();
      expect(onClose).toHaveBeenCalledTimes(1);
      const clickBackdrop = () =>
        act(async () => {
          const overlay = container.querySelector('[role="dialog"]')!;
          overlay.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
          overlay.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        });
      await clickBackdrop();
      expect(onClose).toHaveBeenCalledTimes(2);

      await act(async () => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value',
        )?.set?.call(input, 'CLI');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => {
        container
          .querySelector('form')!
          .dispatchEvent(
            new Event('submit', { bubbles: true, cancelable: true }),
          );
      });
      expect(onCreateToken).toHaveBeenCalledTimes(1);

      await pressEscape();
      await clickBackdrop();
      expect(onClose).toHaveBeenCalledTimes(2);
    });

    it('isOpen が false の場合は何も描画しない。', async () => {
      await act(async () => {
        root.render(
          <TokenCreateModal
            isOpen={false}
            onClose={vi.fn()}
            onCreateToken={vi.fn()}
          />,
        );
      });

      expect(container.innerHTML).toBe('');
    });

    it('トークン名入力とスコープバリデーションが機能し、発行要求を送信できる。', async () => {
      const onClose = vi.fn();
      const onCreateToken = vi.fn().mockResolvedValue(undefined);

      await act(async () => {
        root.render(
          <TokenCreateModal
            isOpen={true}
            onClose={onClose}
            onCreateToken={onCreateToken}
          />,
        );
      });

      expect(container.textContent).toContain(
        '新規パーソナルアクセストークン発行',
      );

      const submitButton = Array.from(
        container.querySelectorAll('button'),
      ).find((b) => b.textContent?.includes('トークンを発行する'));
      expect(submitButton).toBeDefined();
      // トークン名未入力のため初期は disabled 状態。
      expect(submitButton?.disabled).toBe(true);

      // トークン名を入力。
      const input = container.querySelector<HTMLInputElement>('#token-name');
      expect(input).not.toBeNull();

      await act(async () => {
        const nativeSetter = Object.getOwnPropertyDescriptor(
          window.HTMLInputElement.prototype,
          'value',
        )?.set;
        nativeSetter?.call(input, 'My Custom PAT');
        input!.dispatchEvent(new Event('input', { bubbles: true }));
        input!.dispatchEvent(new Event('change', { bubbles: true }));
      });

      // 名前が入力されたため disabled を解除。
      expect(submitButton?.disabled).toBe(false);

      // フォーム送信。
      const form = container.querySelector('form');
      await act(async () => {
        form?.dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        );
      });

      expect(onCreateToken).toHaveBeenCalledWith({
        name: 'My Custom PAT',
        scopes: ['documents:read', 'documents:write'],
        expiration: '30days',
      });
      // 親がダイアログを開いたままでも、発行の後は入力欄を初期値に戻して、続けて使える。
      expect(input!.value).toBe('');
      expect(input!.disabled).toBe(false);
    });

    it('キャンセル操作または非表示時にフォーム入力状態が初期値にリセットされる。', async () => {
      const onClose = vi.fn();

      await act(async () => {
        root.render(
          <TokenCreateModal
            isOpen={true}
            onClose={onClose}
            onCreateToken={vi.fn()}
          />,
        );
      });

      const input = container.querySelector<HTMLInputElement>('#token-name');
      expect(input).not.toBeNull();

      // トークン名を入力。
      await act(async () => {
        const nativeSetter = Object.getOwnPropertyDescriptor(
          window.HTMLInputElement.prototype,
          'value',
        )?.set;
        nativeSetter?.call(input, 'Draft PAT Name');
        input!.dispatchEvent(new Event('input', { bubbles: true }));
        input!.dispatchEvent(new Event('change', { bubbles: true }));
      });

      expect(input?.value).toBe('Draft PAT Name');

      // キャンセルボタンをクリック。
      const cancelButton = Array.from(
        container.querySelectorAll('button'),
      ).find((b) => b.textContent?.includes('キャンセル'));
      expect(cancelButton).toBeDefined();

      await act(async () => {
        cancelButton?.click();
      });

      expect(onClose).toHaveBeenCalledTimes(1);

      // モーダルが再度開かれた際に入力値が空にリセットされていることを確認。
      await act(async () => {
        root.render(
          <TokenCreateModal
            isOpen={true}
            onClose={onClose}
            onCreateToken={vi.fn()}
          />,
        );
      });

      const newInput = container.querySelector<HTMLInputElement>('#token-name');
      expect(newInput?.value).toBe('');
    });

    it('親が閉じてから開き直すと、入力とエラーの表示が初期値に戻る。', async () => {
      const onCreateToken = vi.fn().mockImplementation(async () => {
        // 送信中に無効になった欄から、フォーカスが外れるブラウザの動きを再現する。
        (document.activeElement as HTMLElement).blur();
        throw new Error('発行できませんでした。');
      });
      const renderModal = async (isOpen: boolean) => {
        await act(async () => {
          root.render(
            <TokenCreateModal
              isOpen={isOpen}
              onClose={vi.fn()}
              onCreateToken={onCreateToken}
            />,
          );
        });
      };
      const nameInput = () =>
        container.querySelector<HTMLInputElement>('#token-name');

      await renderModal(true);
      await act(async () => {
        const nativeSetter = Object.getOwnPropertyDescriptor(
          window.HTMLInputElement.prototype,
          'value',
        )?.set;
        nativeSetter?.call(nameInput(), 'Draft PAT Name');
        nameInput()!.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => {
        container
          .querySelector('form')!
          .dispatchEvent(
            new Event('submit', { bubbles: true, cancelable: true }),
          );
      });
      const alert = container.querySelector('[role="alert"]');
      expect(alert?.textContent).toBe('発行できませんでした。');
      expect(document.activeElement).toBe(alert);

      await renderModal(false);
      expect(nameInput()).toBeNull();
      await renderModal(true);

      expect(nameInput()?.value).toBe('');
      expect(container.textContent).not.toContain('発行できませんでした。');
    });
  });

  describe('TokenRevealModal コンポーネント', () => {
    const mockCreatedToken: CreatePatResponse = {
      id: 'uuid-1',
      name: 'Created Token',
      token: 'pmd_pat_sample1234567890abcdef1234567890abcdef123',
      scopes: ['documents:read', 'documents:write'],
      expiresAt: '2026-12-01T12:00:00.000Z',
      createdAt: '2026-11-01T00:00:00.000Z',
    };

    it('開いたとき、外側の要素が不透明度のフェードで現れる。', async () => {
      await act(async () => {
        root.render(
          <TokenRevealModal token={mockCreatedToken} onClose={vi.fn()} />,
        );
      });

      const overlay = container.querySelector('[role="dialog"]');
      expect(overlay?.classList.contains('animate-fade-in')).toBe(true);
    });

    it('開くと平文トークンの欄へフォーカスを移し、Esc キーと背景のクリックでは閉じない。', async () => {
      const onClose = vi.fn();
      await act(async () => {
        root.render(
          <TokenRevealModal token={mockCreatedToken} onClose={onClose} />,
        );
      });
      const input = document.activeElement as HTMLInputElement;
      expect(input.id).toBe('revealed-token-input');
      expect([input.selectionStart, input.selectionEnd]).toEqual([
        0,
        mockCreatedToken.token.length,
      ]);

      const overlay = container.querySelector('[role="dialog"]')!;
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        overlay.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        overlay.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });

      expect(onClose).not.toHaveBeenCalled();
    });

    it('有効期限を `YYYY/MM/DD` の形式で表示。', async () => {
      await act(async () => {
        root.render(
          <TokenRevealModal token={mockCreatedToken} onClose={vi.fn()} />,
        );
      });

      expect(container.textContent).toContain('2026/12/01');
    });

    it('平文トークンと再取得不可の警告が表示され、明示的ボタンでのみ閉じられる。', async () => {
      const onClose = vi.fn();

      // クリップボード API のモック設定。
      const writeTextMock = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: writeTextMock,
        },
        configurable: true,
      });

      await act(async () => {
        root.render(
          <TokenRevealModal token={mockCreatedToken} onClose={onClose} />,
        );
      });

      expect(container.textContent).toContain(
        'このトークンは二度と表示されません。',
      );
      expect(container.textContent).toContain('Created Token');

      const input = container.querySelector<HTMLInputElement>(
        '#revealed-token-input',
      );
      expect(input?.value).toBe(mockCreatedToken.token);

      // コピーボタンをクリック。
      const copyButton = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.includes('コピー'),
      );
      expect(copyButton).toBeDefined();

      await act(async () => {
        copyButton?.click();
      });
      expect(writeTextMock).toHaveBeenCalledWith(mockCreatedToken.token);

      // 完了ボタンをクリック。
      const closeButton = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.includes('トークンを保存しました(閉じる)'),
      );
      expect(closeButton).toBeDefined();

      await act(async () => {
        closeButton?.click();
      });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('コピー完了の表示は、3 秒後に戻る。', async () => {
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: vi.fn().mockResolvedValue(undefined) },
        configurable: true,
      });
      await act(async () => {
        root.render(
          <TokenRevealModal token={mockCreatedToken} onClose={vi.fn()} />,
        );
      });
      const copyButton = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.startsWith('コピー'),
      )!;

      vi.useFakeTimers();
      await act(async () => {
        copyButton.click();
      });
      await act(async () => {
        vi.advanceTimersByTime(2999);
      });
      expect(copyButton.textContent).toContain('コピー完了');

      await act(async () => {
        vi.advanceTimersByTime(1);
      });
      expect(copyButton.textContent).toContain('コピー');
      expect(copyButton.textContent).not.toContain('コピー完了');
    });

    it('クリップボードコピー失敗時に手動コピーを促すエラー案内が表示される。', async () => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: vi.fn().mockRejectedValue(new Error('Permission denied')),
        },
        configurable: true,
      });

      await act(async () => {
        root.render(
          <TokenRevealModal token={mockCreatedToken} onClose={vi.fn()} />,
        );
      });

      const copyButton = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.includes('コピー'),
      );

      await act(async () => {
        copyButton?.click();
      });

      expect(container.textContent).toContain(
        'コピーに失敗しました。選択された文字列を手動でコピーしてください。',
      );
    });
  });

  describe('UserTokensContainer 統合コンポーネント', () => {
    const mockUser: AuthUser = {
      provider: 'github',
      providerUserId: '12345',
      username: 'Test Developer',
      avatarUrl: 'https://example.com/avatar.png',
    };

    it('未認証時はOAuthログイン誘導カードを表示する。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 401,
          json: async () => ({ user: null }),
        } as unknown as Response),
      );

      await act(async () => {
        root.render(
          <UserTokensContainer
            apiBaseUrl="http://localhost:8787"
            initialUser={null}
          />,
        );
      });

      expect(container.textContent).toContain('設定にはログインが必要です');
      expect(container.textContent).toContain('GitHubでログイン');
      expect(container.textContent).toContain('Discordでログイン');
    });

    it('ログイン状態の取得が API の障害で失敗した場合は、ログインを促さず、エラーと再試行を表示し、復旧後の再試行で一覧を表示する。', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      let isApiDown = true;
      vi.stubGlobal(
        'fetch',
        vi.fn().mockImplementation((url: string) => {
          if (url.includes('/api/auth/me')) {
            return Promise.resolve({
              ok: !isApiDown,
              status: isApiDown ? 503 : 200,
              json: async () => ({ user: mockUser }),
            } as unknown as Response);
          }
          if (url.includes('/api/user/tokens')) {
            return Promise.resolve({
              ok: true,
              status: 200,
              json: async () => ({
                tokens: [
                  {
                    id: 'tok-retry',
                    name: 'Retry Token',
                    tokenMasked: 'pmd_pat_...2222',
                    scopes: ['documents:read'],
                    expiresAt: null,
                    lastUsedAt: null,
                    createdAt: '2026-11-01T00:00:00.000Z',
                  },
                ],
              }),
            } as unknown as Response);
          }
          return Promise.reject(new Error(`Unhandled URL: ${url}`));
        }),
      );

      await act(async () => {
        root.render(
          <UserTokensContainer
            apiBaseUrl="http://localhost:8787"
            initialUser={null}
          />,
        );
      });

      expect(container.textContent).not.toContain('GitHubでログイン');
      expect(container.textContent).toContain('ログイン状態の取得に失敗');
      const retryButton = Array.from(container.querySelectorAll('button')).find(
        (button) => button.textContent === '再試行',
      );
      expect(retryButton).toBeDefined();

      isApiDown = false;
      await act(async () => {
        retryButton!.click();
      });

      expect(container.textContent).not.toContain('ログイン状態の取得に失敗');
      expect(container.textContent).toContain('Retry Token');
    });

    it('トークン一覧の取得が 401 で断られた場合は、セッションの期限切れを表示する。', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 401,
          json: async () => ({ error: { message: '認証が必要です。' } }),
        } as unknown as Response),
      );

      await act(async () => {
        root.render(
          <UserTokensContainer
            apiBaseUrl="http://localhost:8787"
            initialUser={mockUser}
          />,
        );
      });

      expect(container.textContent).toContain(
        'セッションの有効期限が切れました',
      );
      expect(container.textContent).toContain('再ログイン');
      expect(container.textContent).not.toContain('再試行');
    });

    it.each(['github', 'discord'] as const)(
      '期限切れの「再ログイン」は、ログイン中だった %s の認証へ向かう。',
      async (provider) => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.stubGlobal(
          'fetch',
          vi.fn().mockResolvedValue({
            ok: false,
            status: 401,
            json: async () => ({ error: { message: '認証が必要です。' } }),
          } as unknown as Response),
        );

        await act(async () => {
          root.render(
            <UserTokensContainer
              apiBaseUrl="http://localhost:8787"
              initialUser={{ ...mockUser, provider }}
            />,
          );
        });

        const relogin = Array.from(container.querySelectorAll('a')).find(
          (anchor) => anchor.textContent === '再ログイン',
        );
        expect(relogin?.getAttribute('href')).toContain(
          `/api/auth/${provider}?`,
        );
      },
    );

    it('利用者を画面の側で解決した場合も、「再ログイン」はその認証へ向かう。', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.stubGlobal(
        'fetch',
        vi.fn().mockImplementation((url: string) => {
          const isMe = url.includes('/api/auth/me');
          return Promise.resolve({
            ok: isMe,
            status: isMe ? 200 : 401,
            json: async () =>
              isMe
                ? { user: { ...mockUser, provider: 'discord' } }
                : { error: { message: '認証が必要です。' } },
          } as unknown as Response);
        }),
      );

      await act(async () => {
        root.render(<UserTokensContainer apiBaseUrl="http://localhost:8787" />);
      });

      const relogin = Array.from(container.querySelectorAll('a')).find(
        (anchor) => anchor.textContent === '再ログイン',
      );
      expect(relogin?.getAttribute('href')).toContain('/api/auth/discord?');
    });

    it('トークン一覧の取得が別の理由で失敗した場合は、文言に 401 を含んでいても、期限切れとして扱わない。', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 500,
          json: async () => ({
            error: { message: '内部コード 401 の障害です。' },
          }),
        } as unknown as Response),
      );

      await act(async () => {
        root.render(
          <UserTokensContainer
            apiBaseUrl="http://localhost:8787"
            initialUser={mockUser}
          />,
        );
      });

      expect(container.querySelector('[role="alert"]')?.textContent).toContain(
        '内部コード 401 の障害です。',
      );
      expect(container.textContent).toContain('一覧を表示できません。');
      expect(container.textContent).not.toContain('未発行です。');
      expect(container.textContent).not.toContain(
        'セッションの有効期限が切れました',
      );
      expect(container.textContent).not.toContain('再ログイン');
      expect(container.textContent).toContain('再試行');
    });

    it('トークンが無いときも、発行のボタンは 1 つだけ出す。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => ({ tokens: [] }),
        } as unknown as Response),
      );

      await act(async () => {
        root.render(
          <UserTokensContainer
            apiBaseUrl="http://localhost:8787"
            initialUser={mockUser}
          />,
        );
      });

      expect(container.textContent).toContain(
        'パーソナルアクセストークンは未発行です。',
      );
      expect(
        Array.from(container.querySelectorAll('button')).filter((button) =>
          button.textContent?.includes('新規トークンを発行'),
        ),
      ).toHaveLength(1);
    });

    /** トークン一覧の応答を固定して、トークン管理を描画する。 */
    const renderWithTokens = async (tokens: unknown[]) => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => ({ tokens }),
        } as unknown as Response),
      );
      await act(async () => {
        root.render(
          <UserTokensContainer
            apiBaseUrl="http://localhost:8787"
            initialUser={mockUser}
          />,
        );
      });
    };

    it('発行中にログインが切れたら、モーダルを閉じた後の欄に、理由と「再ログイン」を出す。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockImplementation(async (_url: string, init?: RequestInit) =>
          init?.method === 'POST'
            ? {
                ok: false,
                status: 401,
                json: async () => ({
                  error: { message: '認証が必要です。' },
                }),
              }
            : { ok: true, status: 200, json: async () => ({ tokens: [] }) },
        ),
      );
      await act(async () => {
        root.render(
          <UserTokensContainer
            apiBaseUrl="http://localhost:8787"
            initialUser={mockUser}
          />,
        );
      });
      const findButton = (label: string) =>
        Array.from(container.querySelectorAll('button')).find((button) =>
          button.textContent?.includes(label),
        )!;
      await act(async () => {
        findButton('新規トークンを発行').click();
      });
      const input = container.querySelector<HTMLInputElement>('#token-name')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value',
        )?.set?.call(input, 'CLI');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => {
        findButton('トークンを発行する').click();
      });
      await act(async () => {
        findButton('キャンセル').click();
      });

      expect(container.querySelector('[role="dialog"]')).toBeNull();
      expect(container.querySelector('[role="alert"]')?.textContent).toContain(
        'セッションの有効期限が切れました',
      );
      expect(findButton('新規トークンを発行').disabled).toBe(true);
      expect(document.activeElement?.textContent).toBe('再ログイン');
    });

    it('設定ガイドのタブは、選択中のタブと内容の領域を結び付ける。', async () => {
      await renderWithTokens([]);
      const mcpTab = Array.from(
        container.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
      ).find((tab) => tab.textContent === 'Claude等(MCP)')!;
      expect(mcpTab.getAttribute('aria-selected')).toBe('false');

      await act(async () => {
        mcpTab.click();
      });

      expect(mcpTab.getAttribute('aria-selected')).toBe('true');
      const panel = document.getElementById(
        mcpTab.getAttribute('aria-controls')!,
      );
      expect(panel?.getAttribute('aria-labelledby')).toBe(mcpTab.id);
      expect(panel?.textContent).toContain('mcpServers');
    });

    it('トークンが無いときは、接続の手順を閉じておく。', async () => {
      await renderWithTokens([]);

      const details = container.querySelector('details');
      expect(details?.open).toBe(false);
      // 見出し、タブ、手順を 1 つの枠にまとめ、見出しは重ねない。
      expect(details?.querySelector('summary')?.textContent).toBe(
        '外部クライアント設定ガイド',
      );
      expect(container.querySelectorAll('details h3')).toHaveLength(1);
      expect(details?.textContent).toContain('Claude等(MCP)');
      expect(details?.textContent).toContain(CLI_INSTALL_COMMAND);
    });

    it('トークンがあるときは、接続の手順を開いたまま出す。', async () => {
      await renderWithTokens([
        {
          id: 'token-1',
          name: 'CLI',
          tokenMasked: 'pmd_pat_...1234',
          scopes: ['documents:read'],
          expiresAt: null,
          lastUsedAt: null,
          createdAt: '2026-11-01T00:00:00.000Z',
        },
      ]);

      expect(container.querySelector('details')).toBeNull();
      expect(container.textContent).toContain(CLI_INSTALL_COMMAND);
    });

    it('トークン一覧の読み込み中は、接続の手順を出さない。', async () => {
      let release: () => void = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      vi.stubGlobal(
        'fetch',
        vi.fn().mockImplementation(async () => {
          await held;
          return {
            ok: true,
            status: 200,
            json: async () => ({ tokens: [] }),
          } as unknown as Response;
        }),
      );

      await act(async () => {
        root.render(
          <UserTokensContainer
            apiBaseUrl="http://localhost:8787"
            initialUser={mockUser}
          />,
        );
      });

      expect(container.textContent).toContain('トークン一覧を読み込み中');
      expect(container.textContent).not.toContain(CLI_INSTALL_COMMAND);

      await act(async () => {
        release();
      });

      expect(container.querySelector('details')?.textContent).toContain(
        CLI_INSTALL_COMMAND,
      );
    });

    it('トークン一覧を取得できなければ、接続の手順を開いて出し、再試行の間も残す。', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      let release: () => void = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      let isDown = true;
      vi.stubGlobal(
        'fetch',
        vi.fn().mockImplementation(async () => {
          if (isDown) {
            return { ok: false, status: 500, json: async () => ({}) };
          }
          await held;
          return {
            ok: true,
            status: 200,
            json: async () => ({ tokens: [] }),
          };
        }),
      );
      await act(async () => {
        root.render(
          <UserTokensContainer
            apiBaseUrl="http://localhost:8787"
            initialUser={mockUser}
          />,
        );
      });

      expect(container.querySelector('details')).toBeNull();
      expect(container.textContent).toContain(CLI_INSTALL_COMMAND);

      isDown = false;
      await act(async () => {
        Array.from(container.querySelectorAll('button'))
          .find((button) => button.textContent === '再試行')
          ?.click();
      });
      expect(container.querySelector('details')).toBeNull();
      expect(container.textContent).toContain(CLI_INSTALL_COMMAND);

      await act(async () => {
        release();
      });
      expect(container.querySelector('details')?.open).toBe(false);
    });

    it('最後のトークンを失効させると、接続の手順を閉じた形にする。', async () => {
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockImplementation(async (_url: string, init?: RequestInit) => ({
            ok: true,
            status: 200,
            json: async () =>
              init?.method === 'DELETE'
                ? { success: true }
                : {
                    tokens: [
                      {
                        id: 'token-1',
                        name: 'CLI',
                        tokenMasked: 'pmd_pat_...1234',
                        scopes: ['documents:read'],
                        expiresAt: null,
                        lastUsedAt: null,
                        createdAt: '2026-11-01T00:00:00.000Z',
                      },
                    ],
                  },
          })),
      );
      await act(async () => {
        root.render(
          <UserTokensContainer
            apiBaseUrl="http://localhost:8787"
            initialUser={mockUser}
          />,
        );
      });
      expect(container.querySelector('details')).toBeNull();

      const click = async (title: string) => {
        await act(async () => {
          Array.from(container.querySelectorAll('button'))
            .find((button) => (button.title || button.textContent) === title)
            ?.click();
        });
      };
      await click('トークンを失効');
      await click('失効する');

      expect(container.textContent).toContain(
        'パーソナルアクセストークンは未発行です。',
      );
      expect(container.querySelector('details')?.open).toBe(false);
    });

    it('発行すると平文の表示へ切り替わり、背景を不活性にしたまま、閉じると発行のボタンへフォーカスを戻す。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockImplementation((_url: string, init?: RequestInit) =>
          Promise.resolve({
            ok: true,
            status: init?.method === 'POST' ? 201 : 200,
            json: async () =>
              init?.method === 'POST'
                ? {
                    id: 'tok-new',
                    name: 'CLI',
                    token: `pmd_pat_${'a'.repeat(32)}`,
                    scopes: ['documents:read'],
                    expiresAt: null,
                    createdAt: '2026-11-01T00:00:00.000Z',
                  }
                : { tokens: [] },
          } as unknown as Response),
        ),
      );
      await act(async () => {
        root.render(
          <UserTokensContainer
            apiBaseUrl="http://localhost:8787"
            initialUser={mockUser}
          />,
        );
      });
      const trigger = Array.from(container.querySelectorAll('button')).find(
        (button) => button.textContent === '＋ 新規トークンを発行',
      )!;
      expect(container.querySelector('details')).not.toBeNull();
      trigger.focus();
      await act(async () => {
        trigger.click();
      });
      const input = container.querySelector<HTMLInputElement>('#token-name')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value',
        )?.set?.call(input, 'CLI');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => {
        container
          .querySelector('form')!
          .dispatchEvent(
            new Event('submit', { bubbles: true, cancelable: true }),
          );
      });

      // ダイアログにも手順があるため、画面側の手順が閉じた形でなくなったことを確かめる。
      expect(container.querySelector('details')).toBeNull();
      expect(document.activeElement?.id).toBe('revealed-token-input');
      expect(trigger.closest('[inert]')).not.toBeNull();

      await act(async () => {
        Array.from(container.querySelectorAll('button'))
          .find((button) =>
            button.textContent?.includes('トークンを保存しました'),
          )!
          .click();
      });

      expect(trigger.closest('[inert]')).toBeNull();
      expect(document.activeElement).toBe(trigger);
    });

    it('認証済みユーザーの場合にトークン一覧を取得・表示する。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockImplementation((url: string) => {
          if (url.includes('/api/auth/me')) {
            return Promise.resolve({
              ok: true,
              status: 200,
              json: async () => ({ user: mockUser }),
            } as unknown as Response);
          }
          if (url.includes('/api/user/tokens')) {
            return Promise.resolve({
              ok: true,
              status: 200,
              json: async () => ({
                tokens: [
                  {
                    id: 'tok-abc',
                    name: 'My Agent Token',
                    tokenMasked: 'pmd_pat_...9999',
                    scopes: ['documents:read'],
                    expiresAt: null,
                    lastUsedAt: null,
                    createdAt: '2026-11-01T00:00:00.000Z',
                  },
                ],
              }),
            } as unknown as Response);
          }
          return Promise.reject(new Error(`Unhandled URL: ${url}`));
        }),
      );

      await act(async () => {
        root.render(
          <UserTokensContainer
            apiBaseUrl="http://localhost:8787"
            initialUser={mockUser}
          />,
        );
      });

      expect(container.textContent).toContain('APIトークン設定 (PAT)');
      expect(container.textContent).toContain('My Agent Token');
      expect(container.textContent).toContain('pmd_pat_...9999');
    });

    it('initialUser が null の場合、マウント時にユーザー解決とトークン取得がそれぞれ1回のみ実行される(二重フェッチ防止)。', async () => {
      let authCallCount = 0;
      let tokensCallCount = 0;

      vi.stubGlobal(
        'fetch',
        vi.fn().mockImplementation((url: string) => {
          if (url.includes('/api/auth/me')) {
            authCallCount += 1;
            return Promise.resolve({
              ok: true,
              status: 200,
              json: async () => ({ user: mockUser }),
            } as unknown as Response);
          }
          if (url.includes('/api/user/tokens')) {
            tokensCallCount += 1;
            return Promise.resolve({
              ok: true,
              status: 200,
              json: async () => ({
                tokens: [
                  {
                    id: 'tok-once',
                    name: 'Once Token',
                    tokenMasked: 'pmd_pat_...1111',
                    scopes: ['documents:read'],
                    expiresAt: null,
                    lastUsedAt: null,
                    createdAt: '2026-11-01T00:00:00.000Z',
                  },
                ],
              }),
            } as unknown as Response);
          }
          return Promise.reject(new Error(`Unhandled URL: ${url}`));
        }),
      );

      await act(async () => {
        root.render(
          <UserTokensContainer
            apiBaseUrl="http://localhost:8787"
            initialUser={null}
          />,
        );
      });

      expect(authCallCount).toBe(1);
      expect(tokensCallCount).toBe(1);
      expect(container.textContent).toContain('Once Token');
    });
  });

  describe('ClientSetupGuide コンポーネント', () => {
    it('CLI ログインコマンドが接続先 API の URL を含み、PAT を引数に含めずにコピーできること。', async () => {
      const writeTextMock = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: writeTextMock,
        },
        configurable: true,
      });

      const sampleToken = 'pmd_pat_sample1234567890abcdef1234567890abcdef123';
      const expectedCommand =
        'patto-md login --api-url https://api.patto.example.com';

      await act(async () => {
        root.render(
          <ClientSetupGuide
            token={sampleToken}
            apiBaseUrl="https://api.patto.example.com"
          />,
        );
      });

      expect(container.textContent).toContain('外部クライアント設定ガイド');
      expect(container.textContent).toContain(expectedCommand);
      expect(container.textContent).not.toContain('--token');
      expect(container.textContent).not.toContain(sampleToken);

      const copyBtn = container.querySelector<HTMLButtonElement>(
        'button[title="ログインコマンドをコピー"]',
      );
      expect(copyBtn).not.toBeNull();

      await act(async () => {
        copyBtn?.click();
      });

      expect(writeTextMock).toHaveBeenCalledWith(expectedCommand);
    });

    it('インストールのコマンドをコピーでき、押したボタンだけがコピー完了の表示になること。', async () => {
      const writeTextMock = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: writeTextMock,
        },
        configurable: true,
      });

      await act(async () => {
        root.render(
          <ClientSetupGuide apiBaseUrl="https://api.patto.example.com" />,
        );
      });

      const installCopyBtn = container.querySelector<HTMLButtonElement>(
        'button[title="インストールコマンドをコピー"]',
      );
      const loginCopyBtn = container.querySelector<HTMLButtonElement>(
        'button[title="ログインコマンドをコピー"]',
      );
      expect(installCopyBtn).not.toBeNull();
      expect(loginCopyBtn).not.toBeNull();

      await act(async () => {
        installCopyBtn?.click();
      });

      expect(writeTextMock).toHaveBeenCalledTimes(1);
      expect(writeTextMock).toHaveBeenCalledWith(CLI_INSTALL_COMMAND);
      expect(installCopyBtn?.textContent).toBe('コピー完了');
      expect(loginCopyBtn?.textContent).toBe('コピー');

      // 別のボタンを押すと、前に押したボタンの表示は「コピー」へ戻る。
      await act(async () => {
        loginCopyBtn?.click();
      });

      expect(writeTextMock).toHaveBeenLastCalledWith(
        'patto-md login --api-url https://api.patto.example.com',
      );
      expect(installCopyBtn?.textContent).toBe('コピー');
      expect(loginCopyBtn?.textContent).toBe('コピー完了');
    });

    it('同じボタンを続けて押すと、押し直した時点から 3 秒間、完了を表示する。', async () => {
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: vi.fn().mockResolvedValue(undefined) },
        configurable: true,
      });
      await act(async () => {
        root.render(
          <ClientSetupGuide apiBaseUrl="https://api.patto.example.com" />,
        );
      });
      const copyButton = container.querySelector<HTMLButtonElement>(
        'button[title="インストールコマンドをコピー"]',
      )!;

      vi.useFakeTimers();
      await act(async () => {
        copyButton.click();
      });
      await act(async () => {
        vi.advanceTimersByTime(2000);
      });
      await act(async () => {
        copyButton.click();
      });
      await act(async () => {
        vi.advanceTimersByTime(2999);
      });
      expect(copyButton.textContent).toBe('コピー完了');

      await act(async () => {
        vi.advanceTimersByTime(1);
      });
      expect(copyButton.textContent).toBe('コピー');
    });

    it('接続先 API の URL の末尾のスラッシュを除いてコマンドへ埋め込むこと。', async () => {
      await act(async () => {
        root.render(
          <ClientSetupGuide apiBaseUrl="https://api.patto.example.com//" />,
        );
      });

      expect(container.textContent).toContain(
        'patto-md login --api-url https://api.patto.example.com',
      );
      expect(container.textContent).not.toContain(
        'https://api.patto.example.com/',
      );
    });

    it('接続先 API の URL を省略した場合も、解決された URL をコマンドへ埋め込み、PAT を含めないこと。', async () => {
      await act(async () => {
        root.render(
          <ClientSetupGuide token="pmd_pat_sample1234567890abcdef1234567890abcdef123" />,
        );
      });

      expect(container.textContent).toMatch(
        /patto-md login --api-url https?:\/\/\S+コピー/,
      );
      expect(container.textContent).not.toContain('--token');
      expect(container.textContent).not.toContain('pmd_pat_');
    });

    it('CLI のタブが npx を案内せず、Release の tgz からのインストール手順を案内すること。', async () => {
      await act(async () => {
        root.render(
          <ClientSetupGuide apiBaseUrl="https://api.patto.example.com" />,
        );
      });

      const installCommand =
        'npm install -g https://github.com/MI-1222/patto-md/releases/latest/download/patto-md-cli.tgz';
      const text = container.textContent ?? '';

      expect(CLI_INSTALL_COMMAND).toBe(installCommand);
      expect(text).not.toContain('npx');
      expect(text).not.toContain('@patto-md/cli');
      expect(text).toContain('npmへ公開していません');
      expect(text).toContain('Node.js 20以降');
      expect(text).toContain(installCommand);
      expect(text.indexOf(installCommand)).toBeLessThan(
        text.indexOf('patto-md login --api-url'),
      );
    });

    it('CLI のタブが、PAT をプロンプトへ入力する手順を案内すること。', async () => {
      await act(async () => {
        root.render(
          <ClientSetupGuide apiBaseUrl="https://api.patto.example.com" />,
        );
      });

      expect(container.textContent).toContain('プロンプト');
      expect(container.textContent).toContain('シェルの履歴');
    });

    it('タブを MCP に切り替えると Claude等 向け設定スニペットが表示されること。', async () => {
      const sampleToken = 'pmd_pat_sample1234567890abcdef1234567890abcdef123';

      await act(async () => {
        root.render(
          <ClientSetupGuide
            token={sampleToken}
            apiBaseUrl="https://api.patto.example.com"
          />,
        );
      });

      const mcpTabBtn = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.includes('MCP'),
      );

      await act(async () => {
        mcpTabBtn?.click();
      });

      expect(container.textContent).toContain('"patto-md": {');
      expect(container.textContent).toContain(
        '"url": "https://api.patto.example.com/api/mcp"',
      );
      expect(container.textContent).toContain(
        `"Authorization": "Bearer ${sampleToken}"`,
      );
    });

    it('MCP 向けスニペットのコピーボタンが、表示中のスニペットをコピーすること。', async () => {
      const writeTextMock = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: writeTextMock,
        },
        configurable: true,
      });
      const sampleToken = 'pmd_pat_sample1234567890abcdef1234567890abcdef123';

      await act(async () => {
        root.render(
          <ClientSetupGuide
            token={sampleToken}
            apiBaseUrl="https://api.patto.example.com"
          />,
        );
      });

      const mcpTabBtn = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.includes('MCP'),
      );

      await act(async () => {
        mcpTabBtn?.click();
      });

      const copyBtn = container.querySelector<HTMLButtonElement>(
        'button[title="設定スニペットをコピー"]',
      );
      expect(copyBtn).not.toBeNull();

      await act(async () => {
        copyBtn?.click();
      });

      expect(writeTextMock).toHaveBeenCalledTimes(1);
      const copied = writeTextMock.mock.calls[0]?.[0] as string;
      expect(copied).toContain(
        '"url": "https://api.patto.example.com/api/mcp"',
      );
      expect(copied).toContain(`"Authorization": "Bearer ${sampleToken}"`);
      expect(copyBtn?.textContent).toBe('コピー完了');
    });

    it('トークン未指定時の MCP 向けスニペットにプレースホルダーが表示されること。', async () => {
      await act(async () => {
        root.render(<ClientSetupGuide />);
      });

      const mcpTabBtn = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.includes('MCP'),
      );

      await act(async () => {
        mcpTabBtn?.click();
      });

      expect(container.textContent).toContain('Bearer <YOUR_PAT>');
    });
  });
});
