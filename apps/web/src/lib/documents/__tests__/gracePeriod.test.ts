import { describe, expect, it } from 'vitest';
import {
  describeDeletionSchedule,
  describeGracePeriod,
  describeGracePeriodSummary,
} from '../gracePeriod';

describe('期限切れの後の扱いの文言(`gracePeriod`)', () => {
  it('要点に、一般の閲覧が止まることと、猶予の日数、回収できる人を含める。', () => {
    const summary = describeGracePeriodSummary();

    expect(summary).toContain('一般の閲覧はすぐに止まります');
    expect(summary).toContain('ファイルはすぐには消えません');
    expect(summary).toContain('7 日間');
    expect(summary).toContain('所有者');
    expect(summary).toContain('文書を取得できます');
    expect(summary).toContain(
      '所有者は再公開、フォルダ管理者は整理または削除も',
    );
  });

  it('物理削除の時期に、有効期限ごとの日数 (8、14、37 日) を示す。', () => {
    const schedule = describeDeletionSchedule();

    expect(schedule).toContain('有効期限 1 日の文書は 8 日後');
    expect(schedule).toContain('有効期限 7 日の文書は 14 日後');
    expect(schedule).toContain('有効期限 30 日の文書は 37 日後');
    expect(schedule).toContain('再公開した文書は、その時点から数え直します');
    expect(schedule).toContain(
      '無期限の文書は、期限による削除の対象になりません',
    );
    expect(schedule).not.toContain('削除するまで残ります');
  });

  it('1 つの文字列にまとめたものは、要点と削除の時期の両方を含む。', () => {
    const text = describeGracePeriod();

    expect(text).toContain(describeGracePeriodSummary());
    expect(text).toContain(describeDeletionSchedule());
  });
});
