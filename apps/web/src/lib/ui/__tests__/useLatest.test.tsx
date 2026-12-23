// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { useLatest } from '../useLatest';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('最新の値の参照(`useLatest`)', () => {
  it('同じ参照のまま、描画の後に最新の値へ更新する。', async () => {
    const seen: { current: string }[] = [];
    /** 描画中に読んだ値。 */
    const duringRender: string[] = [];
    function Probe({ value }: { value: string }) {
      const ref = useLatest(value);
      seen.push(ref);
      duringRender.push(ref.current);
      return null;
    }
    const root = createRoot(document.createElement('div'));

    await act(async () => root.render(<Probe value="a" />));
    expect(seen.at(-1)?.current).toBe('a');
    await act(async () => root.render(<Probe value="b" />));

    expect(seen.at(-1)).toBe(seen[0]);
    expect(seen[0].current).toBe('b');
    // 2 回目の描画中は、まだ前の値のままである。
    expect(duringRender).toEqual(['a', 'a']);
    await act(async () => root.unmount());
  });
});
