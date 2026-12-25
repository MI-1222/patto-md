// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type {
  AuthUser,
  DocumentListItem,
  DocumentListResponse,
} from '@patto-md/shared';
import { DocumentListContainer } from '../DocumentListContainer';
import { saveDocumentTokens } from '../../../lib/storage';
import { addMyDocumentId } from '../../../lib/storage/myDocuments';
import { clearTagCandidates } from '../../../lib/documents/tagCandidateCache';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** テストで使う API のベース URL。 */
const API_BASE_URL = 'http://localhost:8787';

/**
 * 公開用の ID の形式 (英数字 12 文字) の文書の ID を作る。
 *
 * @param name - 区別のための 1 文字。
 * @returns 文書の ID。
 */
const documentId = (name: string): string => `doc00000000${name}`;

/** テスト用の編集トークン。 */
const EDIT_TOKEN = `pt_edt_${'x'.repeat(43)}`;

/** テスト用のログイン中ユーザー。 */
const USER: AuthUser = {
  provider: 'github',
  providerUserId: '1',
  username: 'tester',
  avatarUrl: null,
};

/**
 * 一覧の文書を作る。
 *
 * @param id - 文書の ID。
 * @returns 一覧の 1 件。
 */
function listItem(id: string): DocumentListItem {
  return {
    id,
    title: `題名-${id}`,
    description: null,
    expiresAt: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    attachmentCount: 0,
  };
}

/**
 * 一覧の応答を作る。
 *
 * @param items - 含める文書。
 * @returns 一覧の応答。
 */
function listResponse(items: DocumentListItem[]): DocumentListResponse {
  return { items, page: 1, limit: 12, hasNext: false };
}

