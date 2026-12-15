// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ApiError } from '../../../lib/api/client';
import { RevisionSettingsModal } from '../RevisionSettingsModal';

const updateRevisionSettings = vi.fn();

vi.mock('../../../lib/api/revisions', () => ({
  updateRevisionSettings: (...args: unknown[]) =>
    updateRevisionSettings(...args),
}));

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('RevisionSettingsModal 履歴の保存の設定のモーダル', () => {
  let container: HTMLDivElement;
  let root: Root;
  const onClose = vi.fn();
  const onChanged = vi.fn();

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    updateRevisionSettings.mockReset();
    onClose.mockReset();
    onChanged.mockReset();
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  /** モーダルを描画する。 */
  const render = async (nextEnabled: boolean, token: string | null = 'tk') => {
    await act(async () => {
      root.render(
        <RevisionSettingsModal
          documentId="doc123456789"
          nextEnabled={nextEnabled}
          token={token}
          apiBaseUrl="https://api.example.test"
          onClose={onClose}
          onChanged={onChanged}
        />,
      );
    });
  };

  /** 確定のボタンを押す。 */
  const submit = async () => {
    const button = container.querySelector(
      'button[type="submit"]',
    ) as HTMLButtonElement;
    await act(async () => {
      button.click();
    });
    await act(async () => {
      await Promise.resolve();
    });
  };

  it('有効にする場合は、残す範囲の説明を表示し、設定の変更を送信することに成功。', async () => {
    updateRevisionSettings.mockResolvedValue({
      enabled: true,
      deletedCount: 0,
    });
    await render(true);

    expect(container.textContent).toContain('最大 30');
    expect(container.textContent).toContain('これまでの版は残りません');
    expect(container.textContent).toContain('保存容量に含まれます');
    await submit();

    expect(updateRevisionSettings).toHaveBeenCalledWith(
      'doc123456789',
      true,
      'tk',
      'https://api.example.test',
    );
    expect(onChanged).toHaveBeenCalledWith({ enabled: true, deletedCount: 0 });
  });

  it('無効にする場合は、元に戻せない旨を表示し、キャンセルへフォーカスを移すことに成功。', async () => {
    await render(false);

    expect(container.textContent).toContain('元に戻せません');
    expect(container.textContent).toContain('履歴を削除して無効にする');
    expect(document.activeElement?.hasAttribute('data-cancel')).toBe(true);
  });

  it('所有者のセッションで認可する場合は、トークンなしで送信することに成功。', async () => {
    updateRevisionSettings.mockResolvedValue({
      enabled: false,
      deletedCount: 3,
    });
    await render(false, null);

    await submit();

    expect(updateRevisionSettings.mock.calls[0][2]).toBeNull();
    expect(onChanged).toHaveBeenCalledWith({ enabled: false, deletedCount: 3 });
  });

  it('変更に失敗した場合は、理由を表示し、変更の通知を呼ばないことに成功。', async () => {
    updateRevisionSettings.mockRejectedValue(
      new ApiError('権限がありません。', 403),
    );
    await render(false);

    await submit();

    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      '権限がありません。',
    );
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('メッセージが空の失敗では、既定の文言を表示することに成功。', async () => {
    updateRevisionSettings.mockRejectedValue(new Error(''));
    await render(true);

    await submit();

    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      '履歴の設定の変更に失敗しました。',
    );
  });

  /** 確定とキャンセルのボタンを取得する。 */
  const buttons = () => ({
    submit: container.querySelector(
      'button[type="submit"]',
    ) as HTMLButtonElement,
    cancel: container.querySelector('[data-cancel]') as HTMLButtonElement,
  });

  it('送信中は、ボタンを押せず、二重に送信せず、送信中の表示にすることに成功。', async () => {
    updateRevisionSettings.mockReturnValue(new Promise(() => {}));
    await render(false);

    await submit();
    await submit();

    expect(updateRevisionSettings).toHaveBeenCalledTimes(1);
    expect(buttons().submit.disabled).toBe(true);
    expect(buttons().cancel.disabled).toBe(true);
    expect(container.textContent).toContain('削除しています...');
  });

  it('成功した後は、呼び出し側が閉じるまで、送信中の状態を保つことに成功。', async () => {
    updateRevisionSettings.mockResolvedValue({
      enabled: true,
      deletedCount: 0,
    });
    await render(true);

    await submit();

    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(buttons().submit.disabled).toBe(true);
    expect(container.textContent).toContain('変更しています...');
  });

  it('失敗した後は、ボタンが再び押せるようになり、再送信でエラー表示が消えることに成功。', async () => {
    updateRevisionSettings.mockRejectedValueOnce(
      new ApiError('サーバーでエラーが発生しました。', 500),
    );
    updateRevisionSettings.mockResolvedValue({
      enabled: true,
      deletedCount: 0,
    });
    await render(true);
    await submit();
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    expect(buttons().submit.disabled).toBe(false);

    await submit();

    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it('キャンセルを押すと、設定を送信せずに閉じることに成功。', async () => {
    await render(true);

    await act(async () => {
      buttons().cancel.click();
    });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(updateRevisionSettings).not.toHaveBeenCalled();
  });

  it('Error 以外の値で失敗した場合も、既定の文言を表示することに成功。', async () => {
    updateRevisionSettings.mockRejectedValue('failed');
    await render(true);

    await submit();

    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      '履歴の設定の変更に失敗しました。',
    );
  });
});
