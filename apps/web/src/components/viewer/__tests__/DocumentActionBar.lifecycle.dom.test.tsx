// @vitest-environment happy-dom
import {
  describe,
  it,
  expect,
  beforeAll,
  beforeEach,
  afterEach,
  vi,
} from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { DocumentActionBar } from '../DocumentActionBar';
import { getApiBaseUrl } from '../../../lib/api/client';
import { getDocumentTokens, saveDocumentTokens } from '../../../lib/storage';
import {
  addMyDocumentId,
  getMyDocumentIds,
} from '../../../lib/storage/myDocuments';
import {
  DOCUMENT_ID,
  EDIT_TOKEN,
  MODIFY_TOKEN,
  getVisibleLabel,
} from '../../../test-utils/documentActionBar';

// 自分のフォルダの取得は、実際の API に接続させず、テストごとに決める。
const fetchOwnedFolders = vi.fn(async () => [] as { id: string }[]);
vi.mock('../../../lib/api/folderAdmin', () => ({
  fetchOwnedFolders: () => fetchOwnedFolders(),
}));

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// 遅延読み込みのモーダルを先に読み込み、テストの実行順や単独実行に結果が左右されないようにする。
beforeAll(async () => {
  await Promise.all([
    import('../../documentActions/DocumentOrganizeModal'),
    import('../../documentActions/DocumentRenewModal'),
    import('../../documentActions/DocumentDeleteModal'),
  ]);
});

describe('DocumentActionBar 期限切れの後の猶予の表示', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    window.localStorage.clear();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(null, { status: 401 })),
    );
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    window.localStorage.clear();
    vi.unstubAllGlobals();
  });

  /** 指定の日数だけ現在から離れた有効期限で、部品を描画する。負の値は期限切れ。 */
  async function renderWithExpiryOffsetDays(days: number) {
    const expiresAt = new Date(Date.now() + days * 86400000).toISOString();
    await act(async () => {
      root.render(
        <DocumentActionBar
          documentId={DOCUMENT_ID}
          title="見出し"
          rawMarkdown="# 見出し"
          attachments={[]}
          expiresAt={expiresAt}
          createdAt="2026-12-01T00:00:00.000Z"
        />,
      );
    });
  }

  /** 猶予の表示の要素を返す。無ければ `undefined`。 */
  function findGraceNote() {
    return Array.from(container.querySelectorAll('span')).find((span) =>
      span.textContent?.startsWith('猶予期間中'),
    );
  }

  it('期限を過ぎて猶予の期間中なら、残りの日数と、期限の後の扱いの説明を出す。', async () => {
    await renderWithExpiryOffsetDays(-1.5);

    const note = findGraceNote();
    expect(note?.textContent).toBe('猶予期間中 (残り 5日)');
    expect(note?.getAttribute('title')).toContain('7 日間');
    expect(note?.getAttribute('title')).toContain('37 日後');
  });

  it('読めない有効期限は、`-` を警告の色にせず表示。', async () => {
    await act(async () => {
      root.render(
        <DocumentActionBar
          documentId={DOCUMENT_ID}
          title="見出し"
          rawMarkdown="# 見出し"
          attachments={[]}
          expiresAt="不正な値"
          createdAt="2026-12-01T00:00:00.000Z"
        />,
      );
    });

    const badge = Array.from(container.querySelectorAll('span')).find(
      (span) => span.textContent === '-',
    )?.parentElement;
    expect(badge?.classList.contains('text-neutral-300')).toBe(true);
    expect(badge?.classList.contains('text-amber-300')).toBe(false);
  });

  it('期限の前の文書には、猶予の表示を出さない。', async () => {
    await renderWithExpiryOffsetDays(3);

    expect(findGraceNote()).toBeUndefined();
  });

  it('猶予の終わりを過ぎた文書には、猶予の表示を出さない。', async () => {
    await renderWithExpiryOffsetDays(-10);

    expect(findGraceNote()).toBeUndefined();
  });
});

