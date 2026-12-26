// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  DOCUMENT_MODIFIED_REASON,
  type DocumentResponse,
} from '@patto-md/shared';
import { DocumentEditContainer } from '../DocumentEditContainer';
import { saveDocumentTokens } from '../../../lib/storage';
import { executeUpdatePipeline } from '../../../lib/api/pipeline/update';
import { ApiError } from '../../../lib/api/client';

// 描画、Mermaid、数式の描画は、本テストの検査対象外のため差し替える。
vi.mock('../../../lib/markdown', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/markdown')>()),
  renderMarkdown: vi.fn().mockResolvedValue({ html: '' }),
}));
vi.mock('../../../lib/api/pipeline/update', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../../lib/api/pipeline/update')
  >()),
  executeUpdatePipeline: vi.fn().mockResolvedValue({}),
}));
vi.mock('../../../lib/mermaid', () => ({
  renderAllMermaidBlocks: vi.fn().mockResolvedValue(undefined),
  loadPele: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../../lib/math', () => ({
  renderAllMathBlocks: vi.fn().mockResolvedValue(undefined),
}));

/** Turnstile のウィジェットの代役。ボタンを押すと、連番のトークンを渡し、リセットの呼び出しを数える。 */
const turnstile = vi.hoisted(() => ({
  resetCount: { value: 0 },
  tokenCount: { value: 0 },
}));
vi.mock('../../turnstile', async () => {
  const { forwardRef, useImperativeHandle } = await import('react');
  return {
    TurnstileWidget: forwardRef<
      { reset: () => void },
      {
        onSuccess: (token: string) => void;
        onError: () => void;
        onInteractiveChange: (isInteractive: boolean) => void;
      }
    >(function TurnstileWidgetStub(
      { onSuccess, onError, onInteractiveChange },
      ref,
    ) {
      useImperativeHandle(ref, () => ({
        reset: () => {
          turnstile.resetCount.value++;
        },
      }));
      return (
        <>
          <button
            type="button"
            data-turnstile-stub
            onClick={() => onSuccess(`token-${++turnstile.tokenCount.value}`)}
          >
            成功の代役
          </button>
          <button type="button" onClick={onError}>
            失敗の代役
          </button>
          <button type="button" onClick={() => onInteractiveChange(true)}>
            操作待ちの代役
          </button>
        </>
      );
    }),
  };
});

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** テスト用のドキュメントID。 */
const DOCUMENT_ID = 'AbCdEf123456';
/** テスト用の編集トークン。 */
const EDIT_TOKEN = `pt_edt_${'a'.repeat(43)}`;
/** テスト用のAPIベースURL。 */
const API_BASE_URL = 'http://localhost:8787';
/** 編集の元にした版の更新日時。 */
const BASE_UPDATED_AT = '2026-01-01T00:00:00.000Z';
/** 最新の版の更新日時。 */
const LATEST_UPDATED_AT = '2026-01-02T00:00:00.000Z';

/** 編集の元にした版の添付。 */
const baseAttachment = {
  id: 'att-1',
  fileName: 'figure.png',
  fileSize: 2048,
  mimeType: 'image/png',
  r2Key: 'exp-7d/uploads/att-1/figure.png',
};

/** 編集の元にした版の文書。 */
const baseDocument: DocumentResponse = {
  id: DOCUMENT_ID,
  title: '元の題名',
  content: 'A\nB\nC\nD\n',
  visibility: 'public',
  isProtected: false,
  status: 'published',
  ownerUserId: null,
  ownerProvider: null,
  expiresAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: BASE_UPDATED_AT,
  attachments: [baseAttachment],
};

/** 他の更新が保存された、最新の版の文書。 */
const latestDocument: DocumentResponse = {
  ...baseDocument,
  content: 'A\nB\nC\nD2\n',
  updatedAt: LATEST_UPDATED_AT,
};

/** 編集の元にした版の後の更新による、409 のエラー。 */
const modifiedError = () =>
  new ApiError('更新されています。', 409, { reason: DOCUMENT_MODIFIED_REASON });

