// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useNativeDialog } from '../useNativeDialog';

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const onClose = vi.fn();

/** フックを使う最小の部品。 */
function Harness({
  isOpen = true,
  isBusy = false,
}: {
  isOpen?: boolean;
  isBusy?: boolean;
}) {
  const { dialogProps } = useNativeDialog(isOpen, isBusy);
  return (
    <dialog {...dialogProps} onClose={onClose}>
      <p>中身</p>
    </dialog>
  );
}

describe('ネイティブの `<dialog>` のモーダル (`useNativeDialog`)', () => {
  let container: HTMLDivElement;
  let root: Root;

  const render = (isBusy = false) =>
    act(async () => {
      root.render(<Harness isBusy={isBusy} />);
    });
  const dialog = () => container.querySelector('dialog')!;
  const mouse = (type: string, target: Element) =>
    act(async () => {
      target.dispatchEvent(new MouseEvent(type, { bubbles: true }));
    });

  beforeEach(() => {
    onClose.mockReset();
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

  it('描画すると開き、背景を押して離すと閉じる。中で押して背景で離した場合は閉じない。', async () => {
    await render();
    expect(dialog().open).toBe(true);

    await mouse('mousedown', dialog().querySelector('p')!);
    await mouse('click', dialog());
    expect(dialog().open).toBe(true);

    await mouse('mousedown', dialog());
    await mouse('click', dialog());

    expect(dialog().open).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('`isOpen` が `true` になった時点で開く。処理中でなければ、`cancel` を取り消さない。', async () => {
    await act(async () => {
      root.render(<Harness isOpen={false} />);
    });
    expect(dialog().open).toBe(false);

    await render();
    expect(dialog().open).toBe(true);

    const cancel = new Event('cancel', { cancelable: true });
    await act(async () => {
      dialog().dispatchEvent(cancel);
    });
    expect(cancel.defaultPrevented).toBe(false);
  });

  it('処理の完了を待つ間は、背景のクリックで閉じず、`cancel` を取り消す。', async () => {
    await render(true);
    await mouse('mousedown', dialog());
    await mouse('click', dialog());
    expect(dialog().open).toBe(true);

    const cancel = new Event('cancel', { cancelable: true });
    await act(async () => {
      dialog().dispatchEvent(cancel);
    });

    expect(cancel.defaultPrevented).toBe(true);
  });
});
