// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useFocusRequest } from '../useFocusRequest';

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('useFocusRequest', () => {
  let container: HTMLDivElement;
  let root: Root;
  let requestFocus: ReturnType<typeof useFocusRequest>;

  /** 移動先と、別の入力欄だけを持つ画面。 */
  function Probe() {
    requestFocus = useFocusRequest();
    return (
      <>
        <p id="target" tabIndex={-1} />
        <input id="other" />
      </>
    );
  }

  /** ID の要素を返す。 */
  const find = (id: string) => document.getElementById(id);

  beforeEach(async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(<Probe />));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it('フォーカスがどの要素にも無い場合は、指定した要素へ移すことに成功。', async () => {
    await act(async () => requestFocus(() => find('target')));
    expect(document.activeElement).toBe(find('target'));
  });

  it('利用者が別の要素へ移っている場合は、フォーカスを奪わない。', async () => {
    find('other')?.focus();
    await act(async () => requestFocus(() => find('target')));
    expect(document.activeElement).toBe(find('other'));
  });
});
