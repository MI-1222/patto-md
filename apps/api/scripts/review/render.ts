/**
 * 管理者の確認画面の HTML を組み立てる。
 *
 * 文書の内容は、すべてエスケープして文字として表示する。クライアントの JavaScript は使わない。
 *
 * @module
 */

import {
  REVIEW_PAGE_SIZE,
  type ReviewAction,
  type ReviewDocument,
  type ReviewDocumentDetail,
  type ReviewListFilter,
} from './store.ts';

/** 操作の表示名。 */
export const ACTION_LABELS: Record<ReviewAction, string> = {
  suspend: '停止',
  unsuspend: '停止の解除',
  delete: '削除',
};

const STATUS_LABELS: Record<string, string> = {
  published: '公開中',
  suspended: '停止中',
  deleted: '削除済み',
  expired: '期限切れ',
};

const VISIBILITY_LABELS: Record<string, string> = {
  public: '全体公開',
  unlisted: '限定公開',
  protected: 'パスコード保護',
};

/** HTML の文字として扱えるようにする。 */
export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** バイト数を、読みやすい単位にする。 */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KiB`;
  }
  return `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
}

/** 保存された日時を解釈する。`CURRENT_TIMESTAMP` の値 (タイムゾーン表記の無い UTC) も UTC として読む。 */
function parseStoredDate(value: string): number {
  return Date.parse(
    /[zZ]|[+-]\d{2}:\d{2}$/.test(value) ? value : `${value.replace(' ', 'T')}Z`,
  );
}

/** 日時を日本時間の分までの表記にする。 */
function formatDate(value: string | null): string {
  if (!value) {
    return '無期限';
  }
  const time = parseStoredDate(value);
  if (Number.isNaN(time)) {
    return value;
  }
  return new Date(time + 9 * 3_600_000)
    .toISOString()
    .slice(0, 16)
    .replace('T', ' ');
}

/** 状態の表示名。期限を過ぎた公開中の文書は、期限切れとする。 */
function statusLabel(document: ReviewDocument, now: Date): string {
  const expired =
    document.status === 'published' &&
    document.expiresAt !== null &&
    parseStoredDate(document.expiresAt) <= now.getTime();
  return expired
    ? '期限切れ'
    : (STATUS_LABELS[document.status] ?? document.status);
}

/** 公開範囲の表示。保護のフォルダに所属する場合は、それも示す。 */
function visibilityLabel(document: ReviewDocument): string {
  const own = VISIBILITY_LABELS[document.visibility] ?? document.visibility;
  if (document.folderSlug === null) {
    return own;
  }
  const folder =
    document.folderVisibility === 'protected' ? ' (保護フォルダ)' : '';
  return `${own} / f/${document.folderSlug}${folder}`;
}

function ownerLabel(document: ReviewDocument): string {
  return document.ownerUserId === null
    ? '匿名'
    : `${document.ownerProvider}:${document.ownerUserId}`;
}

const STYLE = `
  body { font-family: system-ui, sans-serif; margin: 0 auto; max-width: 75rem; padding: 1rem; line-height: 1.5; }
  .env { padding: .4rem .8rem; font-weight: bold; border: 2px solid; }
  .remote { color: #b00020; }
  table { border-collapse: collapse; width: 100%; font-size: .9rem; }
  th, td { border-bottom: 1px solid #ccc; padding: .3rem .5rem; text-align: left; vertical-align: top; }
  td.num, th.num { text-align: right; white-space: nowrap; }
  pre { white-space: pre-wrap; overflow-wrap: anywhere; border: 1px solid #ccc; padding: 1rem; }
  img { max-width: 100%; max-height: 24rem; border: 1px solid #ccc; }
  button { padding: .3rem .9rem; margin-right: .5rem; }
  .danger { color: #b00020; }
  form.filter label { margin-right: 1rem; }
`;

/**
 * 画面の全体を組み立てる。
 *
 * @param title - ページの題名 (エスケープ前)。
 * @param remote - 本番に接続している場合は `true`。
 * @param body - 本体の HTML。
 * @returns HTML の文書。
 */
