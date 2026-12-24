import { parseDocumentListUrl } from './listUrl';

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
 * 文書一覧は静的な HTML で、ビルドの時点では URL のクエリが無いため、ブラウザで開いた時点で合わせる。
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
