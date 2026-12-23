// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Tabs } from '../Tabs';

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const onSelect = vi.fn();

/** 選択を持つ最小の呼び出し側。`isLocked` の場合は、切り替えを取り消す。 */
function Harness({
  isLocked = false,
  disabled = false,
}: {
  isLocked?: boolean;
  disabled?: boolean;
}) {
  const [selected, setSelected] = useState<'a' | 'b' | 'c'>('a');
  return (
    <Tabs
      label="例"
      items={[
        { id: 'a', label: 'A', elementId: 'tab-a', panelId: 'panel-a' },
        { id: 'b', label: 'B', elementId: 'tab-b' },
        { id: 'c', label: 'C', elementId: 'tab-c' },
      ]}
      selected={selected}
      disabled={disabled}
      onSelect={(id) => {
        onSelect(id);
        if (!isLocked) setSelected(id);
      }}
      className="list"
      tabClassName={(isSelected) => (isSelected ? 'on' : 'off')}
    />
  );
}

describe('タブの並び (`Tabs`)', () => {
  let container: HTMLDivElement;
  let root: Root;

  const render = (isLocked = false) =>
    act(async () => {
      root.render(<Harness isLocked={isLocked} />);
    });
  const tab = (id: string) =>
    container.querySelector<HTMLButtonElement>(`#tab-${id}`)!;
  const press = (key: string) =>
    act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
      );
    });

  beforeEach(() => {
    onSelect.mockReset();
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

  it('選択中のタブだけを Tab キーの対象にし、矢印キーで選択とフォーカスを移す。', async () => {
    await render();
    expect(tab('a').getAttribute('aria-controls')).toBe('panel-a');
    expect(tab('b').hasAttribute('aria-controls')).toBe(false);
    expect([tab('a').tabIndex, tab('b').tabIndex]).toEqual([0, -1]);
    tab('a').focus();

    await press('ArrowRight');

    expect(onSelect).toHaveBeenLastCalledWith('b');
    expect(tab('b').getAttribute('aria-selected')).toBe('true');
    expect(tab('b').className).toBe('on');
    expect([tab('a').tabIndex, tab('b').tabIndex]).toEqual([-1, 0]);
    expect(document.activeElement).toBe(tab('b'));

    for (const [key, id] of [
      ['ArrowLeft', 'a'],
      ['ArrowLeft', 'c'],
      ['Home', 'a'],
      ['End', 'c'],
    ]) {
      await press(key);
      expect(document.activeElement).toBe(tab(id));
    }
  });

  it('無効の場合は、すべてのタブを無効にし、キー操作でも切り替えない。', async () => {
    await act(async () => {
      root.render(<Harness disabled />);
    });
    expect([tab('a').disabled, tab('b').disabled]).toEqual([true, true]);

    await act(async () => {
      tab('a').dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
      );
    });

    expect(onSelect).not.toHaveBeenCalled();
  });

  it('選択中のタブへ向かうキーでは通知せず、切り替えが取り消された場合はフォーカスを移さない。', async () => {
    await render(true);
    tab('a').focus();

    await press('Home');
    expect(onSelect).not.toHaveBeenCalled();

    await press('ArrowRight');

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(tab('a'));
  });
});
