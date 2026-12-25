// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { computeDiff } from '../../../lib/revisions/diff';
import {
  UpdateConflictPanel,
  type UpdateConflictPanelProps,
} from '../UpdateConflictPanel';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('UpdateConflictPanel 更新の競合の統合パネル', () => {
  let container: HTMLDivElement;
  let root: Root;
  const handlers = {
    onApplyMerged: vi.fn(),
    onKeepMine: vi.fn(),
    onUseLatest: vi.fn(),
    onClose: vi.fn(),
  };

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    Object.values(handlers).forEach((handler) => handler.mockClear());
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  /** パネルを描画する。 */
  async function render(overrides: Partial<UpdateConflictPanelProps> = {}) {
    await act(async () => {
      root.render(
        <UpdateConflictPanel
          latestUpdatedAt="2026-12-16T01:02:03.000Z"
          hasConflict={false}
          conflictCount={0}
          diff={computeDiff('最新\n', '自分\n')}
          titleNotice={null}
          danglingAssetKeys={[]}
          {...handlers}
          {...overrides}
        />,
      );
    });
  }

  /** 表示名でボタンを探す。 */
  function findButton(label: string): HTMLButtonElement {
    const button = Array.from(container.querySelectorAll('button')).find(
      (candidate) => candidate.textContent?.includes(label),
    );
    if (!button) throw new Error(`ボタンが見つかりません: ${label}`);
    return button;
  }

  it('見出しの役割を保ち、表示された時点で見出しへフォーカスを移すことに成功。', async () => {
    await render();

    const heading = container.querySelector('h3')!;
    expect(heading.getAttribute('role')).toBeNull();
    expect(heading.textContent).toContain('文書が更新されています');
    expect(document.activeElement).toBe(heading);
  });

  it('衝突が無い場合は、自動で統合できる旨を示し、印の説明は出さないことに成功。', async () => {
    await render();

    const summary = container.querySelector('[data-conflict-summary]')!;
    expect(summary.textContent).toContain('自動で統合できます');
    expect(summary.textContent).not.toContain('印');
  });

  it('衝突がある場合は、件数と、印を解消するまで保存できない旨を示すことに成功。', async () => {
    await render({ hasConflict: true, conflictCount: 2 });

    const summary = container.querySelector('[data-conflict-summary]')!;
    expect(summary.textContent).toContain('2 件');
    expect(summary.textContent).toContain('保存はできません');
  });

  it('各ボタンを押すと、対応する処理を呼ぶことに成功。', async () => {
    await render();

    await act(async () => {
      findButton('統合した本文を編集欄へ取り込む').click();
    });
    await act(async () => {
      findButton('自分の本文で上書きする').click();
    });
    await act(async () => {
      findButton('最新の本文を採用する').click();
    });
    await act(async () => {
      findButton('閉じる').click();
    });

    expect(handlers.onApplyMerged).toHaveBeenCalledTimes(1);
    expect(handlers.onKeepMine).toHaveBeenCalledTimes(1);
    expect(handlers.onUseLatest).toHaveBeenCalledTimes(1);
    expect(handlers.onClose).toHaveBeenCalledTimes(1);
  });

  it('差分を求められなかった場合は、表示しない旨を示すことに成功。', async () => {
    await render({ diff: null });

    expect(container.querySelector('[data-diff-unavailable]')).not.toBeNull();
  });

  it('差分がある場合は、最新の本文と自分の編集の差分を示すことに成功。', async () => {
    await render();

    expect(container.textContent).toContain('最新の本文と自分の編集の差分');
    expect(container.querySelector('[data-diff-unavailable]')).toBeNull();
    expect(container.querySelector('[data-diff-row]')).not.toBeNull();
    expect(
      container.querySelector('[data-diff-legend]')?.textContent,
    ).toContain('最新の本文');
  });

  it('題名の案内と、添付に無い画像のキーがある場合は、示すことに成功。', async () => {
    await render({
      titleNotice: 'タイトルは、自分の編集を残しました。',
      danglingAssetKeys: ['exp-7d/uploads/zzz/one.png'],
    });

    expect(container.querySelector('[data-title-notice]')?.textContent).toBe(
      'タイトルは、自分の編集を残しました。',
    );
    expect(
      container.querySelector('[data-dangling-assets]')?.textContent,
    ).toContain('exp-7d/uploads/zzz/one.png');
  });

  it('題名の案内と添付に無い画像が無い場合は、それらの欄を出さないことに成功。', async () => {
    await render();

    expect(container.querySelector('[data-title-notice]')).toBeNull();
    expect(container.querySelector('[data-dangling-assets]')).toBeNull();
  });
});