describe('このブラウザの文書の、アカウントへの保存 (`DocumentListContainer`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  /** 保存の要求を受けた文書の ID と、送ったトークン。 */
  let claimed: { id: string; editToken: string }[];
  /** 保存の要求へ返す状態コード。 */
  let claimStatus: number;
  /** 保存の要求に応答する前に待つ処理。 */
  let beforeClaimResponse: () => Promise<void>;

  beforeEach(() => {
    clearTagCandidates();
    localStorage.clear();
    window.history.replaceState(null, '', '/documents?mine=1');
    claimed = [];
    claimStatus = 200;
    beforeClaimResponse = async () => {};
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input));
        const claimPath = /^\/api\/documents\/([^/]+)\/claim$/.exec(
          url.pathname,
        );
        if (claimPath) {
          const { editToken } = JSON.parse(String(init?.body));
          claimed.push({ id: claimPath[1], editToken });
          await beforeClaimResponse();
          return new Response(JSON.stringify({ id: claimPath[1] }), {
            status: claimStatus,
          });
        }
        const ids = url.searchParams.get('ids');
        const items = ids ? ids.split(',').map(listItem) : [];
        return new Response(JSON.stringify(listResponse(items)), {
          status: 200,
        });
      }),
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
    window.history.replaceState(null, '', '/');
    localStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  /**
   * このブラウザの記録に文書を足して、ログイン中の自分の文書の一覧を描画する。
   *
   * @param ids - 足す文書の ID。
   * @param tokenIds - 編集トークンを持たせる文書の ID。
   */
  async function renderWithLocalDocuments(ids: string[], tokenIds = ids) {
    for (const id of ids) {
      addMyDocumentId(id);
    }
    for (const id of tokenIds) {
      saveDocumentTokens(id, { editToken: EDIT_TOKEN });
    }
    await act(async () => {
      root.render(
        <DocumentListContainer apiBaseUrl={API_BASE_URL} initialUser={USER} />,
      );
    });
  }

  /** 文言が一致するボタンを返す。 */
  const findButton = (label: string) =>
    Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === label,
    );

  /** 「すべてアカウントに保存」を押す。 */
  async function claimAll() {
    await act(async () => {
      findButton('すべてアカウントに保存')!.click();
    });
  }

  it('未保存の文書は、件数と 5 件までの題名を示し、残りは件数だけを示すことに成功。', async () => {
    await renderWithLocalDocuments(
      ['a', 'b', 'c', 'd', 'e', 'f'].map(documentId),
    );

    expect(container.querySelector('h2')?.textContent).toBe(
      'この端末で作成された未保存の文書（6件）',
    );
    expect(container.querySelectorAll('a[target="_blank"]')).toHaveLength(5);
    expect(container.textContent).toContain('他 1 件');
  });

  it('トークンを持つ文書だけを保存し、失敗の件数を添えて知らせ、一覧を取り直すことに成功。', async () => {
    await renderWithLocalDocuments(
      [documentId('a'), documentId('b')],
      [documentId('a')],
    );
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockClear();

    await claimAll();

    expect(claimed).toEqual([{ id: documentId('a'), editToken: EDIT_TOKEN }]);
    expect(container.textContent).toContain(
      '1件の文書をアカウントに保存しました。(1件は保存に失敗)',
    );
    expect(
      fetchMock.mock.calls.some(
        ([input]) => new URL(String(input)).searchParams.get('mine') === 'true',
      ),
    ).toBe(true);
  });

  it('保存の間に絞り込みが変わった場合は、変わった後の絞り込みで一覧を取り直すことに成功。', async () => {
    let finishClaim: () => void = () => {};
    beforeClaimResponse = () =>
      new Promise<void>((resolve) => {
        finishClaim = resolve;
      });
    await renderWithLocalDocuments([documentId('a')]);
    await claimAll();
    await act(async () => {
      window.history.replaceState(null, '', '/documents?mine=1&tag=rust');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockClear();

    await act(async () => {
      finishClaim();
    });

    const mineRequest = fetchMock.mock.calls
      .map(([input]) => new URL(String(input)))
      .find((url) => url.searchParams.get('mine') === 'true');
    expect(mineRequest?.searchParams.get('tag')).toBe('rust');
  });

  it('1 件も保存できなかった場合は、失敗を知らせ、案内を残すことに成功。', async () => {
    claimStatus = 403;
    await renderWithLocalDocuments([documentId('a')]);

    await claimAll();

    expect(claimed).toHaveLength(1);
    expect(container.textContent).toContain(
      '文書のアカウント保存に失敗しました。',
    );
    expect(findButton('すべてアカウントに保存')).toBeDefined();

    await act(async () => {
      container
        .querySelector<HTMLButtonElement>(
          'button[aria-label="アカウント保存の結果を閉じる"]',
        )!
        .click();
    });
    expect(container.textContent).not.toContain(
      '文書のアカウント保存に失敗しました。',
    );
  });

  it('未ログインの空の一覧は、ログイン後にパスとクエリへ戻るリンクを示すことに成功。', async () => {
    await act(async () => {
      root.render(
        <DocumentListContainer apiBaseUrl={API_BASE_URL} initialUser={null} />,
      );
    });

    const returnTo = encodeURIComponent('/documents?mine=1');
    const hrefs = Array.from(
      container.querySelectorAll('a[href*="/api/auth/"]'),
      (link) => link.getAttribute('href')?.replace(/^.*\/api\/auth\//, ''),
    );
    expect(hrefs).toEqual([
      `github?return_to=${returnTo}`,
      `discord?return_to=${returnTo}`,
    ]);
  });

  it('タイトルの絞り込みに一致しない場合は、その旨を示し、解除できることに成功。', async () => {
    await act(async () => {
      root.render(
        <DocumentListContainer
          apiBaseUrl={API_BASE_URL}
          initialData={listResponse([listItem('a')])}
          initialUser={null}
        />,
      );
    });
    window.history.replaceState(null, '', '/documents');
    await act(async () => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    const input = container.querySelector<HTMLInputElement>(
      'input[type="search"]',
    )!;
    const setValue = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!;
    // 全体の一覧の取り直しは空を返すため、取り直した後の文書が無い状態を避けて、応答を差し替える。
    vi.mocked(fetch).mockImplementation(
      async () =>
        new Response(JSON.stringify(listResponse([listItem('a')])), {
          status: 200,
        }),
    );
    await act(async () => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });

    await act(async () => {
      setValue.call(input, '無い題名');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(container.textContent).toContain(
      'このページには、一致する文書がありません。',
    );
    expect(container.textContent).toContain(
      '「無い題名」の絞り込みは、表示中のページだけが対象です。',
    );

    await act(async () => {
      findButton('フィルターをクリア')!.click();
    });
    expect(container.textContent).toContain('題名-a');
  });
});