export function renderPage(
  title: string,
  remote: boolean,
  body: string,
): string {
  const banner = remote
    ? '<p class="env remote">本番 (remote) のデータを表示しています。操作は本番に反映されます。</p>'
    : '<p class="env">ローカルのデータを表示しています。</p>';
  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} - 確認画面</title>
<style>${STYLE}</style>
</head>
<body>
${banner}
${body}
</body>
</html>`;
}

/** 一覧の条件を、クエリ文字列にする。 */
function toQuery(filter: ReviewListFilter, page: number): string {
  return new URLSearchParams({
    status: filter.status,
    sort: filter.sort,
    from: filter.from,
    to: filter.to,
    page: String(page),
  }).toString();
}

function option(value: string, label: string, selected: string): string {
  return `<option value="${value}"${value === selected ? ' selected' : ''}>${label}</option>`;
}

/**
 * 一覧の画面を組み立てる。
 *
 * @param params - 文書、条件、次のページの有無、現在日時。
 * @returns 本体の HTML。
 */
export function renderList(params: {
  documents: ReviewDocument[];
  filter: ReviewListFilter;
  hasNext: boolean;
  totalCount: number;
  totalBytes: number;
  now: Date;
}): string {
  const { documents, filter, hasNext, totalCount, totalBytes, now } = params;
  const rows = documents
    .map(
      (d) => `<tr>
  <td><input type="checkbox" name="id" value="${escapeHtml(d.id)}" aria-label="${escapeHtml(d.title)} を選ぶ"></td>
  <td><a href="/documents/${encodeURIComponent(d.id)}">${escapeHtml(d.title) || '(題名なし)'}</a></td>
  <td>${escapeHtml(statusLabel(d, now))}</td>
  <td>${escapeHtml(visibilityLabel(d))}</td>
  <td>${escapeHtml(ownerLabel(d))}</td>
  <td class="num">${formatBytes(d.bytes)}</td>
  <td class="num">${d.attachmentCount}</td>
  <td class="num">${d.reportCount ? `<strong class="danger">${d.reportCount}</strong>` : 0}</td>
  <td>${formatDate(d.createdAt)}</td>
  <td>${formatDate(d.updatedAt)}</td>
</tr>`,
    )
    .join('\n');

  const pager = [
    filter.page > 1
      ? `<a href="/?${escapeHtml(toQuery(filter, filter.page - 1))}">前のページ</a>`
      : '',
    hasNext
      ? `<a href="/?${escapeHtml(toQuery(filter, filter.page + 1))}">次のページ</a>`
      : '',
  ]
    .filter(Boolean)
    .join(' ');

  return `<h1>文書の一覧</h1>
<form class="filter" method="get" action="/">
  <label>状態 <select name="status">
    ${option('active', '公開中と停止中', filter.status)}
    ${option('suspended', '停止中', filter.status)}
    ${option('deleted', '削除済み', filter.status)}
    ${option('all', 'すべて', filter.status)}
  </select></label>
  <label>並び順 <select name="sort">
    ${option('updated', '更新が新しい順', filter.sort)}
    ${option('size', '大きい順', filter.sort)}
  </select></label>
  <label>更新日 <input type="date" name="from" value="${escapeHtml(filter.from)}"> 〜 <input type="date" name="to" value="${escapeHtml(filter.to)}"></label>
  <button type="submit">絞り込む</button>
</form>
<p>該当 ${totalCount} 件、合計 ${formatBytes(totalBytes)}。${filter.page} ページ目 (1 ページ最大 ${REVIEW_PAGE_SIZE} 件)</p>
<form method="post" action="/operate">
<table>
<thead><tr><th></th><th>題名</th><th>状態</th><th>公開範囲</th><th>投稿者</th><th class="num">大きさ</th><th class="num">画像</th><th class="num">通報</th><th>作成 (JST)</th><th>更新 (JST)</th></tr></thead>
<tbody>
${rows || '<tr><td colspan="10">該当する文書はありません。</td></tr>'}
</tbody>
</table>
<p>
  選んだ文書を:
  <button type="submit" name="action" value="suspend">停止</button>
  <button type="submit" name="action" value="unsuspend">停止の解除</button>
  <button type="submit" name="action" value="delete" class="danger">削除 (確認へ進む)</button>
