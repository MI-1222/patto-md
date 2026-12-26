// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { LeaveConfirmModal } from '../LeaveConfirmModal';

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('退出の確認 (`LeaveConfirmModal`)', () => {
  it('保存の完了を待つ間は、Esc キーと背景のクリックで取りやめを通知しない。', async () => {
    const onCancel = vi.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const render = (busy: boolean) =>
      act(async () => {
        root.render(
          <LeaveConfirmModal
            notice={{
              outcome: 'saving',
              text: '未保存の編集は、いま保存します。',
            }}
            othersPresent={false}
            busy={busy}
            onConfirm={vi.fn()}
            onCancel={onCancel}
          />,
        );
      });
    const pressEscape = () =>
      act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      });
    const clickBackdrop = () =>
      act(async () => {
        const overlay = container.querySelector('[role="dialog"]')!;
        overlay.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        overlay.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });

    await render(true);
    await pressEscape();
    await clickBackdrop();
    expect(onCancel).not.toHaveBeenCalled();

    await render(false);
    await pressEscape();
    expect(onCancel).toHaveBeenCalledTimes(1);
    await clickBackdrop();
    expect(onCancel).toHaveBeenCalledTimes(2);

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });
});
