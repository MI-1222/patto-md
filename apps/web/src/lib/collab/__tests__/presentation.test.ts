import { describe, expect, it } from 'vitest';
import type { CollabSnapshot } from '../connection';
import {
  INITIAL_SAVE_TRACKING,
  describeBanner,
  describeConnection,
  describeLeaveNotice,
  describeRevisionNotes,
  describeSave,
  describeSaveDetail,
  reduceSaveTracking,
  type SaveTracking,
} from '../presentation';

/** 既定のスナップショットを、一部だけ置き換えて作る。 */
function snapshot(patch: Partial<CollabSnapshot> = {}): CollabSnapshot {
  return {
    state: 'connected',
    synced: true,
    attempt: 0,
    closeReason: null,
    role: 'edit',
    status: null,
    readOnlyReason: null,
    statusCount: 0,
    ...patch,
  };
}

const CLEAN: SaveTracking = { dirty: false, lastSavedAt: null };
const DIRTY: SaveTracking = { dirty: true, lastSavedAt: null };
const format = () => '12:34';

describe('同時編集の状態の表示(`presentation`)', () => {
  describe('reduceSaveTracking', () => {
    it('編集があれば、未保存になる。すでに未保存なら、同じ追跡を返す。', () => {
      const edited = reduceSaveTracking(INITIAL_SAVE_TRACKING, {
        type: 'edited',
      });
      expect(edited.dirty).toBe(true);
      expect(reduceSaveTracking(edited, { type: 'edited' })).toBe(edited);
    });

    it('参加の作り直しでは、初期の状態に戻る。', () => {
      const tracking = { dirty: true, lastSavedAt: new Date(1000) };
      expect(reduceSaveTracking(tracking, { type: 'reset' })).toBe(
        INITIAL_SAVE_TRACKING,
      );
    });

    it('保存の成功で、未保存が無くなり、保存の時刻を覚える。', () => {
      const result = reduceSaveTracking(DIRTY, {
        type: 'status',
        status: {
          type: 'saved',
          updatedAt: '2026-12-19T03:04:05.000Z',
          pending: false,
        },
      });
      expect(result.dirty).toBe(false);
      expect(result.lastSavedAt?.toISOString()).toBe(
        '2026-12-19T03:04:05.000Z',
      );
    });

    it('保存の後にも未保存の編集が残る場合は、未保存のままにする。', () => {
      const result = reduceSaveTracking(DIRTY, {
        type: 'status',
        status: { type: 'saved', updatedAt: null, pending: true },
      });
      expect(result.dirty).toBe(true);
    });

    it('確定する編集が無かった通知では、前の保存の時刻を保つ。', () => {
      const before = { dirty: true, lastSavedAt: new Date(1000) };
      const result = reduceSaveTracking(before, {
        type: 'status',
        status: { type: 'saved', updatedAt: null, pending: false },
      });
      expect(result).toEqual({ dirty: false, lastSavedAt: before.lastSavedAt });
    });

    it('保存の失敗の通知では、未保存にする。不正な日時は、保存の時刻にしない。', () => {
      expect(
        reduceSaveTracking(CLEAN, {
          type: 'status',
          status: { type: 'error', reason: 'failed', message: '' },
        }).dirty,
      ).toBe(true);
      expect(
        reduceSaveTracking(CLEAN, {
          type: 'status',
          status: { type: 'saved', updatedAt: '不正', pending: false },
        }).lastSavedAt,
      ).toBeNull();
    });
  });

  describe('describeConnection', () => {
    it('同期が済んでいれば、参加者の人数を添えて、正常の表示になる。', () => {
      expect(describeConnection(snapshot(), 3)).toEqual({
        tone: 'ok',
        text: '同期済み · 3 人が参加中',
      });
    });

    it('接続の最中と、同期の最中は、進行中の表示になる。', () => {
      expect(
        describeConnection(snapshot({ state: 'connecting', synced: false }), 1),
      ).toEqual({ tone: 'busy', text: '接続中…' });
      expect(
        describeConnection(snapshot({ state: 'connected', synced: false }), 1),
      ).toEqual({ tone: 'busy', text: '同期中…' });
    });

    it('再接続の最中は、編集が残ることを伝える。', () => {
      const chip = describeConnection(
        snapshot({ state: 'reconnecting', synced: false }),
        1,
      );
      expect(chip.tone).toBe('warn');
      expect(chip.text).toContain('編集は残り');
    });

    it('終了の理由ごとに、異なる表示になる。', () => {
      const texts = (
        [
          'unauthorized',
          'document-changed',
          'document-gone',
          'protocol',
          'ended',
        ] as const
      ).map(
        (closeReason) =>
          describeConnection(snapshot({ state: 'closed', closeReason }), 1)
            .text,
      );
      expect(new Set(texts).size).toBe(5);
    });
  });

  describe('describeSave', () => {
    it('編集が無ければ「保存済み」、保存の成功があれば時刻を添える。', () => {
      expect(describeSave(snapshot(), CLEAN, format)).toEqual({
        tone: 'ok',
        text: '保存済み',
      });
      expect(
        describeSave(
          snapshot(),
          { dirty: false, lastSavedAt: new Date() },
          format,
        ),
      ).toEqual({ tone: 'ok', text: '保存済み 12:34' });
    });

    it('未保存の編集があれば、自動で保存されることを伝える。', () => {
      const chip = describeSave(snapshot(), DIRTY, format);
      expect(chip?.tone).toBe('warn');
      expect(chip?.text).toContain('60 秒');
    });

    it('保存の失敗は、理由ごとに表示し、補足を出す。', () => {
      const cases = [
        ['quota', '容量'],
        ['too-large', '上限'],
        ['failed', '再試行'],
        ['invalid', 'タイトル'],
      ] as const;
      for (const [reason, word] of cases) {
        const target = snapshot({
          status: { type: 'error', reason, message: 'タイトルが長すぎます。' },
        });
        const chip = describeSave(target, DIRTY, format);
        expect(chip?.tone).toBe('err');
        expect(chip?.text).toContain(word);
        expect(describeSaveDetail(target, DIRTY)).toBeTruthy();
      }
    });

    it('未保存の編集が無ければ、過去の保存の失敗は出さない。', () => {
      const target = snapshot({
        status: { type: 'error', reason: 'failed', message: '' },
      });
      expect(describeSave(target, CLEAN, format)?.tone).toBe('ok');
      expect(describeSaveDetail(target, CLEAN)).toBeNull();
    });

    it('同期が済んでいない間は、未保存の編集がある場合だけ、保存の表示を出す。', () => {
      expect(
        describeSave(snapshot({ synced: false }), CLEAN, format),
      ).toBeNull();
      expect(
        describeSave(snapshot({ synced: false }), DIRTY, format)?.tone,
      ).toBe('warn');
    });

    it('終了した場合は、確かなことだけを出す。', () => {
      expect(
        describeSave(
          snapshot({ state: 'closed', closeReason: 'document-changed' }),
          DIRTY,
          format,
        )?.tone,
      ).toBe('err');
      expect(
        describeSave(
          snapshot({ state: 'closed', closeReason: 'document-changed' }),
          CLEAN,
          format,
        ),
      ).toBeNull();
      expect(
        describeSave(
          snapshot({ state: 'closed', closeReason: 'document-gone' }),
          DIRTY,
          format,
        )?.tone,
      ).toBe('err');
      expect(
        describeSave(
          snapshot({ state: 'closed', closeReason: 'unauthorized' }),
          DIRTY,
          format,
        ),
      ).toBeNull();
    });
  });

  describe('describeBanner', () => {
    it('編集できる人数の上限のために読み取り専用で参加した場合は、理由と再接続の操作を示す。', () => {
      const banner = describeBanner(
        snapshot({ readOnlyReason: 'full' }),
        false,
      );

      expect(banner?.title).toContain('上限');
      expect(banner?.title).toContain('閲覧のみ');
      expect(banner?.actions).toEqual(['restart']);
    });

    it('部屋の接続の数が上限で入れなかった場合は、待ってからの再接続を案内する。', () => {
      const banner = describeBanner(
        snapshot({ state: 'closed', closeReason: 'room-full' }),
        false,
      );

      expect(banner?.title).toContain('上限');
      expect(banner?.actions).toEqual(['restart']);
    });

    it('無操作で切断された場合は、保存済みであることと、再接続を案内する。', () => {
      const banner = describeBanner(
        snapshot({ state: 'closed', closeReason: 'idle' }),
        false,
      );

      expect(banner?.title).toContain('操作が無かった');
      expect(banner?.body).toContain('保存');
      expect(banner?.actions).toEqual(['restart']);
    });

    it('継続時間の上限で切断された場合は、再接続を案内する。', () => {
      const banner = describeBanner(
        snapshot({ state: 'closed', closeReason: 'session-limit' }),
        false,
      );

      expect(banner?.title).toContain('8 時間');
      expect(banner?.actions).toEqual(['restart']);
    });

    it('部屋の数の上限で始められなかった場合は、再接続と編集画面を案内する。', () => {
      const banner = describeBanner(
        snapshot({ state: 'closed', closeReason: 'rooms-full' }),
        false,
      );

      expect(banner?.title).toContain('混み合って');
      expect(banner?.actions).toEqual(['restart', 'edit-page']);
    });

    it('1 日の枠を使い切って入れない場合は、再接続と編集画面を案内する。', () => {
      const banner = describeBanner(
        snapshot({ state: 'closed', closeReason: 'daily-limit' }),
        false,
      );

      expect(banner?.body).toContain('0 時');
      expect(banner?.actions).toEqual(['restart', 'edit-page']);
    });

    it('動作中に 1 日の枠が尽きて閉じた場合は、手元の本文のコピーと編集画面を案内する。', () => {
      const banner = describeBanner(
        snapshot({ state: 'closed', closeReason: 'daily-limit-closed' }),
        false,
      );

      expect(banner?.body).toContain('保存を試みます');
      expect(banner?.actions).toEqual(['copy', 'edit-page']);
    });

    it.each(['connect-failed', 'document-gone', 'unauthorized'] as const)(
      '本文を受け取る前に %s で終了した場合は、手元の本文に触れない。',
      (closeReason) => {
        const closed = snapshot({
          state: 'closed',
          synced: false,
          closeReason,
        });

        const banner = describeBanner(closed, false, false);

        expect(banner?.body).not.toContain('手元の本文');
        expect(banner?.body).not.toContain('それまでの編集');
        expect(banner?.actions).not.toContain('copy');
      },
    );

    it('通常の接続では、帯を出さない。', () => {
      expect(describeBanner(snapshot(), false)).toBeNull();
    });

    it('スマートフォンでは、閲覧のみであることを伝える。', () => {
      const banner = describeBanner(snapshot(), true);
      expect(banner?.tone).toBe('info');
      expect(banner?.title).toContain('閲覧のみ');
    });

    it('別の経路の更新では、手元の本文のコピーと、最新の本文の読み込みを出す。', () => {
      const banner = describeBanner(
        snapshot({ state: 'closed', closeReason: 'document-changed' }),
        false,
      );
      expect(banner?.actions).toEqual(['copy', 'restart-latest']);
    });

    it('権限を確認できない場合は、再接続と、編集画面への案内を出す。', () => {
      const banner = describeBanner(
        snapshot({ state: 'closed', closeReason: 'unauthorized' }),
        false,
      );
      expect(banner?.actions).toEqual(['restart', 'edit-page']);
    });

    it('文書の削除では、コピーだけを出す。', () => {
      const banner = describeBanner(
        snapshot({ state: 'closed', closeReason: 'document-gone' }),
        true,
      );
      expect(banner?.actions).toEqual(['copy']);
    });

    it('自分で終了した場合は、帯を出さない。', () => {
      expect(
        describeBanner(
          snapshot({ state: 'closed', closeReason: 'ended' }),
          false,
        ),
      ).toBeNull();
    });
  });
});

