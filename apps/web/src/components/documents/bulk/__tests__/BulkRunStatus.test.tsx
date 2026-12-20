// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { BulkPaceNotice, BulkRunStatus } from '../BulkRunStatus';
import { useBulkRun } from '../useBulkRun';
import { ApiError } from '../../../../lib/api/client';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

describe('BulkPaceNotice', () => {
  it('上限以下の件数では、何も表示しない。', () => {
    act(() =>
      root.render(
        <BulkPaceNotice
          operation="再公開"
          count={5}
          limit={5}
          windowSeconds={60}
        />,
      ),
    );
    expect(container.textContent).toBe('');
  });

  it.each([
    [6, 1],
    [10, 1],
    [11, 2],
    [12, 2],
  ])('%i 件では、待ち時間の目安を約 %i 分と案内する。', (count, minutes) => {
    act(() =>
      root.render(
        <BulkPaceNotice
          operation="削除"
          count={count}
          limit={5}
          windowSeconds={60}
        />,
      ),
    );
    expect(container.textContent).toContain('削除は 1 分に 5 件まで');
    expect(container.textContent).toContain(`約 ${minutes} 分`);
  });
});

describe('BulkRunStatus の待機の表示', () => {
  it('待機中は、文言と残り秒数を出し、1 秒ごとに数え直す。', () => {
    act(() =>
      root.render(
        <BulkRunStatus
          progress={{ completed: 5, total: 12 }}
          failures={[]}
          succeededCount={0}
          rateLimitWait={{ seconds: 30, startedAt: Date.now() }}
        />,
      ),
    );
    expect(container.textContent).toContain(
      '実行回数の上限に達したため、少し待ってから続けます。',
    );
    expect(container.textContent).toContain('あと 30 秒');

    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(container.textContent).toContain('あと 27 秒');
  });

  it('待機中でなければ、待機の文言を出さない。', () => {
    act(() =>
      root.render(
        <BulkRunStatus
          progress={{ completed: 5, total: 12 }}
          failures={[]}
          succeededCount={0}
        />,
      ),
    );
    expect(container.textContent).not.toContain('実行回数の上限');
    expect(container.textContent).toContain('5 / 12 件を処理しました。');
  });

  it('「中止する」を押すと、onCancel を呼ぶ。', () => {
    const onCancel = vi.fn();
    act(() =>
      root.render(
        <BulkRunStatus
          progress={null}
          failures={[]}
          succeededCount={0}
          rateLimitWait={{ seconds: 30, startedAt: Date.now() }}
          onCancel={onCancel}
        />,
      ),
    );
    const button = [...container.querySelectorAll('button')].find(
      (element) => element.textContent === '中止する',
    );
    expect(button).toBeDefined();
    act(() => button?.click());
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

/** `useBulkRun` の状態を画面に出す、検証用のコンポーネント。 */
const Harness: React.FC<{
  runOne: (target: { id: string; title: string }) => Promise<void>;
  onState: (state: ReturnType<typeof useBulkRun>) => void;
}> = ({ runOne, onState }) => {
  const targets = [
    { id: 'a', title: 'A' },
    { id: 'b', title: 'B' },
  ];
  const bulk = useBulkRun(targets, runOne);
  onState(bulk);
  return null;
};

describe('useBulkRun の待機と中止', () => {
  it('429 の間は rateLimitWait を持ち、待った後に再開して全件成功する。', async () => {
    const holder: { current: ReturnType<typeof useBulkRun> | null } = {
      current: null,
    };
    let rejectedOnce = false;
    const runOne = vi.fn(async (target: { id: string }) => {
      if (target.id === 'a' && !rejectedOnce) {
        rejectedOnce = true;
        throw new ApiError('上限を超えました。', 429, undefined, {
          retryAfterSeconds: 20,
        });
      }
    });
    act(() =>
      root.render(
        <Harness
          runOne={runOne}
          onState={(state) => {
            holder.current = state;
          }}
        />,
      ),
    );

    let result: Promise<boolean> | undefined;
    await act(async () => {
      result = holder.current?.run();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(holder.current?.rateLimitWait?.seconds).toBe(20);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(await result).toBe(true);
    expect(holder.current?.rateLimitWait).toBeNull();
    expect(holder.current?.succeededCount).toBe(2);
  });

  it('待機中に cancel すると、待機を打ち切り、未処理の文書を失敗として残す。', async () => {
    const holder: { current: ReturnType<typeof useBulkRun> | null } = {
      current: null,
    };
    const runOne = vi.fn(async () => {
      throw new ApiError('上限を超えました。', 429, undefined, {
        retryAfterSeconds: 60,
      });
    });
    act(() =>
      root.render(
        <Harness
          runOne={runOne}
          onState={(state) => {
            holder.current = state;
          }}
        />,
      ),
    );

    let result: Promise<boolean> | undefined;
    await act(async () => {
      result = holder.current?.run();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(holder.current?.rateLimitWait).not.toBeNull();

    await act(async () => {
      holder.current?.cancel();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(await result).toBe(false);
    expect(holder.current?.rateLimitWait).toBeNull();
    expect(holder.current?.isRunning).toBe(false);
    expect(holder.current?.remaining.map((target) => target.id)).toEqual([
      'a',
      'b',
    ]);
  });
});
