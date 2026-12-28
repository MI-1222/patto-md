/**
 * 管理者の確認画面の経路。
 *
 * 画面には認証が無いため、手元の `127.0.0.1` だけで起動する。
 * 開いている別のサイトから操作されないように、要求の宛先と、`POST` の送信元を確かめる。
 *
 * @module
 */

import { Hono } from 'hono';
import {
  ACTION_LABELS,
  escapeHtml,
  renderDeleteConfirmation,
  renderDetail,
  renderList,
  renderPage,
} from './render.ts';
import {
  findReviewDocument,
  listReviewDocuments,
  operateReviewDocument,
  REVIEW_ACTIONS,
  REVIEW_SORTS,
  REVIEW_STATUS_FILTERS,
  type ReviewListFilter,
} from './store.ts';

/** 確認画面の設定。 */
export interface ReviewAppOptions {
  /** D1 と R2 のバインディング。 */
  env: { DB: D1Database; BUCKET: R2Bucket };
  /** 本番に接続している場合は `true`。画面の表示に使う。 */
  remote: boolean;
  /** 受け付ける宛先 (`ホスト:ポート`)。 */
  allowedHosts: string[];
  /** 現在日時を返す。 */
  now?: () => Date;
}

/** 画面の応答のヘッダー。文書の内容を表示するため、スクリプトと外部への通信を禁止する。 */
const PAGE_HEADERS = {
  'Content-Security-Policy':
    "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Cache-Control': 'no-store',
};

/** ファイルの応答のヘッダー。SVG などを直接開いても、スクリプトを実行させない。 */
const FILE_HEADERS = {
  'Content-Security-Policy': "default-src 'none'; sandbox",
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
};

/** クエリ文字列を、一覧の条件にする。解釈できない値は既定にする。 */
function parseFilter(query: Partial<Record<string, string>>): ReviewListFilter {
  const page = Number(query.page);
  return {
    status: REVIEW_STATUS_FILTERS.find((v) => v === query.status) ?? 'active',
    sort: REVIEW_SORTS.find((v) => v === query.sort) ?? 'updated',
    from: query.from ?? '',
    to: query.to ?? '',
    page: Number.isInteger(page) && page > 0 ? page : 1,
  };
}

/**
 * 確認画面のアプリケーションを作る。
 *
 * @param options - 確認画面の設定。
 * @returns Hono のアプリケーション。
 */
export function createReviewApp(options: ReviewAppOptions): Hono {
  const { env, remote, allowedHosts } = options;
  const now = options.now ?? (() => new Date());
  const app = new Hono();

  const page = (title: string, body: string, status = 200) =>
    new Response(renderPage(title, remote, body), {
      status,
      headers: { ...PAGE_HEADERS, 'Content-Type': 'text/html; charset=utf-8' },
    });
  const notFound = () =>
    page(
      '見つかりません',
      '<p>見つかりません。</p><p><a href="/">一覧へ戻る</a></p>',
      404,
    );

  app.use('*', async (c, next) => {
    const url = new URL(c.req.url);
    if (!allowedHosts.includes(url.host)) {
      return c.text('宛先が不正です。', 403);
    }
    if (
      c.req.method !== 'GET' &&
      c.req.header('origin') !== `http://${url.host}`
    ) {
      return c.text('送信元が不正です。', 403);
    }
    await next();
  });

  app.get('/', async (c) => {
    const filter = parseFilter(c.req.query());
    const list = await listReviewDocuments(env.DB, filter);
    return page('文書の一覧', renderList({ ...list, filter, now: now() }));
  });

  app.get('/documents/:id', async (c) => {
    const document = await findReviewDocument(env.DB, c.req.param('id'));
    if (!document) {
      return notFound();
    }
    const object = await env.BUCKET.get(document.contentR2Key);
    const content = object ? await object.text() : null;
    return page(
      document.title,
      renderDetail({ document, content, now: now() }),
    );
  });

  /** R2 の画像や添付を返す。画像以外は、ダウンロードにする。 */
  const sendFile = async (
    key: string | null | undefined,
    mimeType?: string,
  ) => {
    const object = key ? await env.BUCKET.get(key) : null;
    if (!object) {
      return notFound();
    }
    const type = mimeType ?? object.httpMetadata?.contentType ?? '';
    const isImage = type.startsWith('image/');
    return new Response(object.body, {
      headers: {
        ...FILE_HEADERS,
        'Content-Type': isImage ? type : 'application/octet-stream',
        ...(isImage ? {} : { 'Content-Disposition': 'attachment' }),
      },
    });
  };

  // 添付の ID は投稿者が指定できる任意の文字列のため、パスには入れない。
  app.get('/documents/:id/attachment', async (c) => {
    const document = await findReviewDocument(env.DB, c.req.param('id'));
    const attachment = document?.attachments.find(
      (a) => a.id === c.req.query('id'),
    );
    return attachment
      ? sendFile(attachment.r2Key, attachment.mimeType)
      : notFound();
  });

  app.get('/documents/:id/ogp', async (c) => {
    const document = await findReviewDocument(env.DB, c.req.param('id'));
    return sendFile(document?.ogpImageKey);
  });

  app.post('/operate', async (c) => {
    const form = await c.req.parseBody({ all: true });
    const action = REVIEW_ACTIONS.find((v) => v === form.action);
    const ids = [form.id ?? []]
      .flat()
      .filter((v): v is string => typeof v === 'string');
    if (!action || ids.length === 0) {
      return page(
        '操作できません',
        '<p>操作と文書を選んでください。</p><p><a href="/">一覧へ戻る</a></p>',
        400,
      );
    }

    if (action === 'delete' && form.confirmed !== '1') {
      const found = await Promise.all(
        ids.map((id) => findReviewDocument(env.DB, id)),
      );
      const documents = found.filter((d) => d !== null);
      return documents.length
        ? page('削除の確認', renderDeleteConfirmation(documents))
        : notFound();
    }

    // D1 の更新と R2 の削除が重ならないように、1 件ずつ処理する。
    const results: string[] = [];
    for (const id of ids) {
      let message: string;
      try {
        const result = await operateReviewDocument(env, action, id, now());
        if (!result.ok) {
          message =
            result.reason === 'not-found'
              ? '文書がありません。'
              : '今の状態には適用できないため、変更していません。';
        } else if (action !== 'delete') {
          message = `${ACTION_LABELS[action]}に成功。`;
        } else if (result.failedObjects === 0) {
          message = `削除に成功。ファイル ${result.removedObjects} 件を削除しました。`;
        } else {
          message = `削除したファイルは ${result.removedObjects} 件で、${result.failedObjects} 件の削除に失敗しました。もう一度削除してください。`;
        }
      } catch (error) {
        console.error(`${ACTION_LABELS[action]}に失敗:`, id, error);
        message = `${ACTION_LABELS[action]}に失敗しました。詳細は端末の出力を確認してください。`;
      }
      results.push(
        `<li><a href="/documents/${encodeURIComponent(id)}">${escapeHtml(id)}</a>: ${message}</li>`,
      );
    }

    return page(
      `${ACTION_LABELS[action]}の結果`,
      `<h1>${ACTION_LABELS[action]}の結果</h1><ul>${results.join('')}</ul><p><a href="/">一覧へ戻る</a></p>`,
    );
  });

  app.onError((error) => {
    console.error('確認画面の処理に失敗:', error);
    return page(
      '失敗',
      '<p>処理に失敗しました。詳細は端末の出力を確認してください。</p>',
      500,
    );
  });

  return app;
}