describe('履歴の保存についての案内(`describeRevisionNotes`)', () => {
  it('有効な文書では、版が加わる条件と、保存容量への影響を伝える。', () => {
    const notes = describeRevisionNotes(true);

    expect(notes.headline).toContain('履歴の保存が有効です');
    expect(notes.headline).toContain('「保存」を押したとき');
    expect(notes.headline).toContain('最初に自動で保存されたとき');
    expect(notes.headline).toContain('約 15 分ごと');
    expect(notes.headline).toContain('全員が退出したとき');
    expect(notes.caution).toContain('最大 10MB');
    expect(notes.caution).toContain('30 版まで');
    expect(notes.caution).toContain('保存容量');
    expect(notes.caution).toContain('押し出されます');
  });

  it('無効な文書では、本文は保存されるが版は残らないことと、有効にする場所を伝える。', () => {
    const notes = describeRevisionNotes(false);

    expect(notes.headline).toContain('履歴の保存が無効です');
    expect(notes.headline).toContain('本文は保存されます');
    expect(notes.headline).toContain('過去の版は残らず');
    expect(notes.caution).toContain('「履歴の保存を始める」');
  });

  it('分からない場合は、有効な文書と無効な文書の両方の場合を伝える。', () => {
    const notes = describeRevisionNotes(null);

    expect(notes.headline).toContain('履歴の保存が有効な文書では');
    expect(notes.headline).toContain('無効な文書では');
    expect(notes.caution).toContain('保存容量');
  });

  describe('describeLeaveNotice', () => {
    const closed = (closeReason: CollabSnapshot['closeReason']) =>
      snapshot({ state: 'closed', synced: false, closeReason });

    it.each([
      ['未保存の編集が無い', snapshot(), false, true, 'none'],
      ['保存を要求できる', snapshot(), true, true, 'saving'],
      ['閲覧のみで参加している', snapshot(), true, false, 'room'],
      ['操作が無く切断した', closed('idle'), true, false, 'room'],
      [
        '再接続中',
        snapshot({ state: 'reconnecting', synced: false }),
        true,
        false,
        'unsaved',
      ],
      ['再接続後の同期中', snapshot({ synced: false }), true, false, 'unsaved'],
      [
        '別の経路で更新された',
        closed('document-changed'),
        true,
        false,
        'unsaved',
      ],
      ['通信に失敗した', closed('connect-failed'), true, false, 'unsaved'],
    ] as const)(
      '%s場合の、未保存の編集の扱いを決める。',
      (_label, current, isDirty, canSave, outcome) => {
        const notice = describeLeaveNotice(current, isDirty, canSave);

        expect(notice.outcome).toBe(outcome);
        expect(notice.text.includes('未保存の編集はありません')).toBe(!isDirty);
      },
    );
  });
});
