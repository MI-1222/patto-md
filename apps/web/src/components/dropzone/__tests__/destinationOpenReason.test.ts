import { describe, expect, it } from 'vitest';
import {
  describeDestinationOpenReason,
  type DestinationOpenState,
} from '../destinationOpenReason';

const EMPTY: DestinationOpenState = {
  hasFolder: false,
  isPending: false,
  tagCount: 0,
  tagErrorMessage: null,
  isFolderRequiredButMissing: false,
};

describe('投稿先の欄を開く理由 (`describeDestinationOpenReason`)', () => {
  it('指定も直す点もなければ、空文字列を返す。', () => {
    expect(describeDestinationOpenReason(EMPTY)).toBe('');
  });

  it.each<[string, Partial<DestinationOpenState>]>([
    ['フォルダを選んでいる', { hasFolder: true }],
    ['フォルダを確認している', { isPending: true }],
    ['タグを入力している', { tagCount: 1 }],
    ['フォルダの指定に失敗した', { referenceErrorMessage: '失敗。' }],
    ['タグに誤りがある', { tagErrorMessage: '誤り。' }],
    ['フォルダの指定が必要', { isFolderRequiredButMissing: true }],
  ])('%s場合は、開く理由を返す。', (_, state) => {
    expect(describeDestinationOpenReason({ ...EMPTY, ...state })).not.toBe('');
  });

  it('確認中と確認後は同じ理由にし、失敗に変わった場合は別の理由にする。', () => {
    const pending = describeDestinationOpenReason({
      ...EMPTY,
      isPending: true,
    });

    expect(describeDestinationOpenReason({ ...EMPTY, hasFolder: true })).toBe(
      pending,
    );
    expect(
      describeDestinationOpenReason({
        ...EMPTY,
        referenceErrorMessage: '失敗。',
      }),
    ).not.toBe(pending);
  });
});