describe('DocumentActionBar の再公開と削除', () => {
  let container: HTMLDivElement;
  let root: Root;
  /** `fetch` に届いた、再公開と削除の要求。 */
  let requests: { url: string; method: string; init: RequestInit }[];
  /** 再公開と削除の要求の応答。 */
  let adminResponse: Response;
  /** 設定すると、再公開と削除の要求の応答を、解放されるまで保留する。 */
  let adminGate: Promise<void> | null;

  const USER = {
    provider: 'github',
    providerUserId: 'gh-user-1',
    username: 'user',
    avatarUrl: null,
  };

  /** `fetch` を差し替え、ログインの状態と所有者の照会の応答を決める。 */
  function stubApi(options: { user: object | null; isOwner?: boolean }) {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        if (url.endsWith('/api/auth/me')) {
          return Response.json({ user: options.user });
        }
        if (url.endsWith('/ownership')) {
          return Response.json({ isOwner: options.isOwner ?? false });
        }
        if (url.endsWith('/renew') || init?.method === 'DELETE') {
          requests.push({ url, method: init?.method ?? 'GET', init: init! });
          if (adminGate) await adminGate;
          return adminResponse.clone();
        }
        return new Response(null, { status: 404 });
      }),
    );
  }

  async function renderBar(
    options: {
      expiresAt?: string | null;
      ownerUserId?: string | null;
    } = {},
  ) {
    const expiresAt =
      options.expiresAt === undefined
        ? new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString()
        : options.expiresAt;
    await act(async () => {
      root.render(
        <DocumentActionBar
          documentId={DOCUMENT_ID}
          title="見出し"
          rawMarkdown="# 見出し"
          attachments={[]}
          expiresAt={expiresAt}
          ownerUserId={options.ownerUserId}
          ownerProvider={options.ownerUserId ? 'github' : undefined}
          createdAt="2026-11-01T00:00:00.000Z"
          folder={{ id: 'folder-1', slug: 'notes', title: 'メモ' }}
          tags={['メモ']}
        />,
      );
    });
  }

  function buttonLabels(): string[] {
    return Array.from(container.querySelectorAll('button')).map((button) =>
      getVisibleLabel(button),
    );
  }

  const barButton = (label: string) =>
    Array.from(container.querySelectorAll('button')).find(
      (candidate) => getVisibleLabel(candidate) === label,
    )!;

  /** モーダル (`document.body` へ描画される) の中のボタンを文言で探す。 */
  const modalButton = (label: string) =>
    Array.from(document.body.querySelectorAll('[role="dialog"] button')).find(
      (candidate) => candidate.textContent === label,
    ) as HTMLButtonElement;

  beforeEach(() => {
    window.localStorage.clear();
    requests = [];
    adminGate = null;
    adminResponse = Response.json({ ok: true });
    fetchOwnedFolders.mockReset();
    fetchOwnedFolders.mockResolvedValue([]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    window.localStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('編集用トークンを持つ場合は、「延長」と「削除」を出す。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    stubApi({ user: null });
    await renderBar();

    expect(buttonLabels()).toContain('延長');
    expect(buttonLabels()).toContain('削除');
  });

  it('ログイン中でも、所有者でも所属先のフォルダの管理者でもない閲覧者には、「延長」も「削除」も出さない。', async () => {
    stubApi({ user: USER, isOwner: false });
    fetchOwnedFolders.mockResolvedValue([{ id: 'other-folder' }]);
    await renderBar();

    expect(buttonLabels()).not.toContain('延長');
    expect(buttonLabels()).not.toContain('削除');
  });

  it('共同編集のトークンだけの閲覧者には、「延長」も「削除」も出さない。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { modifyToken: MODIFY_TOKEN });
    stubApi({ user: null });
    await renderBar();

    expect(buttonLabels()).not.toContain('延長');
    expect(buttonLabels()).not.toContain('削除');
  });

  it('所属先のフォルダの管理者には、「削除」だけを出す。再公開はできない。', async () => {
    stubApi({ user: USER, isOwner: false });
    fetchOwnedFolders.mockResolvedValue([{ id: 'folder-1' }]);
    await renderBar();

    expect(buttonLabels()).toContain('削除');
    expect(buttonLabels()).not.toContain('延長');
  });

  it('「延長」を押すと、再公開のモーダルを開き、選んだ期間で再公開して、再読み込みする。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    stubApi({ user: null });
    const reload = vi
      .spyOn(window.location, 'reload')
      .mockImplementation(() => {});
    await renderBar();

    await act(async () => barButton('延長').click());
    const dialog = document.body.querySelector('[role="dialog"]');
    // バーの `backdrop-filter` の影響を避けるため、バーの外 (`document.body`) へ描画される。
    expect(container.contains(dialog)).toBe(false);
    expect(dialog?.textContent).toContain('「見出し」を再公開');
    // 開いたら、選ばれている (既定の) 選択肢へフォーカスを移す。
    expect(document.activeElement).toBe(
      document.body.querySelector('input[value="7days"]'),
    );
    expect(dialog?.textContent).toContain(
      '期限を過ぎた文書も、再公開すると閲覧できる状態に戻ります。',
    );
    const radio = document.body.querySelector<HTMLInputElement>(
      'input[value="30days"]',
    )!;
    await act(async () => radio.click());
    await act(async () => modalButton('再公開する').click());

    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe(
      `${getApiBaseUrl()}/api/documents/${DOCUMENT_ID}/renew`,
    );
    expect(requests[0].method).toBe('POST');
    expect(requests[0].init.body).toBe(
      JSON.stringify({ expiration: '30days' }),
    );
    expect(
      (requests[0].init.headers as Record<string, string>).Authorization,
    ).toBe(`Bearer ${EDIT_TOKEN}`);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('選択を変えずに確定すると、既定の 7 日間で再公開する。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    stubApi({ user: null });
    vi.spyOn(window.location, 'reload').mockImplementation(() => {});
    await renderBar();
    await act(async () => barButton('延長').click());

    await act(async () => modalButton('再公開する').click());

    expect(requests[0].init.body).toBe(JSON.stringify({ expiration: '7days' }));
  });

  it('所有者のいない文書では、「無期限」を選べない。所有者がいる文書と、ログイン中の所有者には出す。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    stubApi({ user: null });
    await renderBar();
    await act(async () => barButton('延長').click());
    expect(document.body.querySelector('input[value="never"]')).toBeNull();
    await act(async () => modalButton('キャンセル').click());

    await act(async () => root.render(<div />));
    await renderBar({ ownerUserId: 'gh-user-1' });
    await act(async () => barButton('延長').click());
    expect(document.body.querySelector('input[value="never"]')).not.toBeNull();
  });

  it('ログイン中の所有者 (トークン無し) には、「無期限」を出す。', async () => {
    stubApi({ user: USER, isOwner: true });
    await renderBar();

    await act(async () => barButton('延長').click());

    expect(document.body.querySelector('input[value="never"]')).not.toBeNull();
  });

  it('期限内の文書では、期限を過ぎた文書の案内を出さない。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    stubApi({ user: null });
    await renderBar({
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    });

    await act(async () => barButton('延長').click());

    expect(
      document.body.querySelector('[role="dialog"]')?.textContent,
    ).not.toContain('期限を過ぎた文書も');
  });

  it('再公開に失敗したら、理由を示し、モーダルを残して、再読み込みしない。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    stubApi({ user: null });
    adminResponse = Response.json(
      { error: { message: '実体が見つかりません。' } },
      { status: 410 },
    );
    const reload = vi
      .spyOn(window.location, 'reload')
      .mockImplementation(() => {});
    await renderBar();
    await act(async () => barButton('延長').click());

    await act(async () => modalButton('再公開する').click());

    expect(
      document.body.querySelector('[role="dialog"] [role="alert"]')
        ?.textContent,
    ).toBe('実体が見つかりません。');
    expect(reload).not.toHaveBeenCalled();
  });

  it('「削除」を押すと、確認のモーダルを開き、確定すると削除して、マイ文書へ移る。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    stubApi({ user: null });
    const replace = vi
      .spyOn(window.location, 'replace')
      .mockImplementation(() => {});
    await renderBar();

    await act(async () => barButton('削除').click());
    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain('「見出し」を削除');
    // 誤って確定しないよう、開いたら「キャンセル」へフォーカスを移す。
    expect(document.activeElement).toBe(modalButton('キャンセル'));
    expect(requests).toHaveLength(0);
    await act(async () => modalButton('削除する').click());

    expect(requests).toHaveLength(1);
    expect(requests[0].method).toBe('DELETE');
    expect(requests[0].url).toBe(
      `${getApiBaseUrl()}/api/documents/${DOCUMENT_ID}`,
    );
    expect(replace).toHaveBeenCalledWith('/documents?mine=1');
  });

  it('削除に成功したら、この端末のトークンと文書の記録を消す。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    addMyDocumentId(DOCUMENT_ID);
    stubApi({ user: null });
    vi.spyOn(window.location, 'replace').mockImplementation(() => {});
    await renderBar();
    await act(async () => barButton('削除').click());

    await act(async () => modalButton('削除する').click());

    expect(getDocumentTokens(DOCUMENT_ID)).toBeNull();
    expect(getMyDocumentIds()).not.toContain(DOCUMENT_ID);
  });

  it('削除に失敗したら、理由を示し、移動も記録の消去もしない。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    stubApi({ user: null });
    adminResponse = Response.json(
      { error: { message: '削除の権限がありません。' } },
      { status: 403 },
    );
    const replace = vi
      .spyOn(window.location, 'replace')
      .mockImplementation(() => {});
    await renderBar();
    await act(async () => barButton('削除').click());

    await act(async () => modalButton('削除する').click());

    expect(
      document.body.querySelector('[role="dialog"] [role="alert"]')
        ?.textContent,
    ).toBe('削除の権限がありません。');
    expect(replace).not.toHaveBeenCalled();
    expect(getDocumentTokens(DOCUMENT_ID)).not.toBeNull();
  });

  it('削除の確認で「キャンセル」を押すと、削除せずに閉じる。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    stubApi({ user: null });
    await renderBar();
    await act(async () => barButton('削除').click());

    await act(async () => modalButton('キャンセル').click());

    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(requests).toHaveLength(0);
  });

  it('トークンの無いログイン中の所有者の削除は、トークンを送らず、Cookie で認可させる。', async () => {
    stubApi({ user: USER, isOwner: true });
    await renderBar();
    await act(async () => barButton('削除').click());
    vi.spyOn(window.location, 'replace').mockImplementation(() => {});

    await act(async () => modalButton('削除する').click());

    const init = requests[0].init;
    expect(
      ((init.headers ?? {}) as Record<string, string>).Authorization,
    ).toBeUndefined();
    expect(init.credentials).toBe('include');
  });

  it('無期限の文書では、「無期限」が選べるなら、既定の選択を「無期限」にする。', async () => {
    stubApi({ user: USER, isOwner: true });
    await renderBar({ expiresAt: null });

    await act(async () => barButton('延長').click());

    expect(
      document.body.querySelector<HTMLInputElement>('input[value="never"]')
        ?.checked,
    ).toBe(true);
    expect(
      document.body.querySelector('[role="dialog"]')?.textContent,
    ).not.toContain('今の有効期限より短くなります。');
  });

  it('所有者のいない無期限の文書では、選べる最も長い 30 日間を既定にする。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    stubApi({ user: null });
    await renderBar({ expiresAt: null });

    await act(async () => barButton('延長').click());

    expect(
      document.body.querySelector<HTMLInputElement>('input[value="30days"]')
        ?.checked,
    ).toBe(true);
  });

  it('今の有効期限より短くなる期間を選ぶと、警告を出す。', async () => {
    stubApi({ user: USER, isOwner: true });
    await renderBar({ expiresAt: null });
    await act(async () => barButton('延長').click());

    await act(async () =>
      document.body
        .querySelector<HTMLInputElement>('input[value="7days"]')!
        .click(),
    );

    expect(
      document.body.querySelector('[role="dialog"]')?.textContent,
    ).toContain('今の有効期限より短くなります。');
  });

  it('再公開の応答を待つ間は、二重に送らず、モーダルも閉じない。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    stubApi({ user: null });
    vi.spyOn(window.location, 'reload').mockImplementation(() => {});
    let release: () => void = () => {};
    adminGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await renderBar();
    await act(async () => barButton('延長').click());

    await act(async () => modalButton('再公開する').click());
    // 送信中は、確定ボタンの文言が変わり、押せなくなる。
    expect(modalButton('再公開する')).toBeUndefined();
    expect(modalButton('再公開しています...').disabled).toBe(true);
    // ボタンを介さない送信 (Enter キーなど) でも、二重に送らない。
    await act(async () => {
      document.body
        .querySelector('[role="dialog"] form')
        ?.dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        );
    });
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    });

    expect(requests).toHaveLength(1);
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
    await act(async () => release());
  });

  it('削除の応答を待つ間は、二重に送らず、モーダルも閉じない。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    stubApi({ user: null });
    vi.spyOn(window.location, 'replace').mockImplementation(() => {});
    let release: () => void = () => {};
    adminGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await renderBar();
    await act(async () => barButton('削除').click());

    await act(async () => modalButton('削除する').click());
    expect(modalButton('削除しています...').disabled).toBe(true);
    await act(async () => {
      document.body
        .querySelector('[role="dialog"] form')
        ?.dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        );
    });
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    });

    expect(requests).toHaveLength(1);
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
    await act(async () => release());
  });

  it('再公開に失敗した後は、再び確定して再試行できる。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    stubApi({ user: null });
    const reload = vi
      .spyOn(window.location, 'reload')
      .mockImplementation(() => {});
    adminResponse = Response.json(
      { error: { message: '一時的な障害です。' } },
      { status: 500 },
    );
    await renderBar();
    await act(async () => barButton('延長').click());
    await act(async () => modalButton('再公開する').click());
    expect(modalButton('再公開する').disabled).toBe(false);

    adminResponse = Response.json({ ok: true });
    await act(async () => modalButton('再公開する').click());

    expect(requests).toHaveLength(2);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('有効期限が無い文書でも、延長のモーダルを開いて再公開できる。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    stubApi({ user: null });
    const reload = vi
      .spyOn(window.location, 'reload')
      .mockImplementation(() => {});
    await renderBar({ expiresAt: null });

    await act(async () => barButton('延長').click());
    expect(
      document.body.querySelector('[role="dialog"]')?.textContent,
    ).not.toContain('期限を過ぎた文書も');
    await act(async () => modalButton('再公開する').click());

    expect(requests[0].init.body).toBe(
      JSON.stringify({ expiration: '30days' }),
    );
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('削除のモーダルも、バーの外 (`document.body`) へ描画する。', async () => {
    saveDocumentTokens(DOCUMENT_ID, { editToken: EDIT_TOKEN });
    stubApi({ user: null });
    await renderBar();

    await act(async () => barButton('削除').click());

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(container.contains(dialog)).toBe(false);
  });
});
