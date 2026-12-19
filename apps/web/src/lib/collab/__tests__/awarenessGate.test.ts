import * as awarenessProtocol from 'y-protocols/awareness';
import * as Y from 'yjs';
import { describe, expect, it, vi } from 'vitest';
import { createAwarenessGate } from '../awarenessGate';

/** 2 つの awareness を作り、片方の更新をもう片方へ届ける。 */
function createPair() {
  const local = new awarenessProtocol.Awareness(new Y.Doc());
  const remote = new awarenessProtocol.Awareness(new Y.Doc());
  remote.on(
    'update',
    ({
      added,
      updated,
      removed,
    }: {
      added: number[];
      updated: number[];
      removed: number[];
    }) => {
      awarenessProtocol.applyAwarenessUpdate(
        local,
        awarenessProtocol.encodeAwarenessUpdate(remote, [
          ...added,
          ...updated,
          ...removed,
        ]),
        'remote',
      );
    },
  );
  return { local, remote };
}

describe('awareness の窓口(`awarenessGate`)', () => {
  it('保留していない間は、変更をそのまま listener へ届ける。', () => {
    const { local, remote } = createPair();
    const gate = createAwarenessGate(local);
    const listener = vi.fn();
    gate.awareness.on('change', listener);

    remote.setLocalStateField('user', { name: 'B' });

    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0][0].added).toContain(remote.doc.clientID);
  });

  it('保留している間は届けず、保留をやめた時点で 1 回にまとめて届ける。', () => {
    const { local, remote } = createPair();
    const gate = createAwarenessGate(local);
    const listener = vi.fn();
    gate.awareness.on('change', listener);
    remote.setLocalStateField('user', { name: 'B' });
    listener.mockClear();

    gate.setBlocked(true);
    remote.setLocalStateField('cursor', { index: 1 });
    remote.setLocalStateField('cursor', { index: 2 });
    expect(listener).not.toHaveBeenCalled();

    gate.setBlocked(false);

    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0][0].updated).toEqual([remote.doc.clientID]);
  });

  it('保留中も、awareness の状態そのものは更新される。', () => {
    const { local, remote } = createPair();
    const gate = createAwarenessGate(local);
    gate.awareness.on('change', vi.fn());

    gate.setBlocked(true);
    remote.setLocalStateField('user', { name: 'B' });

    expect(gate.awareness.getStates().get(remote.doc.clientID)).toMatchObject({
      user: { name: 'B' },
    });
  });

  it('保留中に通知が無ければ、保留をやめても届けない。', () => {
    const { local } = createPair();
    const gate = createAwarenessGate(local);
    const listener = vi.fn();
    gate.awareness.on('change', listener);

    gate.setBlocked(true);
    gate.setBlocked(false);

    expect(listener).not.toHaveBeenCalled();
  });

  it('解除した listener には、届けない。保留をやめた時点でも同じ。', () => {
    const { local, remote } = createPair();
    const gate = createAwarenessGate(local);
    const listener = vi.fn();
    gate.awareness.on('change', listener);
    gate.setBlocked(true);
    remote.setLocalStateField('user', { name: 'B' });

    gate.awareness.off('change', listener);
    gate.setBlocked(false);
    remote.setLocalStateField('user', { name: 'C' });

    expect(listener).not.toHaveBeenCalled();
  });

  it('1 つの listener が例外を投げても、他の listener には保留分が届く。', () => {
    const { local, remote } = createPair();
    const gate = createAwarenessGate(local);
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const failing = vi.fn(() => {
      throw new Error('失敗');
    });
    const healthy = vi.fn();
    gate.awareness.on('change', failing);
    gate.awareness.on('change', healthy);
    gate.setBlocked(true);
    remote.setLocalStateField('user', { name: 'B' });

    expect(() => gate.setBlocked(false)).not.toThrow();

    expect(healthy).toHaveBeenCalledTimes(1);
    consoleError.mockRestore();
  });

  it('同じ listener を 2 回登録しても、1 回の解除で届かなくなる。', () => {
    const { local, remote } = createPair();
    const gate = createAwarenessGate(local);
    const listener = vi.fn();
    gate.awareness.on('change', listener);
    gate.awareness.on('change', listener);

    remote.setLocalStateField('user', { name: 'B' });
    expect(listener).toHaveBeenCalledTimes(1);

    gate.awareness.off('change', listener);
    remote.setLocalStateField('user', { name: 'C' });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('他の参加者の申告は、読み出すときに無害化する。自分の状態は、そのまま返す。', () => {
    const { local, remote } = createPair();
    const gate = createAwarenessGate(local);
    local.setLocalStateField('user', {
      name: '自分',
      color: 'red',
      colorLight: 'red',
    });

    remote.setLocalStateField('user', {
      name: '他者',
      color: 'red; background-image:url(https://example.com/a)',
      colorLight: 'x',
    });
    remote.setLocalStateField('cursor', { index: 3 });

    const states = gate.awareness.getStates();
    const remoteState = states.get(remote.doc.clientID) as Record<
      string,
      unknown
    >;
    expect(remoteState.cursor).toEqual({ index: 3 });
    expect(remoteState.user).toMatchObject({ name: '他者' });
    expect((remoteState.user as { color: string }).color).toMatch(
      /^#[0-9a-f]{6}$/,
    );
    expect(states.get(local.doc.clientID)).toMatchObject({
      user: { color: 'red' },
    });
  });

  it('名前の無い参加者は、`user` を取り除いて返す。', () => {
    const { local, remote } = createPair();
    const gate = createAwarenessGate(local);
    remote.setLocalStateField('user', { color: '#000000' });

    const remoteState = gate.awareness
      .getStates()
      .get(remote.doc.clientID) as Record<string, unknown>;

    expect(remoteState).not.toHaveProperty('user');
  });

  it('自分の状態の操作は、元の awareness へそのまま渡る。', () => {
    const { local } = createPair();
    const gate = createAwarenessGate(local);

    gate.awareness.setLocalStateField('user', { name: '自分' });

    expect(local.getLocalState()).toMatchObject({ user: { name: '自分' } });
    expect(gate.awareness.getLocalState()).toMatchObject({
      user: { name: '自分' },
    });
    expect(gate.awareness.doc).toBe(local.doc);
  });
});
