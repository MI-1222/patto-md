/**
 * Markdown の本文と同じページに置く、アプリの要素の ID。
 *
 * 本文の見出しの ID は `rehype-slug` が付け、サニタイズでも接頭辞を付けない (`clobberPrefix: ''`)。
 * 重なると、`document.getElementById` や `aria-labelledby` が、DOM の前方にある見出しを指してしまう。
 * 見出しの slug は小文字にそろえられるため、大文字を含む `PattoMd-` で始まる ID とは重ならない。
 * 本文のほかの ID (コード行や表の `L<行番号>`、脚注の `user-content-` と `footnote-label`) も、`PattoMd-` では始まらない。
 * 接頭辞を変える場合は、大文字を含むことに加えて、これらの形と重ならないことを確かめる。
 * 本文と同じページに要素の ID を足す場合は、この接頭辞を付けてここに定義する。
 *
 * @module
 */

/** 見出しの ID と重ならないように、アプリの要素の ID に付ける接頭辞。大文字を含む。 */
export const APP_ELEMENT_ID_PREFIX = 'PattoMd-';

/** 閲覧ページで、行のリンクのコピーを知らせるトーストの ID。 */
export const LINE_LINK_TOAST_ID = `${APP_ELEMENT_ID_PREFIX}line-link-toast`;

/** Mermaid の図を全画面で拡大するモーダルの ID。 */
export const MERMAID_ZOOM_MODAL_ID = `${APP_ELEMENT_ID_PREFIX}mermaid-zoom-modal`;

/** Mermaid の拡大モーダルの題の ID。`aria-labelledby` から参照する。 */
export const MERMAID_MODAL_TITLE_ID = `${APP_ELEMENT_ID_PREFIX}mermaid-modal-title`;

/** Mermaid の拡大モーダルの閉じるボタンの ID。 */
export const MERMAID_MODAL_CLOSE_BUTTON_ID = `${APP_ELEMENT_ID_PREFIX}mermaid-modal-close-btn`;

/** 閲覧ページの本文の後ろの欄の ID。「本文の後へ」のリンクの移動先。 */
export const DOCUMENT_AFTER_BODY_ID = `${APP_ELEMENT_ID_PREFIX}after-body`;

/** 閲覧ページの題名の見出しの ID。画面の外へ出たかを、題名を固定するバーが監視する。 */
export const DOCUMENT_TITLE_ID = `${APP_ELEMENT_ID_PREFIX}document-title`;

/** 閲覧ページの「アカウントに保存」のモーダルの見出しの ID。`aria-labelledby` から参照する。 */
export const LOGIN_MODAL_TITLE_ID = `${APP_ELEMENT_ID_PREFIX}login-modal-title`;

/** 閲覧ページの横の目次の `<nav>` の ID。開閉のボタンが `aria-controls` で参照する。 */
export const OUTLINE_SIDE_NAV_ID = `${APP_ELEMENT_ID_PREFIX}outline-side`;

/** 通報モーダルの見出しの ID。`aria-labelledby` から参照する。 */
export const REPORT_MODAL_TITLE_ID = `${APP_ELEMENT_ID_PREFIX}report-modal-title`;

/** 通報モーダルの補足説明の入力欄の ID。`<label>` の `htmlFor` から参照する。 */
export const REPORT_DETAILS_INPUT_ID = `${APP_ELEMENT_ID_PREFIX}report-details`;

/** 公開直後の案内の見出しの ID。`aria-labelledby` から参照する。 */
export const PUBLISHED_NOTICE_TITLE_ID = `${APP_ELEMENT_ID_PREFIX}published-notice-title`;
