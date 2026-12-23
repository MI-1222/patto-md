// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSubmitAction, type SubmitAction } from '../useSubmitAction';

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('送信の状態 (`useSubmitAction`)', () => {
  let root: Root;
  let submit: SubmitAction;

  function Probe() {
    submit = useSubmitAction('送信に失敗しました。');
    return null;
  }

  beforeEach(async () => {
    root = createRoot(document.createElement('div'));
    await act(async () => {
      root.render(<Probe />);
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
  });

  /** 送信し、結果を返す。 */
  async function run<T>(
    action: () => Promise<T>,
    handleError?: (error: unknown) => boolean,
  ) {
    let outcome: { value: T } | null = null;
    await act(async () => {
      outcome = await submit.run(action, handleError);
    });
    return outcome;
  }

  it('成功すると結果を返し、送信中を保つ。`finish` で解除する。', async () => {
    expect(await run(async () => '値')).toEqual({ value: '値' });
    expect(submit.isSubmitting).toBe(true);
    expect(submit.error).toBeNull();

    await act(async () => submit.finish());

    expect(submit.isSubmitting).toBe(false);
    expect(await run(async () => '次の値')).toEqual({ value: '次の値' });
  });

  it('失敗すると、例外の文言を持って、送信中を解除し、`null` を返す。', async () => {
    const outcome = await run(async () => {
      throw new Error('権限がありません。');
    });

    expect(outcome).toBeNull();
    expect(submit.isSubmitting).toBe(false);
    expect(submit.error).toBe('権限がありません。');
  });

  it('例外に文言が無ければ、既定の文言を持つ。次の送信で消える。', async () => {
    await run(async () => {
      throw new Error('');
    });
    expect(submit.error).toBe('送信に失敗しました。');

    await run(async () => '値');

    expect(submit.error).toBeNull();
  });

  it('呼び出し側が扱った失敗は、文言を持たない。', async () => {
    const error = new Error('確認が必要です。');
    const handleError = vi.fn(() => true);

    await run(async () => {
      throw error;
    }, handleError);

    expect(handleError).toHaveBeenCalledWith(error);
    expect(submit.error).toBeNull();
    expect(submit.isSubmitting).toBe(false);
  });

  it('呼び出し側が扱わなかった失敗は、例外の文言を持つ。`setError` で置き換える。', async () => {
    await run(
      async () => {
        throw new Error('競合しました。');
      },
      () => false,
    );
    expect(submit.error).toBe('競合しました。');

    await act(async () => submit.setError(null));

    expect(submit.error).toBeNull();
  });

  it('送信中に重ねて呼んでも、2 回目は送信しない。', async () => {
    const action = vi.fn(() => new Promise<string>(() => {}));
    await act(async () => {
      void submit.run(action);
      void submit.run(action);
    });

    expect(action).toHaveBeenCalledTimes(1);
    expect(submit.isSubmitting).toBe(true);
  });
});
