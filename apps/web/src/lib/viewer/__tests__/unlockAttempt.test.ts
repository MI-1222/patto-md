// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  consumeUnlockAttempt,
  reloadAfterUnlock,
  UNLOCK_ATTEMPT_MAX_AGE_MS,
} from '../unlockAttempt';

describe('照合に成功して読み直した直後の印', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(window.location, 'reload').mockImplementation(() => {});
    window.history.replaceState(null, '');
  });

  afterEach(() => {
    window.history.replaceState(null, '');
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('印が無ければ、読み直した直後とみなさない。', () => {
    expect(consumeUnlockAttempt()).toBe(false);
  });

  it('読み直した直後の 1 回だけ `true` を返し、ほかの状態を残す。', () => {
    window.history.replaceState({ other: 1 }, '');

    reloadAfterUnlock();

    expect(window.location.reload).toHaveBeenCalledTimes(1);
    expect(consumeUnlockAttempt()).toBe(true);
    expect(consumeUnlockAttempt()).toBe(false);
    expect(window.history.state).toEqual({ other: 1 });
  });

  it('閲覧できた後に時間が過ぎてから解錠の画面に戻った場合は、読み直した直後とみなさない。', () => {
    reloadAfterUnlock();
    vi.advanceTimersByTime(UNLOCK_ATTEMPT_MAX_AGE_MS);

    expect(consumeUnlockAttempt()).toBe(false);
  });
});