</p>
</form>
<p>${pager}</p>`;
}

/**
 * 詳細の画面を組み立てる。
 *
 * @param params - 詳細、本文 (R2 に無い場合は `null`)、現在日時。
 * @returns 本体の HTML。
 */
export function renderDetail(params: {
  document: ReviewDocumentDetail;
  content: string | null;
  now: Date;
}): string {
  const { document: d, content, now } = params;
  const hidden = `<input type="hidden" name="id" value="${escapeHtml(d.id)}">`;
  const buttons = [
    d.status === 'published'
      ? '<button type="submit" name="action" value="suspend">停止</button>'
      : '',
    d.status === 'suspended'
      ? '<button type="submit" name="action" value="unsuspend">停止の解除</button>'
      : '',
    '<button type="submit" name="action" value="delete" class="danger">削除 (確認へ進む)</button>',
  ].join('');

  const reports = d.reports.length
    ? `<h2>通報 (${d.reports.length} 件)</h2><ul>${d.reports
        .map(
          (r) =>
            `<li>${formatDate(r.createdAt)}: ${escapeHtml(r.reason ?? '')}</li>`,
        )
        .join('')}</ul>`
    : '';

  const base = `/documents/${encodeURIComponent(d.id)}`;
  const attachmentUrl = (attachmentId: string) =>
    `${base}/attachment?id=${encodeURIComponent(attachmentId)}`;
  const attachments = d.attachments
    .map((a) => {
      const image = a.mimeType.startsWith('image/')
        ? `<br><img src="${attachmentUrl(a.id)}" alt="${escapeHtml(a.fileName)}" loading="lazy">`
        : '';
      return `<li><a href="${attachmentUrl(a.id)}">${escapeHtml(a.fileName)}</a> (${escapeHtml(a.mimeType)}、${formatBytes(a.fileSize)})${image}</li>`;
    })
    .join('');
  const ogp = d.ogpImageKey
    ? `<h2>共有時の画像 (OGP)</h2><img src="${base}/ogp" alt="OGP 画像">`
    : '';

  return `<p><a href="/">一覧へ戻る</a></p>
<h1>${escapeHtml(d.title) || '(題名なし)'}</h1>
<dl>
  <dt>ID</dt><dd>${escapeHtml(d.id)}</dd>
  <dt>状態</dt><dd>${escapeHtml(statusLabel(d, now))}</dd>
  <dt>公開範囲</dt><dd>${escapeHtml(visibilityLabel(d))}</dd>
  <dt>投稿者</dt><dd>${escapeHtml(ownerLabel(d))}</dd>
  <dt>大きさ</dt><dd>${formatBytes(d.bytes)} (添付 ${d.attachmentCount} 件)</dd>
  <dt>作成 / 更新 / 期限 (JST)</dt><dd>${formatDate(d.createdAt)} / ${formatDate(d.updatedAt)} / ${formatDate(d.expiresAt)}</dd>
  <dt>説明</dt><dd>${escapeHtml(d.description ?? '')}</dd>
</dl>
<form method="post" action="/operate">${hidden}${buttons}</form>
${reports}
<h2>本文 (原文)</h2>
${content === null ? '<p>本文のファイルがありません。</p>' : `<pre>${escapeHtml(content)}</pre>`}
${attachments ? `<h2>添付</h2><ul>${attachments}</ul>` : ''}
${ogp}`;
}

/**
 * 削除の確認の画面を組み立てる。
 *
 * @param documents - 削除する文書。
 * @returns 本体の HTML。
 */
export function renderDeleteConfirmation(documents: ReviewDocument[]): string {
  const items = documents
    .map(
      (d) =>
        `<li>${escapeHtml(d.title) || '(題名なし)'} (${escapeHtml(d.id)}、${formatBytes(d.bytes)})<input type="hidden" name="id" value="${escapeHtml(d.id)}"></li>`,
    )
    .join('');
  return `<h1>削除の確認</h1>
<p class="danger">次の ${documents.length} 件を削除します。本文と画像のファイルも削除するため、元に戻せません。</p>
<form method="post" action="/operate">
<ul>${items}</ul>
<input type="hidden" name="confirmed" value="1">
<button type="submit" name="action" value="delete" class="danger">削除を実行</button>
<a href="/">やめる</a>
</form>`;
}
