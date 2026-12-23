// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  useDocumentEditAccess,
  type DocumentEditAccess,
} from '../useDocumentEditAccess';

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const DOC_ID = 'AbCdEfGhIjKl';
const EDIT_TOKEN = `pt_edt_${'a'.repeat(43)}`;

describe('文書の編集の権限の判定 (`useDocumentEditAccess`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let access: DocumentEditAccess;

  function Probe() {
    access = useDocumentEditAccess(DOC_ID);
    return null;
  }

  const render = () =>
    act(async () => {
      root.render(<Probe />);
    });

  beforeEach(() => {
    window.localStorage.clear();
    window.history.replaceState(null, '', `/p/${DOC_ID}`);
    container = document.createElement('div');
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    window.history.replaceState(null, '', '/');
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('URL の `#edit_token` を取り込んでから判定し、通信せずに許可する。', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    window.history.replaceState(null, '', `#edit_token=${EDIT_TOKEN}`);

    await render();

    expect(access).toEqual({
      isResolved: true,
      canEdit: true,
      editToken: EDIT_TOKEN,
    });
    expect(window.location.hash).toBe('');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['ログイン状態', '/api/auth/me'],
    ['所有者', '/ownership'],
  ])('%sを確かめられない場合は、権限を与えない。', async (_label, path) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith(path)) return new Response(null, { status: 500 });
      return Response.json({ user: { provider: 'github' } });
    });
    vi.stubGlobal('fetch', fetchMock);

    await render();
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(access.isResolved).toBe(true);
    });

    expect(fetchMock.mock.calls.at(-1)?.[0]).toContain(path);
    expect(warn).toHaveBeenCalled();
    expect(access.canEdit).toBe(false);
    expect(access.editToken).toBeNull();
  });
});
