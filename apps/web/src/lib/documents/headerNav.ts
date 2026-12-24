import { parseDocumentListUrl } from './listUrl';

/**
 * 文書一覧の URL (`mine`、`tag` など) を、`pushState` と `replaceState` で書き換えた直後に `window` へ送るイベントの名前。
 * `pushState` はイベントを送らないため、ヘッダーの現在のページの印を一覧の切り替えに追従させる手段に使う。
 */
export const DOCUMENT_LIST_URL_CHANGED_EVENT =
  'patto:document-list-url-changed';

/** ヘッダーの項目を識別する `data-header-nav` の値。 */
type HeaderNavKey = 'all-documents' | 'my-documents';

/**
 * パスが文書一覧のページ (`/documents`、末尾のスラッシュ付きを含む) を指すかを判定する。
 *
 * 前方一致にはしない。`/documents-foo` などの存在しないページ (404) に印を付けないためである。
 *
 * @param pathname - 判定するパス。
 * @returns 文書一覧のページの場合は true。
 */
export function isDocumentListPath(pathname: string): boolean {
  return pathname === '/documents' || pathname === '/documents/';
}

/**
 * ヘッダーの「公開一覧」と「マイ文書」の現在のページの印 (`aria-current`) を、今の URL に合わせる。
 *
 * 文書一覧のページ (`/documents`) 以外では何もしない (サーバーでの描画の結果を残す)。
 * 一覧が自分の文書のみ (`mine=1`) なら「マイ文書」に、そうでなければ「公開一覧」に付ける。
 *
 * @param root - ヘッダーを含む DOM の起点。
 * @param pathname - 今のパス。
 * @param search - 今のクエリ文字列。
 */
export function syncHeaderDocumentsNav(
  root: ParentNode,
  pathname: string,
  search: string,
): void {
  if (!isDocumentListPath(pathname)) return;
  const isMine = parseDocumentListUrl(search).mine;
  const states: Record<HeaderNavKey, boolean> = {
    'all-documents': !isMine,
    'my-documents': isMine,
  };
  for (const [key, isActive] of Object.entries(states)) {
    const element = root.querySelector(`[data-header-nav="${key}"]`);
    if (!element) continue;
    if (isActive) {
      element.setAttribute('aria-current', 'page');
    } else {
      element.removeAttribute('aria-current');
    }
  }
}

/**
 * ヘッダーの現在のページの印を、登録の時点の URL に合わせ、以後はブラウザの戻る・進むと、一覧の URL の書き換えに追従させる。
 *
 * 文書一覧は静的な HTML で、ビルド時には URL のクエリが無い。そのため、登録の時点でも合わせる。
 *
 * @param root - ヘッダーを含む DOM の起点。
 * @param target - イベントを受ける `window`。
 * @param getLocation - 今のパスとクエリ文字列を返す関数。
 * @returns 登録を解除する関数。
 */
export function watchHeaderDocumentsNav(
  root: ParentNode,
  target: Pick<Window, 'addEventListener' | 'removeEventListener'>,
  getLocation: () => { pathname: string; search: string },
): () => void {
  const update = () => {
    const { pathname, search } = getLocation();
    syncHeaderDocumentsNav(root, pathname, search);
  };
  update();
  target.addEventListener('popstate', update);
  target.addEventListener(DOCUMENT_LIST_URL_CHANGED_EVENT, update);
  return () => {
    target.removeEventListener('popstate', update);
    target.removeEventListener(DOCUMENT_LIST_URL_CHANGED_EVENT, update);
  };
}