describe('DocumentEditContainer 更新の競合の統合', () => {
  let container: HTMLDivElement;
  let root: Root;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    window.localStorage.clear();
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    vi.mocked(executeUpdatePipeline).mockReset();
    vi.mocked(executeUpdatePipeline).mockResolvedValue({} as never);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    setLatest(latestDocument);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    await act(async () => {
      root.unmount();
    });
    container.remove();
    window.localStorage.clear();
  });

  /** 編集を失う操作の確認のモーダルを返す。 */
  function getDiscardModal() {
    return container.querySelector<HTMLElement>('[role="dialog"]');
  }

  /** 編集を失う操作の確認に答える。 */
  async function answerDiscard(answer: boolean) {
    const [cancel, confirm] = getDiscardModal()!.querySelectorAll('button');
    await act(async () => {
      (answer ? confirm : cancel).click();
    });
  }

  /** 最新の文書の取得に成功する `fetch` を設定する。 */
  function setLatest(document: DocumentResponse) {
    fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => document,
    } as unknown as Response);
    vi.stubGlobal('fetch', fetchMock);
  }

  /** 編集コンテナを描画する。 */
  async function renderContainer(
    initialDocument = baseDocument,
    turnstileSiteKey = '',
  ) {
    await act(async () => {
      root.render(
        <DocumentEditContainer
          initialDocument={initialDocument}
          turnstileSiteKey={turnstileSiteKey}
          apiBaseUrl={API_BASE_URL}
        />,
      );
    });
  }

  /** 表示中のボタンを、文言の一部で探して押す。 */
  async function clickButton(label: string) {
    const button = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes(label),
    );
    expect(button, `ボタン「${label}」`).toBeDefined();
    await act(async () => {
      button!.click();
    });
  }

  /** 本文の入力欄の値を読む。 */
  function readMarkdown(): string {
    return container.querySelector<HTMLTextAreaElement>(
      '#markdown-editor-textarea',
    )!.value;
  }

  /** 本文の入力欄へ値を設定する。 */
  async function typeMarkdown(value: string) {
    const textarea = container.querySelector<HTMLTextAreaElement>(
      '#markdown-editor-textarea',
    )!;
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        'value',
      )!.set!;
      setValue.call(textarea, value);
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  /** 題名の入力欄の値を読む。 */
  function readTitle(): string {
    return container.querySelector<HTMLInputElement>('#document-title-input')!
      .value;
  }

  /** 登録済みの添付として表示している、ファイル名の一覧を返す。 */
  function readAttachmentNames(): string[] {
    return Array.from(container.querySelectorAll('li span.font-mono')).map(
      (span) => span.textContent ?? '',
    );
  }

  /** 画像を 1 件、新規の添付として足す。 */
  async function addNewImage(name: string) {
    const input =
      container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File(['x'], name, { type: 'image/png' });
    await act(async () => {
      Object.defineProperty(input, 'files', {
        value: [file],
        configurable: true,
      });
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }

  /** 競合のパネルが表示されているか。 */
  function hasConflictPanel(): boolean {
    return container.querySelector('[data-update-conflict]') !== null;
  }

  /**
   * 競合のパネルが表示されるまで、タスクを 1 つずつ進めて待つ。
   *
   * 差分の計算は、取得の完了後に登録されるタイマーで行われる。待機用のタイマーが先に満了すると、
   * 1 回の待機では計算が終わらないことがあるため、表示を確認しながら繰り返す。
   */
  async function waitForConflictPanel() {
    for (let attempt = 0; attempt < 50 && !hasConflictPanel(); attempt++) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  }

  /** 最後の更新の呼び出しの引数を返す。 */
  function lastUpdateParams() {
    return vi.mocked(executeUpdatePipeline).mock.calls.at(-1)![0];
  }

  /** 1 回目の保存を、編集の元にした版の後の更新で断られた状態にする。 */
  async function rejectFirstSaveAsModified() {
    vi.mocked(executeUpdatePipeline).mockRejectedValueOnce(modifiedError());
    await clickButton('更新を保存');
    // 差分の計算は、次のタスクで行われる。
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  it('保存では、編集の元にした版の更新日時を、更新の前提として渡すことに成功。', async () => {
    await renderContainer();

    await clickButton('更新を保存');

    expect(lastUpdateParams().expectedUpdatedAt).toBe(BASE_UPDATED_AT);
  });

  it('編集の元にした版の後の更新で断られた場合は、最新の本文を取得し、統合のパネルを示すことに成功。', async () => {
    await renderContainer();
    await typeMarkdown('A2\nB\nC\nD\n');

    await rejectFirstSaveAsModified();

    expect(hasConflictPanel()).toBe(true);
    expect(container.querySelector('h3')?.textContent).toContain(
      '文書が更新されています',
    );
    expect(document.activeElement).toBe(container.querySelector('h3'));
    // キャッシュを使わず、トークンだけで取得する。
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API_BASE_URL}/api/documents/${DOCUMENT_ID}`);
    expect(init.cache).toBe('no-store');
    expect(init.credentials).toBe('omit');
    expect((init.headers as Record<string, string>).Authorization).toBe(
      `Bearer ${EDIT_TOKEN}`,
    );
    // 編集中の本文は、取り込むまで変えない。
    expect(readMarkdown()).toBe('A2\nB\nC\nD\n');
  });

  it('統合を取り込むと、双方の変更を編集欄へ反映し、次の保存は最新の更新日時を前提にすることに成功。', async () => {
    await renderContainer();
    await typeMarkdown('A2\nB\nC\nD\n');
    await rejectFirstSaveAsModified();

    const scrollSpy = vi.spyOn(HTMLElement.prototype, 'scrollIntoView');
    await clickButton('統合した本文を編集欄へ取り込む');

    expect(hasConflictPanel()).toBe(false);
    expect(readMarkdown()).toBe('A2\nB\nC\nD2\n');
    // 通知は見える位置へ移す。
    expect(scrollSpy.mock.contexts).toContain(
      container.querySelector('[data-merge-notice]'),
    );
    expect(
      container.querySelector('[data-merge-notice]')?.textContent,
    ).toContain('内容を確かめてから');

    await clickButton('更新を保存');

    expect(lastUpdateParams().markdownContent).toBe('A2\nB\nC\nD2\n');
    expect(lastUpdateParams().expectedUpdatedAt).toBe(LATEST_UPDATED_AT);
  });

  it('同じ箇所の衝突は、印を付けて取り込み、印が残る間は保存を止めることに成功。', async () => {
    await renderContainer();
    await typeMarkdown('A\nB\nC\nD1\n');
    await rejectFirstSaveAsModified();
    expect(
      container.querySelector('[data-conflict-summary]')?.textContent,
    ).toContain('1 件');

    await clickButton('統合した本文を編集欄へ取り込む');

    expect(readMarkdown()).toBe(
      'A\nB\nC\n<<<<<<< 自分の編集\nD1\n=======\nD2\n>>>>>>> 最新の本文\n',
    );
    expect(
      container.querySelector('[data-merge-notice]')?.textContent,
    ).toContain('印');

    vi.mocked(executeUpdatePipeline).mockClear();
    await clickButton('更新を保存');

    expect(executeUpdatePipeline).not.toHaveBeenCalled();
    expect(container.textContent).toContain('衝突の印');

    await typeMarkdown('A\nB\nC\nD1\nD2\n');
    await clickButton('更新を保存');

    expect(lastUpdateParams().markdownContent).toBe('A\nB\nC\nD1\nD2\n');
    expect(lastUpdateParams().expectedUpdatedAt).toBe(LATEST_UPDATED_AT);
  });

  it('最新の側で追加された添付を取り込み、自分が外した添付は取り込まないことに成功。', async () => {
    const added = {
      ...baseAttachment,
      id: 'att-2',
      fileName: 'added.png',
      r2Key: 'exp-7d/uploads/att-2/added.png',
    };
    setLatest({ ...latestDocument, attachments: [baseAttachment, added] });
    await renderContainer();
    // 自分は、既存の添付を外す。
    const removeButton = container.querySelector<HTMLButtonElement>(
      'button[aria-label="削除"]',
    )!;
    await act(async () => {
      removeButton.click();
    });
    await rejectFirstSaveAsModified();

    await clickButton('統合した本文を編集欄へ取り込む');

    expect(readAttachmentNames()).toEqual(['added.png']);
  });

  it('最新の側で題名が変わり、自分は変えていない場合は、最新の題名にすることに成功。', async () => {
    setLatest({ ...latestDocument, title: '最新の題名' });
    await renderContainer();
    await typeMarkdown('A2\nB\nC\nD\n');
    await rejectFirstSaveAsModified();
    expect(
      container.querySelector('[data-title-notice]')?.textContent,
    ).toContain('最新のタイトルに更新');

    await clickButton('統合した本文を編集欄へ取り込む');

    expect(
      container.querySelector<HTMLInputElement>('#document-title-input')!.value,
    ).toBe('最新の題名');
  });

  it('双方が別の題名に変えた場合は、自分の題名を残し、その旨を示すことに成功。', async () => {
    setLatest({ ...latestDocument, title: '最新の題名' });
    await renderContainer();
    const titleInput = container.querySelector<HTMLInputElement>(
      '#document-title-input',
    )!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!.call(titleInput, '自分の題名');
      titleInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await rejectFirstSaveAsModified();
    expect(
      container.querySelector('[data-title-notice]')?.textContent,
    ).toContain('自分の編集を残します');

    await clickButton('統合した本文を編集欄へ取り込む');

    expect(titleInput.value).toBe('自分の題名');
  });

  it('最新の本文の採用は、確認の後に、題名、本文、添付を最新のものにし、追加した画像を破棄することに成功。', async () => {
    const added = {
      ...baseAttachment,
      id: 'att-2',
      fileName: 'added.png',
      r2Key: 'exp-7d/uploads/att-2/added.png',
    };
    setLatest({
      ...latestDocument,
      title: '最新の題名',
      attachments: [baseAttachment, added],
    });
    await renderContainer();
    await typeMarkdown('A2\nB\nC\nD\n');
    await addNewImage('new.png');
    await rejectFirstSaveAsModified();

    await clickButton('最新の本文を採用する');
    await answerDiscard(true);

    expect(getDiscardModal()).toBeNull();
    expect(readMarkdown()).toBe(latestDocument.content);
    expect(readTitle()).toBe('最新の題名');
    expect(readAttachmentNames()).toEqual(['figure.png', 'added.png']);
    expect(container.textContent).not.toContain('新規追加画像');
    expect(hasConflictPanel()).toBe(false);
    await clickButton('更新を保存');
    expect(lastUpdateParams().expectedUpdatedAt).toBe(LATEST_UPDATED_AT);
    expect(lastUpdateParams().newFiles).toEqual([]);
  });

  it('最新の本文の採用を確認で取りやめた場合は、何も変えずにパネルを残すことに成功。', async () => {
    await renderContainer();
    await typeMarkdown('A2\nB\nC\nD\n');
    await rejectFirstSaveAsModified();

    await clickButton('最新の本文を採用する');
    await answerDiscard(false);

    expect(getDiscardModal()).toBeNull();
    expect(readMarkdown()).toBe('A2\nB\nC\nD\n');
    expect(hasConflictPanel()).toBe(true);
  });

  it('自分の本文での上書きは、確認の後に、自分の本文のまま、最新の題名と添付を反映し、最新の更新日時を前提にすることに成功。', async () => {
    const added = {
      ...baseAttachment,
      id: 'att-2',
      fileName: 'added.png',
      r2Key: 'exp-7d/uploads/att-2/added.png',
    };
    setLatest({
      ...latestDocument,
      title: '最新の題名',
      attachments: [baseAttachment, added],
    });
    await renderContainer();
    await typeMarkdown('A2\nB\nC\nD\n');
    await rejectFirstSaveAsModified();

    await clickButton('自分の本文で上書きする');
    await answerDiscard(true);

    expect(getDiscardModal()).toBeNull();
    expect(readMarkdown()).toBe('A2\nB\nC\nD\n');
    expect(readTitle()).toBe('最新の題名');
    expect(readAttachmentNames()).toEqual(['figure.png', 'added.png']);
    await clickButton('更新を保存');
    expect(lastUpdateParams().markdownContent).toBe('A2\nB\nC\nD\n');
    expect(lastUpdateParams().title).toBe('最新の題名');
    expect(lastUpdateParams().expectedUpdatedAt).toBe(LATEST_UPDATED_AT);
  });

  it('自分の本文での上書きを確認で取りやめた場合は、何も変えずにパネルを残すことに成功。', async () => {
    await renderContainer();
    await typeMarkdown('A2\nB\nC\nD\n');
    await rejectFirstSaveAsModified();

    await clickButton('自分の本文で上書きする');
    await answerDiscard(false);

    expect(getDiscardModal()).toBeNull();
    expect(hasConflictPanel()).toBe(true);
  });

  it('統合の方法を選ぶ間は、題名、本文、添付の編集を受け付けず、閉じると再開できることに成功。', async () => {
    await renderContainer();
    await typeMarkdown('A2\nB\nC\nD\n');
    await rejectFirstSaveAsModified();

    expect(
      container.querySelector<HTMLTextAreaElement>('#markdown-editor-textarea')!
        .readOnly,
    ).toBe(true);
    expect(
      container.querySelector<HTMLInputElement>('#document-title-input')!
        .readOnly,
    ).toBe(true);
    // 添付の削除も、受け付けない。
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>('button[aria-label="削除"]')!
        .click();
    });
    expect(readAttachmentNames()).toEqual(['figure.png']);

    await clickButton('閉じる');

    expect(
      container.querySelector<HTMLTextAreaElement>('#markdown-editor-textarea')!
        .readOnly,
    ).toBe(false);
    expect(document.activeElement).toBe(
      container.querySelector('#markdown-editor-textarea'),
    );
    await typeMarkdown('A3\nB\nC\nD\n');
    expect(readMarkdown()).toBe('A3\nB\nC\nD\n');
  });

  it('保存の開始時に Turnstile をリセットし、使ったトークンを再び送らないことに成功。', async () => {
    await renderContainer(baseDocument, 'site-key');
    await clickButton('成功の代役');
    turnstile.resetCount.value = 0;

    await rejectFirstSaveAsModified();

    expect(turnstile.resetCount.value).toBe(1);
    expect(
      vi.mocked(executeUpdatePipeline).mock.calls[0][0].turnstileToken,
    ).toBe(`token-${turnstile.tokenCount.value}`);
    await clickButton('閉じる');
    await clickButton('成功の代役');
    await clickButton('更新を保存');
    expect(lastUpdateParams().turnstileToken).toBe(
      `token-${turnstile.tokenCount.value}`,
    );
  });

  it('ボット検証のトークンが届くまで、保存のボタンを無効にして「検証中...」を表示することに成功。', async () => {
    await renderContainer(baseDocument, 'site-key');
    const saveButton = () =>
      Array.from(container.querySelectorAll('button')).find((button) =>
        /更新を保存|検証中/.test(button.textContent ?? ''),
      )!;

    expect(saveButton().disabled).toBe(true);
    expect(saveButton().textContent).toContain('検証中...');

    await clickButton('成功の代役');

    expect(saveButton().disabled).toBe(false);
    expect(saveButton().textContent).toContain('更新を保存');
  });

  it('ボット検証に失敗したら、保存のボタンの近くで知らせ、スピナーを止めることに成功。', async () => {
    await renderContainer(baseDocument, 'site-key');

    await clickButton('失敗の代役');

    expect(container.textContent).toContain('検証できません');
    expect(container.textContent).not.toContain('検証中...');
    expect(container.textContent).toContain('ボット検証に失敗しました。');
    const mainButton = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === '検証できません',
    );
    expect(mainButton?.disabled).toBe(true);

    await clickButton('成功の代役');

    expect(container.textContent).toContain('更新を保存');
    expect(container.textContent).not.toContain('検証できません');
  });

  it('開始と終了の行だけを消して、区切りの行が残った本文は、保存を止めることに成功。', async () => {
    await renderContainer();
    await typeMarkdown('A\nB\nC\nD1\n');
    await rejectFirstSaveAsModified();
    await clickButton('統合した本文を編集欄へ取り込む');
    vi.mocked(executeUpdatePipeline).mockClear();

    await typeMarkdown('A\nB\nC\nD1\n=======\nD2\n');
    await clickButton('更新を保存');

    expect(executeUpdatePipeline).not.toHaveBeenCalled();
    expect(container.textContent).toContain('衝突の印');

    await typeMarkdown('A\nB\nC\nD1\nD2\n');
    await clickButton('更新を保存');
    expect(executeUpdatePipeline).toHaveBeenCalledTimes(1);
  });

  it('元の本文に区切りの行 (見出しの下線) がある文書は、衝突を解消した後に保存できることに成功。', async () => {
    const withUnderline = { ...baseDocument, content: '題\n=======\nC\nD\n' };
    setLatest({
      ...latestDocument,
      content: '題\n=======\nC\nD2\n',
    });
    await renderContainer(withUnderline);
    await typeMarkdown('題\n=======\nC\nD1\n');
    await rejectFirstSaveAsModified();
    await clickButton('統合した本文を編集欄へ取り込む');

    await typeMarkdown('題\n=======\nC\nD1\nD2\n');
    await clickButton('更新を保存');

    expect(lastUpdateParams().markdownContent).toBe('題\n=======\nC\nD1\nD2\n');
  });

  it('最新の文書が本文を伏せた応答の場合は、統合せず、その旨を示すことに成功。', async () => {
    setLatest({ ...latestDocument, isProtected: true, content: '' });
    await renderContainer();
    await typeMarkdown('A2\nB\nC\nD\n');

    await rejectFirstSaveAsModified();

    expect(hasConflictPanel()).toBe(false);
    expect(container.textContent).toContain('最新の本文の取得にも失敗');
    expect(readMarkdown()).toBe('A2\nB\nC\nD\n');
  });

  it('パネルの差分は、最新の本文を比較元、自分の編集を比較先として示すことに成功。', async () => {
    await renderContainer();
    await typeMarkdown('A2\nB\nC\nD\n');

    await rejectFirstSaveAsModified();

    const panel = container.querySelector('[data-update-conflict]')!;
    expect(panel.querySelectorAll('[data-diff-row]').length).toBeGreaterThan(0);
    // 比較元が最新の本文 (削除の行)、比較先が自分の編集 (追加の行) である。
    const removed = Array.from(
      panel.querySelectorAll('[data-diff-row="removed"]'),
    ).map((row) => row.textContent);
    const added = Array.from(
      panel.querySelectorAll('[data-diff-row="added"]'),
    ).map((row) => row.textContent);
    expect(removed.some((text) => text?.includes('D2'))).toBe(true);
    expect(added.some((text) => text?.includes('A2'))).toBe(true);
    expect(removed.some((text) => text?.includes('A2'))).toBe(false);
    expect(panel.querySelector('[data-diff-unavailable]')).toBeNull();
  });

  it('統合を取り込んだ後に再び断られた場合は、さらに新しい最新の本文を基準に統合し直すことに成功。', async () => {
    await renderContainer();
    await typeMarkdown('A2\nB\nC\nD\n');
    await rejectFirstSaveAsModified();
    await clickButton('統合した本文を編集欄へ取り込む');
    expect(readMarkdown()).toBe('A2\nB\nC\nD2\n');
    setLatest({
      ...latestDocument,
      content: 'A\nB\nC3\nD2\n',
      updatedAt: '2026-01-03T00:00:00.000Z',
    });

    await rejectFirstSaveAsModified();
    expect(
      vi.mocked(executeUpdatePipeline).mock.calls.at(-1)![0].expectedUpdatedAt,
    ).toBe(LATEST_UPDATED_AT);
    await clickButton('統合した本文を編集欄へ取り込む');

    expect(readMarkdown()).toBe('A2\nB\nC3\nD2\n');
    await clickButton('更新を保存');
    expect(lastUpdateParams().expectedUpdatedAt).toBe(
      '2026-01-03T00:00:00.000Z',
    );
  });

  it('統合の方法を選ぶ間は、画像の挿入と削除のボタンを無効にすることに成功。', async () => {
    await renderContainer();
    await rejectFirstSaveAsModified();

    const buttons = Array.from(
      container.querySelectorAll<HTMLButtonElement>('li button'),
    );
    expect(buttons.length).toBeGreaterThan(0);
    expect(buttons.every((button) => button.disabled)).toBe(true);

    await clickButton('閉じる');
    expect(buttons.every((button) => !button.disabled)).toBe(true);
  });

  it('プレビューのタブを開いたまま統合を取り込んだ場合は、編集のタブへ戻すことに成功。', async () => {
    await renderContainer();
    await typeMarkdown('A2\nB\nC\nD\n');
    await rejectFirstSaveAsModified();
    await clickButton('プレビュー');

    await clickButton('統合した本文を編集欄へ取り込む');

    const editTab = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === '編集',
    )!;
    expect(editTab.className).toContain('border-blue-500');
    expect(document.activeElement).toBe(
      container.querySelector('#markdown-editor-textarea'),
    );
  });

  it('追加した画像は、統合を取り込んでも、自分の本文で上書きしても、失わないことに成功。', async () => {
    await renderContainer();
    await addNewImage('new.png');
    expect(container.textContent).toContain('新規追加画像 (1)');
    await typeMarkdown('A2\nB\nC\nD\n');
    await rejectFirstSaveAsModified();

    await clickButton('統合した本文を編集欄へ取り込む');
    expect(container.textContent).toContain('新規追加画像 (1)');

    await rejectFirstSaveAsModified();
    expect(lastUpdateParams().newFiles).toHaveLength(1);
    await clickButton('自分の本文で上書きする');
    await answerDiscard(true);
    expect(container.textContent).toContain('新規追加画像 (1)');
  });

  it('保存の処理中は、題名と本文の編集を受け付けないことに成功。', async () => {
    let finishSave: () => void = () => {};
    vi.mocked(executeUpdatePipeline).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishSave = () => resolve({} as never);
        }),
    );
    await renderContainer();

    await clickButton('更新を保存');

    expect(
      container.querySelector<HTMLTextAreaElement>('#markdown-editor-textarea')!
        .readOnly,
    ).toBe(true);
    expect(
      container.querySelector<HTMLInputElement>('#document-title-input')!
        .readOnly,
    ).toBe(true);
    await act(async () => {
      finishSave();
    });
  });

  it('統合の方法を選ぶ間は、保存のボタンを無効にし、離脱の警告も保つことに成功。', async () => {
    await renderContainer();
    await typeMarkdown('A2\nB\nC\nD\n');
    await rejectFirstSaveAsModified();

    const saveButton = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.includes('更新を保存'),
    )!;
    expect(saveButton.disabled).toBe(true);
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    await clickButton('閉じる');
    const afterClose = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(afterClose);
    expect(afterClose.defaultPrevented).toBe(true);
  });

  it('最新の本文の取得を待つ間も、未保存の編集があるため、離脱の警告を保つことに成功。', async () => {
    let finishFetch: (response: Response) => void = () => {};
    fetchMock.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          finishFetch = resolve;
        }),
    );
    await renderContainer();
    await typeMarkdown('A2\nB\nC\nD\n');
    vi.mocked(executeUpdatePipeline).mockRejectedValueOnce(modifiedError());

    await clickButton('更新を保存');

    expect(container.textContent).toContain('最新の本文を取得中...');
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    await act(async () => {
      finishFetch({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => latestDocument,
      } as unknown as Response);
    });
    await waitForConflictPanel();
    expect(hasConflictPanel()).toBe(true);
  });

  it('自分の本文での上書きは、自分が外した添付を戻さず、自分が変えた題名を残すことに成功。', async () => {
    const added = {
      ...baseAttachment,
      id: 'att-2',
      fileName: 'added.png',
      r2Key: 'exp-7d/uploads/att-2/added.png',
    };
    setLatest({
      ...latestDocument,
      title: '最新の題名',
      attachments: [baseAttachment, added],
    });
    await renderContainer();
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>('button[aria-label="削除"]')!
        .click();
    });
    const titleInput = container.querySelector<HTMLInputElement>(
      '#document-title-input',
    )!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!.call(titleInput, '自分の題名');
      titleInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await rejectFirstSaveAsModified();

    await clickButton('自分の本文で上書きする');
    await answerDiscard(true);

    expect(readTitle()).toBe('自分の題名');
    expect(readAttachmentNames()).toEqual(['added.png']);
  });

  it('最新の側が添付のキーを付け替えている場合は、自分の本文の参照も付け替え、リンク切れの警告を出さないことに成功。', async () => {
    const renewed = {
      ...baseAttachment,
      r2Key: 'exp-30d/uploads/att-1/figure.png',
    };
    const baseWithImage = {
      ...baseDocument,
      content: 'A\nB\n![図](/api/assets/exp-7d/uploads/att-1/figure.png)\nD\n',
    };
    setLatest({
      ...latestDocument,
      content: 'A\nB\n![図](/api/assets/exp-30d/uploads/att-1/figure.png)\nD\n',
      attachments: [renewed],
    });
    await renderContainer(baseWithImage);
    await typeMarkdown(
      'A2\nB\n![図](/api/assets/exp-7d/uploads/att-1/figure.png)\nD\n',
    );

    await rejectFirstSaveAsModified();

    expect(container.querySelector('[data-dangling-assets]')).toBeNull();
    await clickButton('自分の本文で上書きする');
    await answerDiscard(true);
    expect(readMarkdown()).toBe(
      'A2\nB\n![図](/api/assets/exp-30d/uploads/att-1/figure.png)\nD\n',
    );
  });

  it('印を解消した後に印が戻された場合は、保存を止め、解消の後に書いた見出しの下線は止めないことに成功。', async () => {
    await renderContainer();
    await typeMarkdown('A\nB\nC\nD1\n');
    await rejectFirstSaveAsModified();
    await clickButton('統合した本文を編集欄へ取り込む');
    const withMarkers = readMarkdown();
    await typeMarkdown('A\nB\nC\nD1\nD2\n');

    // 印が戻された (元に戻す操作など) 本文は、保存できない。
    await typeMarkdown(withMarkers);
    vi.mocked(executeUpdatePipeline).mockClear();
    await clickButton('更新を保存');
    expect(executeUpdatePipeline).not.toHaveBeenCalled();

    // 解消した後に、見出しの下線を書いても、保存できる。
    await typeMarkdown('A\nB\nC\nD1\nD2\n');
    await typeMarkdown('題\n=======\nA\nB\nC\nD1\nD2\n');
    await clickButton('更新を保存');
    expect(executeUpdatePipeline).toHaveBeenCalledTimes(1);
  });

  it('パネルを閉じても、編集中の本文を変えないことに成功。', async () => {
    await renderContainer();
    await typeMarkdown('A2\nB\nC\nD\n');
    await rejectFirstSaveAsModified();

    await clickButton('閉じる');

    expect(hasConflictPanel()).toBe(false);
    expect(readMarkdown()).toBe('A2\nB\nC\nD\n');
  });

  it('理由の無い 409 は、統合のパネルを示さず、エラーとして示すことに成功。', async () => {
    await renderContainer();
    vi.mocked(executeUpdatePipeline).mockRejectedValueOnce(
      new ApiError('他の操作と競合したため、更新を中止しました。', 409),
    );

    await clickButton('更新を保存');

    expect(hasConflictPanel()).toBe(false);
    expect(container.textContent).toContain('他の操作と競合したため');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('最新の本文の取得に失敗した場合は、その旨を示し、編集中の本文を保つことに成功。', async () => {
    fetchMock.mockRejectedValue(new Error('接続できません。'));
    await renderContainer();
    await typeMarkdown('A2\nB\nC\nD\n');

    await rejectFirstSaveAsModified();

    expect(hasConflictPanel()).toBe(false);
    expect(container.textContent).toContain('最新の本文の取得にも失敗');
    expect(readMarkdown()).toBe('A2\nB\nC\nD\n');
  });

  it('自分の本文が、添付に無い画像を参照する場合も、パネルで知らせることに成功。', async () => {
    setLatest({ ...latestDocument, attachments: [] });
    await renderContainer({
      ...baseDocument,
      content:
        'A\nB\nC\nD\n![図](/api/assets/exp-7d/uploads/att-1/figure.png)\n',
    });
    await typeMarkdown(
      'A2\nB\nC\nD\n![図](/api/assets/exp-7d/uploads/att-1/figure.png)\n',
    );

    await rejectFirstSaveAsModified();

    expect(
      container.querySelector('[data-dangling-assets]')?.textContent,
    ).toContain('exp-7d/uploads/att-1/figure.png');
  });

  it('統合した本文が、添付に無い画像を参照する場合は、パネルで知らせることに成功。', async () => {
    setLatest({
      ...latestDocument,
      content: 'A\nB\nC\nD\n![図](/api/assets/exp-7d/uploads/zzz/new.png)\n',
    });
    await renderContainer();
    await typeMarkdown('A2\nB\nC\nD\n');

    await rejectFirstSaveAsModified();

    expect(
      container.querySelector('[data-dangling-assets]')?.textContent,
    ).toContain('exp-7d/uploads/zzz/new.png');
  });

  it('編集を失う操作の確認は、最初のフォーカスを取り消しに置き、取り消すと押したボタンへ戻すことに成功。', async () => {
    await renderContainer();
    await typeMarkdown('A2\nB\nC\nD\n');
    await rejectFirstSaveAsModified();
    const useLatest = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.includes('最新の本文を採用する'),
    )!;
    useLatest.focus();

    await clickButton('最新の本文を採用する');

    expect(getDiscardModal()?.textContent).toContain(
      '自分の編集と追加した画像は破棄され',
    );
    expect(document.activeElement?.textContent).toBe('キャンセル');

    await answerDiscard(false);

    expect(document.activeElement).toBe(useLatest);

    await clickButton('最新の本文を採用する');
    await answerDiscard(true);

    expect(document.activeElement).toBe(
      container.querySelector('#markdown-editor-textarea'),
    );
  });

  it('変更がある場合のキャンセルは、1 回だけ確かめ、続けても離脱の確認を重ねて出さないことに成功。', async () => {
    await renderContainer();
    await typeMarkdown('A2\nB\nC\nD\n');
    /** ページを離れる操作で、ブラウザの確認が出るか。 */
    const isUnloadBlocked = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };

    await clickButton('キャンセル');
    expect(getDiscardModal()?.textContent).toContain('編集を破棄しますか');
    await answerDiscard(false);
    expect(getDiscardModal()).toBeNull();
    expect(readMarkdown()).toBe('A2\nB\nC\nD\n');
    expect(isUnloadBlocked()).toBe(true);

    await clickButton('キャンセル');
    await answerDiscard(true);

    expect(getDiscardModal()).toBeNull();
    expect(isUnloadBlocked()).toBe(false);
    // 画面が復元された場合に備え、確認を省くのは 1 回だけにする。
    expect(isUnloadBlocked()).toBe(true);
  });

  it('ボット検証の操作待ちと失敗では、保存のボタンの近くから検証の欄へ移れることに成功。', async () => {
    await renderContainer(baseDocument, 'site-key');
    const actions = () => container.querySelector('[data-edit-actions]')!;
    expect(actions().textContent).not.toContain('検証の欄へ');

    await clickButton('操作待ちの代役');
    expect(actions().querySelector('[role="status"]')?.textContent).toContain(
      'ボット検証の操作が必要です。',
    );
    expect(actions().textContent).toContain('検証の操作待ち');
    await clickButton('検証の欄へ');
    expect(document.activeElement?.getAttribute('aria-label')).toBe(
      'ボット検証',
    );

    await clickButton('失敗の代役');
    expect(actions().textContent).toContain('ボット検証に失敗しました。');
    expect(actions().textContent).toContain('検証の欄へ');

    await clickButton('成功の代役');
    expect(actions().textContent).not.toContain('検証の欄へ');
  });

  it('統合の方法を選ぶ間は、検証のやり直しの間も、先に選ぶ必要があると保存のボタンの近くに示すことに成功。', async () => {
    await renderContainer(baseDocument, 'site-key');
    await clickButton('成功の代役');

    await rejectFirstSaveAsModified();

    const actions = container.querySelector('[data-edit-actions]')!;
    expect(actions.textContent).toContain(
      '先に、下の統合の方法を選んでください。',
    );
    expect(actions.textContent).not.toContain('検証中');

    await clickButton('閉じる');

    expect(actions.textContent).not.toContain('統合の方法を選んでください');
    expect(actions.textContent).toContain('検証中');
  });

  it('衝突のある統合を取り込むと、最初の印の行にカーソルを置くことに成功。', async () => {
    await renderContainer();
    await typeMarkdown('A\nB\nC\nD1\n');
    await rejectFirstSaveAsModified();

    await clickButton('統合した本文を編集欄へ取り込む');

    const textarea = container.querySelector<HTMLTextAreaElement>(
      '#markdown-editor-textarea',
    )!;
    expect(document.activeElement).toBe(textarea);
    expect(textarea.selectionStart).toBe(textarea.value.indexOf('<<<<<<<'));
    expect(textarea.selectionEnd).toBe(textarea.selectionStart);
  });

  it('保存に失敗した場合は、理由へフォーカスを移し、別の場所へ移っていれば奪わないことに成功。', async () => {
    await renderContainer();
    const saveButton = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.includes('更新を保存'),
    )!;
    vi.mocked(executeUpdatePipeline).mockRejectedValueOnce(
      new Error('通信に失敗しました。'),
    );
    saveButton.focus();
    await clickButton('更新を保存');
    expect(document.activeElement).toBe(
      container.querySelector('[data-save-feedback]'),
    );

    let failSave: (error: Error) => void = () => {};
    vi.mocked(executeUpdatePipeline).mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          failSave = reject;
        }),
    );
    saveButton.focus();
    await clickButton('更新を保存');
    // 保存の間も、押したボタンにフォーカスが残る。
    expect(document.activeElement).toBe(saveButton);
    expect(saveButton.getAttribute('aria-disabled')).toBe('true');
    const preview = container.querySelector<HTMLElement>('[role="region"]')!;
    preview.focus();
    await act(async () => {
      failSave(new Error('通信に失敗しました。'));
    });
    expect(container.querySelector('[data-save-feedback]')).not.toBeNull();
    expect(document.activeElement).toBe(preview);
  });

  it('画像を削除すると、次の画像の「削除」へ、無ければ追加する場所へフォーカスを移すことに成功。', async () => {
    await renderContainer();
    await addNewImage('new.png');
    const removeButtons = () =>
      container.querySelectorAll<HTMLButtonElement>('[data-remove-image]');
    expect(removeButtons()).toHaveLength(2);

    removeButtons()[0].focus();
    await act(async () => {
      removeButtons()[0].click();
    });
    expect(readAttachmentNames()).toEqual(['figure.png']);
    expect(document.activeElement).toBe(removeButtons()[0]);

    await act(async () => {
      removeButtons()[0].click();
    });
    expect(document.activeElement?.textContent).toContain(
      '追加する画像をドロップ',
    );
  });

  it('追加する場所はボタンで、押すとファイルの選択を開き、画像以外は理由を示して足さないことに成功。', async () => {
    await renderContainer();
    const addButton = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.includes('追加する画像をドロップ'),
    )!;
    const input =
      container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const openPicker = vi.spyOn(input, 'click').mockImplementation(() => {});
    await act(async () => {
      addButton.click();
    });
    expect(openPicker).toHaveBeenCalledTimes(1);

    /** 追加する場所へ、ファイルをドロップする。 */
    const drop = async (files: File[]) => {
      const event = new Event('drop', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'dataTransfer', { value: { files } });
      await act(async () => {
        addButton.dispatchEvent(event);
      });
    };
    const image = new File(['x'], 'shot.png', { type: 'image/png' });
    await drop([image, new File(['x'], 'memo.txt', { type: 'text/plain' })]);

    expect(readAttachmentNames()).toEqual(['shot.png', 'figure.png']);
    expect(container.querySelector('#add-image-error')?.textContent).toBe(
      '画像ではないため、追加できませんでした。(memo.txt)',
    );

    await drop([image]);
    expect(container.querySelector('#add-image-error')).toBeNull();
  });
});
