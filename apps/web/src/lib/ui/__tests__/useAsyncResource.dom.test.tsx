// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAsyncResource, type AsyncResource } from '../useAsyncResource';

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** 呼び出し側から結果を決められる取得の 1 回分。 */
interface Call {
  signal: AbortSignal;
  resolve: (value: string) => void;
  reject: (error: Error) => void;
}

describe('非同期の取得の状態 (`useAsyncResource`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let resource: AsyncResource<string>;
  let calls: Call[];

  const load = (signal: AbortSignal) =>
    new Promise<string>((resolve, reject) => {
      calls.push({ signal, resolve, reject });
    });

  function Probe({ target }: { target: string | null }) {
    // 描画のたびに別の関数を渡しても、取り直さないことを確かめる。
    resource = useAsyncResource(target, (signal) => load(signal));
    return null;
  }

  const render = (target: string | null) =>
    act(async () => {
      root.render(<Probe target={target} />);
    });

  beforeEach(() => {
    calls = [];
    container = document.createElement('div');
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    vi.restoreAllMocks();
  });

  it('読み込み中を経て、取得した値を返す。再描画では取り直さない。', async () => {
    await render('a');
    expect(resource.state).toEqual({ status: 'loading' });

    await act(async () => calls[0].resolve('値'));
    await render('a');

    expect(resource.state).toEqual({ status: 'loaded', data: '値' });
    expect(calls).toHaveLength(1);
  });

  it('失敗を返し、再試行で読み込み中に戻って取り直す。', async () => {
    const error = new Error('失敗');
    await render('a');
    await act(async () => calls[0].reject(error));
    expect(resource.state).toEqual({ status: 'error', error });

    await act(async () => resource.retry());
    expect(resource.state).toEqual({ status: 'loading' });
    await act(async () => calls[1].resolve('値'));

    expect(resource.state).toEqual({ status: 'loaded', data: '値' });
  });

  it('取り直しの間と、取り直しの失敗では、直前の値を残す。', async () => {
    await render('a');
    await act(async () => calls[0].resolve('値'));

    await act(async () => resource.retry());
    expect(resource.state).toEqual({ status: 'loading' });
    expect(resource.data).toBe('値');
    await act(async () => calls[1].reject(new Error('失敗')));

    expect(resource.state.status).toBe('error');
    expect(resource.data).toBe('値');

    await render('b');
    expect(resource.data).toBeUndefined();
  });

  it('取得の途中で再試行すると、前の取得の結果を反映しない。', async () => {
    await render('a');
    await act(async () => resource.retry());
    expect(calls[0].signal.aborted).toBe(true);
    await act(async () => calls[0].resolve('古い値'));

    expect(resource.state).toEqual({ status: 'loading' });
  });

  it('取得の関数が同期的に投げた例外は、失敗の状態にする。', async () => {
    const error = new Error('失敗');
    const throwing = (): Promise<string> => {
      throw error;
    };
    function Throwing() {
      resource = useAsyncResource('a', throwing);
      return null;
    }

    await act(async () => {
      root.render(<Throwing />);
    });

    expect(resource.state).toEqual({ status: 'error', error });
  });

  it('対象が変わると、前の取得を中止し、遅れた結果を反映しない。', async () => {
    await render('a');
    await render('b');
    expect(calls[0].signal.aborted).toBe(true);
    await act(async () => calls[1].resolve('b の値'));
    await act(async () => calls[0].resolve('a の値'));

    expect(resource.state).toEqual({ status: 'loaded', data: 'b の値' });
  });

  it('対象が無い間は取得せず、戻したときは読み込み中から始める。', async () => {
    await render(null);
    expect(resource.state).toEqual({ status: 'idle' });
    expect(calls).toHaveLength(0);

    await render('a');
    await act(async () => calls[0].resolve('値'));
    await render(null);
    expect(resource.state).toEqual({ status: 'idle' });

    await render('a');

    expect(resource.state).toEqual({ status: 'loading' });
    expect(calls).toHaveLength(2);
  });

  it('取り外されると、取得を中止する。', async () => {
    await render('a');

    await act(async () => {
      root.unmount();
    });

    expect(calls[0].signal.aborted).toBe(true);
  });
});
